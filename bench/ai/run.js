#!/usr/bin/env node
'use strict';
// 「AI に聞く」の答えの正しさを測る。lisorizon-winX（Windows）と lisorizon-MLX（Mac）のどちらにも使える（どちらも OpenAI の形の API）。
// 指示の文はアプリと同じもの（windows/src/main/assist-prompts.js。Mac 版も同じ文）を使う。
//
//   node bench/ai/run.js --models gemma-4-E4B-it-GGUF [--tools] [--think] [--mode answer] [--only calc] [--repeat 1] [--out 結果.json]
//   Mac：node bench/ai/run.js --models gemma-4-e4b-it-4bit --tools
//
// --base で API の口を変えられる（既定 http://127.0.0.1:8081）。問題は bench/ai/questions.json。
// 問題を外に送らない：送る先は --base だけ（127.0.0.1 以外は断る）。

const fs = require('fs');
const path = require('path');
const Prompts = require('../../windows/src/main/assist-prompts');
const Calc = require('../../windows/src/main/calc');
const Tools = require('../../windows/src/main/assist-tools');
const OCR = require('../../windows/src/main/ocr');

function args() {
  const a = { base: 'http://127.0.0.1:8081', models: [], tools: false, think: false, image: false, ocr: false, mode: 'answer', only: '', repeat: 1, out: '', maxTokens: 2048 };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    const k = v[i];
    if (k === '--tools') a.tools = true;
    else if (k === '--think') a.think = true;
    else if (k === '--image') a.image = true;
    else if (k === '--ocr') { a.image = true; a.ocr = true; }
    else if (k === '--base') a.base = v[++i];
    else if (k === '--models') a.models = v[++i].split(',').filter(Boolean);
    else if (k === '--mode') a.mode = v[++i];
    else if (k === '--only') a.only = v[++i];
    else if (k === '--repeat') a.repeat = Number(v[++i]) || 1;
    else if (k === '--out') a.out = v[++i];
    else if (k === '--max-tokens') a.maxTokens = Number(v[++i]) || 2048;
    else if (k === '--system') a.system = fs.readFileSync(v[++i], 'utf8').trim(); // 指示を試しに差し替える（モードの指示の代わり）
    else if (k === '--label') a.label = v[++i];
    else throw new Error(`知らない指定：${k}`);
  }
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(a.base)) throw new Error('--base はこの PC（127.0.0.1）だけです');
  if (!a.models.length) throw new Error('--models を書いてください（例：gemma-4-E4B-it-GGUF）');
  return a;
}

async function post(base, body, tries = 8) {
  for (let i = 0; ; i++) {
    try { return await postOnce(base, body); } catch (e) {
      // ほかのモデルが使い中・読み込み直後などは、言われた秒数だけ待って聞き直す
      if (i >= tries || !e.retryAfter) throw e;
      await new Promise(r => setTimeout(r, Math.min(60, e.retryAfter) * 1000));
    }
  }
}

async function postOnce(base, body) {
  const r = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(600000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j?.error?.message ?? `HTTP ${r.status}`), { retryAfter: Number(j?.error?.retry_after ?? r.headers.get('retry-after')) || (r.status === 503 ? 10 : 0) });
  return j;
}

/** 1 問を聞く。道具を使うなら、計算の答えを返して続けてもらう（アプリと同じ Tools.loop） */
async function ask(a, model, q) {
  // --image：問題を画像（images/<id>.png）だけで渡す（「画面から」と同じ）。--ocr：OCR で読んだ文も添える
  let turn = { role: 'user', text: q.q };
  if (a.image) {
    const png = fs.readFileSync(path.join(__dirname, 'images', `${q.id}.png`));
    turn = { role: 'user', text: '', image: `data:image/png;base64,${png.toString('base64')}`, ocr: a.ocr ? await OCR.recognize(png) : '' };
  }
  const messages = Prompts.buildMessages([turn], { mode: a.mode, tools: a.tools });
  if (a.system) messages[0].content = messages[0].content.replace(Prompts.SYSTEM[Prompts.normMode(a.mode)], a.system);
  const t0 = Date.now();
  const calls = [];
  const once = async msgs => {
    const j = await post(a.base, {
      model, messages: msgs, max_tokens: a.maxTokens, temperature: 0.3, lisorizon_task: 'chat',
      chat_template_kwargs: { enable_thinking: a.think }, ...(a.tools ? { tools: [Calc.TOOL] } : {}),
    });
    const m = j.choices?.[0]?.message ?? {};
    return { content: m.content ?? '', toolCalls: m.tool_calls ?? [], finish: j.choices?.[0]?.finish_reason };
  };
  const text = await Tools.loop(messages, once, c => calls.push(c));
  return { text, calls, ms: Date.now() - t0 };
}

const nums = s => (String(s).normalize('NFKC').replace(/(\d),(?=\d{3})/g, '$1').replace(/[a-zA-Z]+\^\d/g, ' ')
  .match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

/** 採点：数の問題は、問題文に無い数のうち 1 つでも答えに近ければ正しい。選ぶ問題は expect に合い reject に合わなければ正しい */
function score(q, text) {
  const t = String(text).normalize('NFKC');
  if (q.num !== undefined) {
    const inQ = new Set(nums(q.q));
    const tol = Math.max(q.tol * Math.abs(q.num), 1e-9);
    const near = n => Math.abs(n - q.num) <= tol;
    // 【答え】の行があれば、その行の数で決める（解き方の途中の数で正解にしない）
    const line = /【答え】(.*)/.exec(t)?.[1];
    if (line) return nums(line).some(near);
    // 最後の数が近いか、問題文に無い数のうち 1 つでも近ければ正しい（答えが問題文の数と同じこともある）
    const all = nums(t);
    return (all.length > 0 && near(all[all.length - 1])) || all.some(n => !inQ.has(n) && near(n));
  }
  if (!new RegExp(q.expect).test(t)) return false;
  return !q.reject || !new RegExp(q.reject).test(t);
}

async function main() {
  const a = args();
  const all = JSON.parse(fs.readFileSync(path.join(__dirname, 'questions.json'), 'utf8'));
  const qs = all.filter(q => !a.only || q.kind === a.only || q.id === a.only);
  const results = [];
  for (const model of a.models) {
    let ok = 0, n = 0, ms = 0;
    for (const q of qs) {
      for (let r = 0; r < a.repeat; r++) {
        let res;
        try { res = await ask(a, model, q); } catch (e) { res = { text: `（失敗：${e.message}）`, calls: [], ms: 0 }; }
        const pass = score(q, res.text);
        ok += pass; n++; ms += res.ms;
        results.push({ model, id: q.id, kind: q.kind, pass, ms: res.ms, calls: res.calls, text: res.text });
        process.stdout.write(`${pass ? '○' : '×'} ${model} ${q.id} ${(res.ms / 1000).toFixed(1)}s${res.calls.length ? ` 計算${res.calls.length}回` : ''}${pass ? '' : `  → ${res.text.replace(/\s+/g, ' ').slice(0, 100)}`}\n`);
      }
    }
    console.log(`== ${model}（${a.mode}${a.tools ? '・計算の道具' : ''}${a.think ? '・考える' : ''}${a.ocr ? '・画像＋OCR' : a.image ? '・画像' : ''}${a.label ? `・${a.label}` : ''}）：${ok}/${n} 正解（${Math.round((100 * ok) / n)}%）・平均 ${(ms / n / 1000).toFixed(1)} 秒`);
    const kinds = [...new Set(results.filter(x => x.model === model).map(x => x.kind))];
    console.log('   ' + kinds.map(k => { const r = results.filter(x => x.model === model && x.kind === k); return `${k} ${r.filter(x => x.pass).length}/${r.length}`; }).join('・'));
  }
  if (a.out) fs.writeFileSync(a.out, JSON.stringify({ settings: a, results }, null, 2));
}

if (require.main === module && process.argv[2] !== '--rescore') main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { score, nums };

// 保存した結果を、今の採点で数え直す：node bench/ai/run.js --rescore 結果.json …
if (require.main === module && process.argv[2] === '--rescore') {
  const qs = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname, 'questions.json'), 'utf8')).map(q => [q.id, q]));
  for (const f of process.argv.slice(3)) {
    const { settings, results } = JSON.parse(fs.readFileSync(f, 'utf8'));
    const ok = results.filter(r => qs[r.id] && score(qs[r.id], r.text)).length;
    console.log(`${path.basename(f)}：${ok}/${results.length}（${Math.round((100 * ok) / results.length)}%）${settings.tools ? '計算の道具' : ''}`);
  }
}
