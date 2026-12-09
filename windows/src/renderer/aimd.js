'use strict';
// AI の答え（Markdown の一部）を HTML にする。先にすべての文字を書き換えてから（esc）、決まった印だけを飾りにする。
// 解き方モードでは「【答え】」の行（と続き）を折りたたみ、押すと見えるようにする。

const AIMD = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const SYMBOLS = {
    times: '×', div: '÷', cdot: '·', pm: '±', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
    approx: '≈', infty: '∞', pi: 'π', theta: 'θ', alpha: 'α', beta: 'β', gamma: 'γ', lambda: 'λ', mu: 'μ',
    sigma: 'σ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ', sum: 'Σ', int: '∫', to: '→', rightarrow: '→', Rightarrow: '⇒',
    circ: '°', degree: '°', left: '', right: '',
  };
  const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾' };
  const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎' };

  /** 数式の中身を普通の文字にする（Mac 版 AnswerFormat.tex と同じ規則） */
  function tex(input) {
    let s = input;
    const simple = t => /^[A-Za-z0-9.]+$/.test(t);
    for (let i = 0; i < 3; i++) {
      s = s.replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^{}]*)\}/g, '$1')
        .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, (_, a, b) => [a, b].map(t => (simple(t) ? t : `(${t})`)).join('/'))
        .replace(/\\sqrt\{([^{}]*)\}/g, (_, a) => (simple(a) ? `√${a}` : `√(${a})`));
    }
    s = s.replace(/([_^])(?:\{([^{}]*)\}|([0-9]))/g, (_, mark, braced, digit) => {
      const body = braced ?? digit ?? '';
      const table = mark === '^' ? SUP : SUB;
      const chars = [...body];
      return body && chars.every(c => table[c]) ? chars.map(c => table[c]).join('') : mark + body;
    });
    s = s.replace(/\\([A-Za-z]+)/g, (_, n) => SYMBOLS[n] ?? n).replace(/\\[,;:!]/g, ' ');
    return s.replace(/[{}]/g, '');
  }

  /** AI が指示に反して書く数式（$…$・$$…$$・\(…\)）を、普通の文字にする（Mac 版 AnswerFormat.plainMath と同じ） */
  // 日本語が入っていれば数式ではない（「$5で、割引後は$4」のようなお金の $ を消さない）。コード（`…`）の中は変えない
  const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\u3000-\u303F\uFF01-\uFF60]/u;
  const plainMath = s => String(s ?? '').replace(/(`[^`]*`)|\$\$(.+?)\$\$|\$(?=\S)([^$\n]{1,200}?)(?<=\S)\$|\\\((.+?)\\\)/g,
    (all, code, a, b, c) => (code ? code : JAPANESE.test(a ?? b ?? c ?? '') ? all : tex(a ?? b ?? c ?? '')));

  /** 1 行の中の飾り（太字・コード）。esc 済みの文に使う */
  function inline(s) {
    return plainMath(s)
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
        if (list !== kind) {
          closeList();
          // 番号は AI が書いたまま（空行をはさんだ手順が 1. 1. 1. にならない）
          const start = ol ? Number(ol[1]) : 1;
          push(kind === 'ol' && start !== 1 ? `<ol start="${start}">` : `<${kind}>`);
          list = kind;
        }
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

  return { esc, inline, render, countAnswers, plainMath };
})();

if (typeof module !== 'undefined') module.exports = AIMD;
