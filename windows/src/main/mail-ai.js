'use strict';
// AI（lisorizon-winX）でメールを整理する・フォームの控えメールと課題を結び付ける・今日のタスクにひとこと添える。
// ここには指示の組み立てと答えの読み取りだけを置く（Electron なしで試験できるように）。
// Mac 版 Services/MailAI.swift と同じ指示・同じ規則。指示の文を変えるときは両方を直すこと。
//
// 間違いを防ぐ決まり：
// - 日付は AI に作らせない。AI が選んだ期限は、本文から読み取った日付（DateExtractor）と月日が合うときだけ使う
// - 番号・分類は決まったものだけを受け取り、ほかは捨てる
// - 今日のタスクの順番はアプリが決める（AI はひとこと添えるだけ。日付の入ったひとことは捨てる）

const { DateExtractor } = require('./parsers');

const CATEGORIES = ['action', 'classChange', 'exam', 'moodle', 'event', 'info', 'other'];
const BATCH = 3; // 1 回に読ませるメールの数
const BODY_CHARS = 1500; // 1 通あたりの本文の長さ

const MAIL_SYSTEM = [
  'あなたは大学生のメールを整理するアシスタントです。送られたメールそれぞれについて、次の形の JSON の配列だけを返してください（前置きや説明は書かない）。',
  '[{"n": メールの番号, "category": "分類", "summary": "何のメールか（40字以内）", "todo": "学生がすること（無ければ空の文字）", "due": "期限の月日（M/D の形。無ければ空の文字）", "overdue": true または false}]',
  '分類（category）は次のどれか 1 つ：',
  '- action：提出・申請・手続き・支払い・回答・登録など、学生がすることがある',
  '- classChange：休講・補講・教室変更・授業の変更',
  '- exam：試験・レポートの案内',
  '- moodle：Moodle からの通知',
  '- event：説明会・ガイダンス・行事',
  '- info：そのほかの大学からのお知らせ',
  '- other：広告など、大学の勉強や手続きと関係ないもの',
  '- todo は「〜を提出する」のように、短く具体的に書く（40字以内）。',
  '- due は、本文や件名に書かれている、学生がすることの期限だけ。書かれていなければ空にする。推測で書かない。',
  '- overdue は、督促・未提出の知らせなど「まだ済んでいない」「期限を過ぎた」と書かれているときだけ true。',
].join('\n');

const RECEIPT_SYSTEM = [
  'あなたは、Google フォームの「回答のコピー」メールと、大学の課題の一覧を照らし合わせるアシスタントです。',
  '同じフォームへの回答だと言える組み合わせだけを、次の形の JSON の配列で返してください（前置きや説明は書かない）。',
  '[{"form": 課題の番号, "receipt": 控えメールの番号}]',
  '- 課題名と控えメールの件名・本文の題名が、同じ課題を指しているときだけ組にする（回の番号や授業名が違うものは組にしない）。',
  '- 自信がないものは入れない。1 つも無ければ [] を返す。',
].join('\n');

const SUBMIT_SYSTEM = [
  'あなたは、大学の Moodle の課題・小テスト・アンケートのページを読み、学生がもう提出（回答・受験）したかを確かめるアシスタントです。',
  'ページそれぞれについて、次の形の JSON の配列だけを返してください（前置きや説明は書かない）。',
  '[{"n": ページの番号, "status": "submitted" または "notSubmitted" または "unknown", "evidence": "根拠にしたページの文"}]',
  '- submitted は、提出・回答・受験が済んだことがページにはっきり書かれているときだけ。evidence には、その部分をページの文のまま短く書き抜く（言いかえない・30字以内）。',
  '- 下書き・未提出・提出なし・まだ受験していないと書かれていれば notSubmitted。',
  '- 締切・開始や終了の日時・説明しか書かれていなければ unknown。迷ったら unknown。',
].join('\n');

const TODAY_SYSTEM = [
  'あなたは大学生の一日を手伝うアシスタントです。「今日やること」（順番はもう決まっている）と今日の空き時間を見て、次の形の JSON だけを返してください（前置きや説明は書かない）。',
  '{"summary": "今日の進め方（60字以内の 1 文）", "tips": [{"n": 項目の番号, "text": "その項目の進め方のひとこと（40字以内）"}]}',
  '- 締切・日付・時刻は、渡したものだけを使う。新しく作らない。月日は書かない（「今日中」「次の空き時間」などと書く）。',
  '- 空き時間があれば、どの空き時間に進めるとよいかを書いてよい。',
  '- 順番は変えない。短く、やさしい口調で。',
].join('\n');

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};
const md = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
const hm = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/** 答えの文から、はじめの JSON（配列かオブジェクト）を取り出す。読めなければ null */
function parseJSON(text) {
  const s = String(text ?? '').replace(/```(?:json)?/gi, '');
  // 先に出てくるかっこから試す（オブジェクトの中の配列を先に拾わないように）
  const pairs = [['[', ']'], ['{', '}']].sort((x, y) => ((s.indexOf(x[0]) + 1 || Infinity) - (s.indexOf(y[0]) + 1 || Infinity)));
  for (const [open, close] of pairs) {
    const a = s.indexOf(open);
    if (a < 0) continue;
    // 閉じかっこを後ろから試す（説明が後ろに付いていても読めるように）
    for (let b = s.lastIndexOf(close); b > a; b = s.lastIndexOf(close, b - 1)) {
      try { return JSON.parse(s.slice(a, b + 1)); } catch {}
    }
  }
  return null;
}

// MARK: - メールの整理

/** AI に読ませるメールか（大学・Moodle から来たものだけ。ほかは読ませずに「その他」） */
const needsAI = m => !!m.isFromSchool || /moodle/i.test(`${m.fromAddress} ${m.from}`);

/** メールを読ませる頼み（mails：最大 BATCH 通。body は本文、無ければ snippet） */
function mailMessages(mails) {
  const user = mails.map((m, i) => [
    `メール ${i + 1}`,
    `差出人：${m.from} <${m.fromAddress}>`,
    `日時：${md(m.date)} ${hm(m.date)}`,
    `件名：${m.subject}`,
    `本文：\n${clip(m.body || m.snippet, BODY_CHARS)}`,
  ].join('\n')).join('\n\n---\n\n');
  return [{ role: 'system', content: MAIL_SYSTEM }, { role: 'user', content: user }];
}

/**
 * 期限の確かめ：AI の「M/D」と月日が合う日付が件名・本文にあれば、その日付（時刻も本文から）を返す。無ければ null
 */
function verifiedDue(due, mail) {
  const m = String(due ?? '').normalize('NFKC').match(/(\d{1,2})\s*[\/月]\s*(\d{1,2})/);
  if (!m) return null;
  const month = Number(m[1]), day = Number(m[2]);
  const text = `${mail.subject}\n${mail.body || mail.snippet || ''}`.normalize('NFKC');
  for (const f of DateExtractor.findAll(text, mail.date)) {
    const d = new Date(f.date);
    if (d.getMonth() + 1 === month && d.getDate() === day) return f.date;
  }
  return null;
}

/**
 * 答えを読む。mails は頼んだ順。返すのは [{ id, ai }]（読めなかったメールは入れない）
 * ai = { category, summary, todo, due, overdue }
 */
function parseMailAnswer(text, mails) {
  const arr = parseJSON(text);
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const x of arr) {
    const n = Number(x?.n);
    if (!Number.isInteger(n) || n < 1 || n > mails.length || seen.has(n)) continue;
    const category = CATEGORIES.includes(x.category) ? x.category : null;
    if (!category) continue;
    seen.add(n);
    const mail = mails[n - 1];
    out.push({
      id: mail.id,
      ai: {
        category,
        summary: clip(x.summary, 80),
        todo: category === 'other' ? '' : clip(x.todo, 80),
        due: category === 'other' ? null : verifiedDue(x.due, mail),
        overdue: x.overdue === true && category !== 'other',
      },
    });
  }
  return out;
}

// MARK: - フォームの控えメール

/** 課題名から「(出席課題)」「（締切:…）」などを除いた、照合用の名前 */
function coreTitle(title) {
  let t = String(title ?? '');
  for (const p of [/[（(][^）)]*[）)]/g, /【[^】]*】/g, /\[[^\]]*\]/g]) t = t.replace(p, ' ');
  return t.replace(/\s+/g, '');
}

/** 控えメールの日付が、課題の締切の前後に入っているか（締切の書かれていないフォームは問わない） */
const receiptDateOK = (d, r) => d.due == null || (r.date > d.due - 21 * 86400e3 && r.date < d.due + 86400e3);

/** 控えメールの中に課題名がそのままあり、日付が締切の前後なら「回答済み」 */
function hasReceipt(d, receipts) {
  const core = coreTitle(d.title);
  if ([...core].length < 3) return false;
  return receipts.some(r => r.text.replace(/\s+/g, '').includes(core) && receiptDateOK(d, r));
}

/** 名前がそのままでは合わなかったものを、AI に照らし合わせてもらう頼み */
function receiptMessages(forms, receipts) {
  const f = forms.map((d, i) => `${i + 1}. ${d.title}${d.course ? `（授業：${d.course}）` : ''}${d.due != null ? `（締切 ${md(d.due)}）` : ''}`).join('\n');
  const r = receipts.map((x, i) => `${i + 1}. ${clip(x.text, 160)}（${md(x.date)} に受信）`).join('\n');
  return [{ role: 'system', content: RECEIPT_SYSTEM }, { role: 'user', content: `課題：\n${f}\n\n控えメール：\n${r}` }];
}

/** 答えを読む。返すのは回答済みにする課題の番号（0 から）。日付が合わない組は捨てる */
function parseReceiptAnswer(text, forms, receipts) {
  const arr = parseJSON(text);
  if (!Array.isArray(arr)) return [];
  const out = new Set();
  for (const x of arr) {
    const fi = Number(x?.form) - 1, ri = Number(x?.receipt) - 1;
    if (!Number.isInteger(fi) || !Number.isInteger(ri) || !forms[fi] || !receipts[ri]) continue;
    if (receiptDateOK(forms[fi], receipts[ri])) out.add(fi);
  }
  return [...out].sort((a, b) => a - b);
}

// MARK: - 提出の確認（プログラムで「未提出」「判定できない」になった課題を、AI にページを読ませて確かめる）

const SUBMIT_BATCH = 3;
const PAGE_CHARS = 1200; // 1 ページあたりの文の長さ
/** 根拠に入っていれば「提出済み」としない言葉（未提出・下書き・受付の日時・頼む言い方） */
const SUBMIT_NEG = /未提出|提出なし|未回答|未受験|まだ|していません|ありません|下書き|開始予定|開始済み[:：]|終了済み[:：]|終了予定|ください|No submission|Not submitted|Draft|not yet|Opens?:|Opened:|Closes?:|Closed:/i;
/** 根拠に、済んだことを表す言葉が無ければ「提出済み」としない */
const SUBMIT_POS = /済|しました|されました|完了|submitted|completed|finished|done/i;
const squash = s => String(s ?? '').normalize('NFKC').replace(/\s+/g, '');

/** AI に読ませる頼み。pages は [{ title, course, text }] */
function submitMessages(pages) {
  const body = pages.map((p, i) => `[${i + 1}] 題：${p.title}${p.course ? `（授業：${p.course}）` : ''}\nページ：${clip(p.text, PAGE_CHARS)}`).join('\n\n');
  return [{ role: 'system', content: SUBMIT_SYSTEM }, { role: 'user', content: body }];
}

/**
 * 根拠を確かめる：ページの文にそのまま入っている・題名の一部ではない・済んだことを表す言葉がある・未提出などの言葉が無い。
 * 通れば根拠の文、通らなければ null
 */
function verifiedEvidence(evidence, page) {
  const e = squash(evidence).replace(/^[「『"']+|[」』"']+$/g, '');
  if (e.length < 3 || e.length > 60) return null;
  if (!squash(page.text).includes(e) || squash(page.title).includes(e)) return null;
  if (SUBMIT_NEG.test(e) || !SUBMIT_POS.test(e)) return null;
  return e;
}

/** 答えを読む。返すのは pages と同じ長さの配列：提出済みと確かめられたものは根拠の文、ほかは null */
function parseSubmitAnswer(text, pages) {
  const out = pages.map(() => null);
  // 軽いモデルは、ページごとに別の配列（[…]\n[…]）で書くことがある（実機の E2B で確かめた）。1 つの配列にまとめて読む
  const arr = parseJSON(String(text ?? '').replace(/\]\s*\[/g, ','));
  if (!Array.isArray(arr)) return out;
  for (const x of arr) {
    const i = Number(x?.n) - 1;
    if (!Number.isInteger(i) || !pages[i] || x?.status !== 'submitted') continue;
    out[i] = verifiedEvidence(x.evidence, pages[i]);
  }
  return out;
}

// MARK: - 今日のタスク

/** 今日のタスクにひとこと添える頼み。items は TodayPlan.pick の結果、slots は TodayPlan.slots の結果 */
function todayMessages(items, slots, now = Date.now()) {
  const left = t => {
    const h = Math.floor((t - now) / 3600e3);
    if (t < now) return '期限を過ぎている';
    if (h < 24) return `あと${Math.max(1, h)}時間`;
    return `あと${Math.floor(h / 24)}日`;
  };
  const list = items.map((t, i) => `${i + 1}. ${t.title}${t.detail ? `（${t.detail}）` : ''}`
    + `${t.due != null ? `／締切 ${left(t.due)}（${md(t.due)} ${hm(t.due)}）` : '／締切の記載なし'}／${t.reason}`).join('\n');
  const free = slots.length ? slots.map(s => `${hm(s.start)}〜${s.end != null ? hm(s.end) : ''}`).join('、') : 'なし';
  return [{ role: 'system', content: TODAY_SYSTEM }, { role: 'user', content: `今の時刻：${hm(now)}\n今日の空き時間：${free}\n\n今日やること：\n${list}` }];
}

/** 月日・日付の入ったひとことは捨てる（AI が日付を作らないように） */
const hasDate = s => /\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}\/\d{1,2}/.test(String(s).normalize('NFKC'));

/** 答えを読む。返すのは { summary, tips: { [項目の id]: ひとこと } } か null */
function parseTodayAnswer(text, items) {
  const o = parseJSON(text);
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const tips = {};
  for (const x of Array.isArray(o.tips) ? o.tips : []) {
    const n = Number(x?.n);
    const t = clip(x?.text, 60);
    if (!Number.isInteger(n) || !items[n - 1] || !t || hasDate(t)) continue;
    tips[items[n - 1].id] = t;
  }
  const summary = clip(o.summary, 90);
  return { summary: summary && !hasDate(summary) ? summary : '', tips };
}

module.exports = {
  CATEGORIES, BATCH, BODY_CHARS, MAIL_SYSTEM, RECEIPT_SYSTEM, TODAY_SYSTEM, SUBMIT_SYSTEM,
  SUBMIT_BATCH, PAGE_CHARS, submitMessages, verifiedEvidence, parseSubmitAnswer,
  parseJSON, needsAI, mailMessages, verifiedDue, parseMailAnswer,
  coreTitle, hasReceipt, receiptMessages, parseReceiptAnswer,
  todayMessages, hasDate, parseTodayAnswer,
};
