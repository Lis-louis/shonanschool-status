'use strict';
// 「AI に聞く」で AI に渡す指示と、やりとりの組み立て（Electron なしで試験できるよう、ここには Node の部品だけ）。
// モードは 2 つ：answer（答えだけ）・explain（解き方：ポイント → ヒント → 解き方 → 答え）。
// 問題の分野（微分・積分・線形代数など）に合わせたスキルの指示は assist-skills.js。

const Skills = require('./assist-skills');

const MODES = ['answer', 'explain'];
const MAX_PAGE_CHARS = 15000;

const COMMON = [
  '- 読み取れない・情報が足りない問題は、そう書く。推測で埋めない。',
  '- 日本語で答える。数式は LaTeX を使わず、普通の文字で書く（例：x^2 + 3x = 0、√2、∫ f(x) dx）。',
  '- 画面に写っている、問題と関係のないもの（メニュー・広告・ほかのタブなど）は無視する。',
];

const SYSTEM = {
  answer: [
    'あなたは大学生の課題を手伝うアシスタントです。送られた画面（画像）またはページの文から問題を読み取り、答えだけを簡潔に示してください。',
    '- 問題が複数あれば、問題の番号（無ければ問題文の書き出し）ごとに、1 行ずつ答える。',
    '- 選択式は、選ぶ選択肢をそのまま書く（記号があれば記号も）。いくつも選ぶ問題は、すべて書く。',
    '- 記述式・計算は、答えを短く書く（計算は、式を 1 行だけ添えてよい）。',
    '- 自信がない答えには「（自信なし）」と付ける。',
    '- 前置きやまとめは書かない。',
    ...COMMON,
  ].join('\n'),
  explain: [
    'あなたは大学生の課題を手伝う家庭教師です。送られた画面（画像）またはページの文から問題を読み取り、学生が自分で解けるように導いてから、最後に答えを示してください。',
    '問題ごとに、次の形で書いてください。',
    '### 問題（番号や問題文の書き出し）',
    '**ポイント**：何を問われているか、使う考え方・公式・授業の用語を 1〜2 行で。',
    '**ヒント**：最初の一歩になるヒント。',
    '**解き方**：手順を番号つきの箇条書きで。途中の式や、そうなる理由も書く。',
    '【答え】答え',
    '- 「【答え】」で始まる行を、問題ごとに必ず 1 つ書く（画面ではここを隠し、学生が押すと見えるようにします）。',
    '- 自信がないところは、そう書く。',
    '- やさしく、短めの文で。',
    ...COMMON,
  ].join('\n'),
};

const DEFAULT_QUESTION = {
  answer: 'この問題の答えを教えてください。',
  explain: 'この問題の解き方を教えてください。',
};

/** 計算の道具を渡すときに足す一言（assist-tools.js） */
const TOOL_LINE = '数値の計算がある問題では、暗算や筆算をせず、まず calc の道具を呼んで計算してください。答えには道具が返した数を使ってください。式を立てるのはあなた、計算は道具です。微分・積分・極限・方程式・行列の計算も calc でできます。';

const normMode = m => (MODES.includes(m) ? m : 'answer');

/** 授業に沿って説明するための一言（科目名が分かるときだけ） */
function courseLine(course) {
  const c = String(course ?? '').trim().slice(0, 120);
  return c ? `この問題は大学の授業「${c}」のものです。その授業で習う考え方や用語に沿って答えてください。` : '';
}

/** ページの文を、長すぎないように切る（空白の続きは縮める） */
function clipPage(text, max = MAX_PAGE_CHARS) {
  const t = String(text ?? '').replace(/[ \t ]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
  return t.length > max ? t.slice(0, max) + '\n…（長いので、ここまでにしました）' : t;
}

/** 画面の切り抜きから OCR で読んだ文（ocr.js）を添える一言。読みまちがいがあるので、記号・数字は画像を正とする */
function ocrBlock(text) {
  const t = clipPage(text, 4000);
  return t ? `\n\n画面の文字（自動で読み取ったもの。読みまちがいがあるので、記号・数字・式は画像を正としてください）：\n---\n${t}\n---` : '';
}

/**
 * 学生の 1 回の質問を、API に送る形（OpenAI の content の配列）にする
 * @param {{ text?: string, image?: string, page?: {title?: string, host?: string, text: string, selected?: boolean} }} turn
 */
function userContent(turn, mode) {
  const parts = [];
  const q = String(turn.text ?? '').trim();
  let body = q || (turn.image || turn.page ? DEFAULT_QUESTION[normMode(mode)] : '');
  if (turn.page) {
    const where = [turn.page.title, turn.page.host].filter(Boolean).join('（') + (turn.page.title && turn.page.host ? '）' : '');
    body += `\n\n${turn.page.selected ? '選んだ部分' : 'ページ'}${where ? `「${where}」` : ''}の文：\n---\n${clipPage(turn.page.text)}\n---`;
  }
  if (turn.image) body += '\n\n（画面の切り抜きを添えます）';
  if (turn.image && turn.ocr) body += ocrBlock(turn.ocr);
  parts.push({ type: 'text', text: body });
  if (turn.image) parts.push({ type: 'image_url', image_url: { url: turn.image } });
  return parts.length === 1 && !turn.image ? body : parts;
}

/**
 * やりとり全体を API の messages にする。
 * history: [{ role:'user', text, image, page }, { role:'assistant', content, error }]（答えが無い・失敗したものは送らない）
 */
function buildMessages(history, { mode, course, tools = false } = {}) {
  const m = normMode(mode);
  // スキルは計算の道具の使い方を含むので、道具を渡すときだけ
  const skills = tools ? Skills.block(Skills.pick(Skills.historyText(history)), m) : '';
  const system = [tools ? TOOL_LINE : '', SYSTEM[m], skills, courseLine(course)].filter(Boolean).join('\n');
  const out = [{ role: 'system', content: system }];
  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    if (h.role === 'user') {
      const next = history[i + 1];
      // 最後の質問は、まだ答えが無くても送る。途中で答えが無い（失敗・止めた）質問は外す
      if (i < history.length - 1 && !(next?.role === 'assistant' && next.content && !next.error)) continue;
      out.push({ role: 'user', content: userContent(h, m) });
    } else if (h.role === 'assistant' && h.content && !h.error) {
      out.push({ role: 'assistant', content: h.content });
    }
  }
  return out;
}

/**
 * ページの見出し・パンくずから、Moodle のコース名を探す（見つからなければ null）
 * @param {{heading?: string, crumbs?: string[]}} page  @param {{fullName: string, shortName?: string}[]} courses
 */
function guessCourse(page, courses) {
  const norm = s => String(s ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const hay = [page?.heading, ...(page?.crumbs ?? [])].map(norm).filter(Boolean);
  if (!hay.length) return null;
  for (const c of courses ?? []) {
    const names = [c.fullName, c.shortName].map(norm).filter(n => n.length >= 2);
    if (names.some(n => hay.some(h => h === n || h.includes(n)))) return c.fullName;
  }
  return null;
}

/** 答えのあとに出す「続けて聞く」ボタン（Mac 版 AssistPrompts.followUps と同じ文） */
const FOLLOW_UPS = [
  { label: 'もっとくわしく', text: '今の答えを、もっとくわしく、順を追って説明してください。' },
  { label: 'ヒントだけ', text: '答えは言わずに、自分で解くためのヒントだけを教えてください。' },
  { label: '別の解き方', text: '今とは別の考え方・解き方で説明してください。' },
];

module.exports = { FOLLOW_UPS, MODES, SYSTEM, TOOL_LINE, DEFAULT_QUESTION, MAX_PAGE_CHARS, normMode, courseLine, clipPage, ocrBlock, userContent, buildMessages, guessCourse };
