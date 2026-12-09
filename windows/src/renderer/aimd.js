'use strict';
// AI の答え（Markdown の一部）を HTML にする。先にすべての文字を書き換えてから（esc）、決まった印だけを飾りにする。
// 解き方モードでは「【答え】」の行（と続き）を折りたたみ、押すと見えるようにする。

const AIMD = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** 1 行の中の飾り（太字・コード）。esc 済みの文に使う */
  function inline(s) {
    return s
      .replace(/\$(?=\S)([^$\n]{1,120}?)(?<=\S)\$/g, '$1') // AI が書く「$x$」の印は外す（Mac 版 AnswerFormat.plainMath と同じ）
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>'); // 斜体（*x*）は、かけ算の「2*3*4」を壊すので扱わない
  }

  const ANSWER = /^\s*(?:\*\*)?【答え】(?:\*\*)?\s*[:：]?\s*/;

  /**
   * @param {string} md  @param {{ hideAnswers?: boolean, open?: Set<number>, streaming?: boolean }} opt
   *   open：開いた答えの番号（描き直しても開いたままにする）
   */
  function render(md, { hideAnswers = false, open = new Set(), streaming = false } = {}) {
    const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let list = null; // 'ul' | 'ol'
    let code = null;
    let ans = null; // 折りたたみの中身
    let ansIndex = 0;
    const closeList = () => { if (list) { push(`</${list}>`); list = null; } };
    const push = h => (ans ? ans.push(h) : out.push(h));
    const closeAnswer = () => {
      if (!ans) return;
      closeList();
      const n = ansIndex++;
      const body = ans.join('');
      ans = null;
      out.push(`<details class="ans" data-ans="${n}"${open.has(n) ? ' open' : ''}><summary>答えを見る</summary><div class="ansbody">${body}</div></details>`);
    };

    for (const raw of lines) {
      if (code !== null) {
        if (/^\s*```/.test(raw)) { push(`<pre><code>${esc(code.join('\n'))}</code></pre>`); code = null; } else code.push(raw);
        continue;
      }
      if (/^\s*```/.test(raw)) { closeList(); code = []; continue; }
      const h = /^\s*(#{1,4})\s+(.*)$/.exec(raw);
      if (h) {
        closeList();
        closeAnswer();
        const lv = Math.min(4, h[1].length + 2);
        out.push(`<h${lv}>${inline(esc(h[2]))}</h${lv}>`);
        continue;
      }
      if (hideAnswers && ANSWER.test(raw)) {
        closeList();
        closeAnswer();
        ans = [];
        const rest = raw.replace(ANSWER, '');
        if (rest.trim()) ans.push(`<p>${inline(esc(rest))}</p>`);
        continue;
      }
      // 答えは、次の見出し・次の答え・次の問題の「**ポイント**」まで続く
      if (ans && /^\s*\*\*ポイント\*\*/.test(raw)) closeAnswer();
      if (!hideAnswers && ANSWER.test(raw)) {
        closeList();
        push(`<p class="ansline"><b>答え</b>　${inline(esc(raw.replace(ANSWER, '')))}</p>`);
        continue;
      }
      const ul = /^\s*(?:[-*]\s+|・\s*)(\S.*)$/.exec(raw), ol = /^\s*(\d+)[.)．]\s+(.*)$/.exec(raw);
      if (ul || ol) {
        const kind = ul ? 'ul' : 'ol';
        if (list !== kind) { closeList(); push(`<${kind}>`); list = kind; }
        push(`<li>${inline(esc(ul ? ul[1] : ol[2]))}</li>`);
        continue;
      }
      if (!raw.trim()) { closeList(); continue; }
      closeList();
      push(`<p>${inline(esc(raw))}</p>`);
    }
    if (code !== null) push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
    closeList();
    if (ans && streaming && !ans.length) ans.push('<p class="tiny">書いています…</p>');
    closeAnswer();
    return out.join('');
  }

  /** 答えの数（「【答え】」の行） */
  const countAnswers = md => String(md ?? '').split(/\r?\n/).filter(l => ANSWER.test(l)).length;

  return { esc, inline, render, countAnswers };
})();

if (typeof module !== 'undefined') module.exports = AIMD;
