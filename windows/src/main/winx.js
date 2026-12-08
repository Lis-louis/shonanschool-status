'use strict';
// lisorizon-winX（この PC の中で動く AI。https://github.com/Lis-louis/lisorizon-WinX）とのやりとり。
// - 見つける：%LOCALAPPDATA%\Programs\lisorizon-winX\lisorizon-winX.exe（インストーラーの既定の場所）か、
//   動いているアプリが書く %LOCALAPPDATA%\lisorizon-winX\running.json の exe
// - 起こす：exe --serve --hidden（窓を出さずに API を始める。lisorizon の CLI と同じ起こし方）
// - 話す：http://127.0.0.1:<port>/v1/chat/completions（OpenAI 互換。画像は data: URL）
// - 入れる：GitHub の最新の Release からインストーラーを取り、GitHub が示す SHA-256 と合うかを確かめてから /S で入れる
// AI に送るものは、この PC の中（127.0.0.1）から出ない。

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const REPO = 'Lis-louis/lisorizon-WinX';
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
const DEFAULT_PORT = 8081;

const home = () => path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'lisorizon-winX');
const readJSON = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** API の口：動いているアプリの running.json → 設定（config.json の api.port）→ 8081 */
function port() {
  const r = readJSON(path.join(home(), 'running.json'));
  if (Number.isInteger(r?.port) && r.port >= 1024 && r.port <= 65535) return r.port;
  const c = readJSON(path.join(home(), 'config.json'));
  const p = c?.api?.port;
  return Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : DEFAULT_PORT;
}

/** 入れた場所（レジストリのアンインストールの項目 InstallLocation）。読めなければ null。何度も読まないよう 30 秒覚える */
let regCache = { at: 0, dir: null };
function registryInstallDir() {
  if (process.platform !== 'win32') return null;
  if (Date.now() - regCache.at < 30000) return regCache.dir;
  let dir = null;
  try {
    const out = require('node:child_process').execFileSync('reg', ['query', 'HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\lisorizon-winX', '/v', 'InstallLocation'],
      { encoding: 'utf8', windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] });
    dir = parseInstallLocation(out);
  } catch {}
  regCache = { at: Date.now(), dir };
  return dir;
}

/** reg query の出力から InstallLocation（"…" のかっこは外す）を取り出す */
function parseInstallLocation(out) {
  const m = /InstallLocation\s+REG_(?:EXPAND_)?SZ\s+(.+)/i.exec(String(out ?? ''));
  return m ? m[1].trim().replace(/^"|"$/g, '') || null : null;
}

/**
 * アプリの場所（見つからなければ null）。
 * インストーラー（Tauri の NSIS・自分のアカウントにだけ入れる）の既定は %LOCALAPPDATA%\lisorizon-winX（設定やモデルと同じフォルダ）。
 * 入れる場所を選んだ人や前の版は %LOCALAPPDATA%\Programs\lisorizon-winX などにあるので、レジストリの入れた場所も見る
 */
function exePath() {
  const places = [];
  const reg = registryInstallDir();
  if (reg) places.push(path.join(reg, 'lisorizon-winX.exe'));
  places.push(path.join(home(), 'lisorizon-winX.exe'));
  if (process.env.LOCALAPPDATA) places.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'lisorizon-winX', 'lisorizon-winX.exe'));
  const r = readJSON(path.join(home(), 'running.json'));
  if (typeof r?.exe === 'string' && /lisorizon-winX\.exe$/i.test(r.exe)) places.push(r.exe);
  return places.find(p => { try { return fs.statSync(p).isFile(); } catch { return false; } }) ?? null;
}

/** 入れたあとは、レジストリを読み直す */
function forgetInstallDir() { regCache = { at: 0, dir: null }; }

const base = () => `http://127.0.0.1:${port()}`;

async function getJSON(p, timeout = 3000) {
  const r = await fetch(base() + p, { signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw await apiError(r);
  return r.json();
}

/** 動いていれば状態（/api/v1/status）、動いていなければ null */
async function status() {
  try { return await getJSON('/api/v1/status'); } catch { return null; }
}

/** 窓を出さずに起こし、API が答えるまで待つ（最大 timeout ミリ秒） */
async function start(timeout = 30000) {
  if (await status()) return true;
  const exe = exePath();
  if (!exe) return false;
  const child = spawn(exe, ['--serve', '--hidden'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
  for (const until = Date.now() + timeout; Date.now() < until;) {
    await new Promise(r => setTimeout(r, 500));
    if (await status()) return true;
  }
  return false;
}

/** アプリの窓を開く（モデルの管理など。動いていれば、動いている方が前に出る） */
function openApp() {
  const exe = exePath();
  if (!exe) return false;
  const child = spawn(exe, [], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  return true;
}

// MARK: - モデル

/** 画像も読める、おすすめの順（lisorizon-winX のおすすめと同じ Gemma 4） */
const PREFERRED = [/gemma-4-E4B/i, /gemma-4-E2B/i, /gemma-4-12B/i, /gemma/i, /qwen.*vl/i];

/**
 * 使うモデルを決める：選んだもの → 最後に使ったもの → 読み込み済み → おすすめの順 → 最初。無ければ null
 * @param {{models?: {id:string, state?:string, fits?:boolean}[], recent?: string|null}} st
 */
function pickModel(st, wanted) {
  const ms = (st?.models ?? []).filter(m => m && typeof m.id === 'string');
  if (!ms.length) return null;
  if (wanted && ms.some(m => m.id === wanted)) return wanted;
  if (st.recent && ms.some(m => m.id === st.recent)) return st.recent;
  const loaded = ms.find(m => m.state === 'loaded' || m.state === 'busy');
  if (loaded) return loaded.id;
  const ok = ms.filter(m => m.fits !== false);
  for (const re of PREFERRED) { const m = ok.find(x => re.test(x.id)); if (m) return m.id; }
  return (ok[0] ?? ms[0]).id;
}

/**
 * はじめに入れるモデル。lisorizon-winX のおすすめ（軽い・ちょうどいい・高性能）の「ちょうどいい」と同じ考え方で、
 * ただし画面を読むので、画像を読める Gemma 4 の中から選ぶ（lisorizon-winX の「ちょうどいい」は画像を読めない Qwen3 のことがある）。
 * 軽い＝E2B、高性能＝12B（速い GPU が無いと遅いので、ここでは選ばない）→ あいだの E4B。メモリが少ない PC（15 GB 未満）は E2B
 */
function recommendedModel(totalBytes = os.totalmem()) {
  const gb = totalBytes / 1024 ** 3;
  return gb >= 15
    ? { repo: 'ggml-org/gemma-4-E4B-it-GGUF:Q4_0', id: 'gemma-4-E4B-it-GGUF', title: 'Gemma 4 E4B', gb: 4.8 }
    : { repo: 'ggml-org/gemma-4-E2B-it-GGUF:Q4_0', id: 'gemma-4-E2B-it-GGUF', title: 'Gemma 4 E2B', gb: 3.2 };
}

/** モデルのダウンロードを頼む（進み具合は status().download） */
async function pull(repo) {
  const r = await fetch(base() + '/api/v1/models/pull', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: repo }), signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw await apiError(r);
}

// MARK: - エラー

/** lisorizon-winX の返す error.code を、利用者に分かる言葉にする（README「アプリを作る人へ」） */
function errorText(code, message, retryAfter) {
  const wait = retryAfter ? `（${retryAfter} 秒ほど待ってから、もう一度聞いてください）` : '';
  switch (code) {
    case 'protection_paused': return `PC を守るため、AI が一時停止しています（熱い・メモリや電池が足りないなど）${wait}`;
    case 'memory_low': return `空いているメモリが足りず、AI を読み込めません。ほかのアプリを閉じてみてください${wait}`;
    case 'model_cooldown': return `PC を守るため AI を休ませたところです${wait}`;
    case 'model_in_use': return `ほかのアプリがモデルを使っています${wait}`;
    case 'too_many_requests': return `頼みが混んでいます${wait}`;
    case 'context_length_exceeded': return 'やりとりが長くなりすぎました。「新しい質問」で始め直してください（画面の範囲を小さくすると入ることもあります）';
    default: return message ? `lisorizon-winX：${message}` : 'lisorizon-winX から答えをもらえませんでした';
  }
}

async function apiError(r) {
  let body = null;
  try { body = await r.json(); } catch {}
  const e = body?.error ?? {};
  const retry = Number(e.retry_after ?? r.headers.get('retry-after')) || null;
  const err = new Error(errorText(e.code, e.message || `HTTP ${r.status}`, retry));
  err.status = r.status;
  err.code = e.code ?? null;
  return err;
}

// MARK: - 会話（ストリーム）

/**
 * text/event-stream を行に分ける。届いた分（chunk）を足し、終わった data: 行を返す。続きは rest に残る
 * @returns {{ events: any[], rest: string, done: boolean }}
 */
function feedSSE(rest, chunk) {
  const lines = (rest + chunk).split(/\r?\n/);
  const left = lines.pop();
  const events = [];
  let done = false;
  for (const l of lines) {
    if (!l.startsWith('data:')) continue;
    const d = l.slice(5).trim();
    if (d === '[DONE]') { done = true; continue; }
    try { events.push(JSON.parse(d)); } catch {}
  }
  return { events, rest: left, done };
}

/**
 * 聞く。onDelta({ content, reasoning }) に少しずつ渡す
 * @param {{ model: string, messages: any[], think?: boolean, maxTokens?: number }} req
 */
async function chat({ model, messages, think = true, maxTokens = 4096 }, { signal, onDelta }) {
  const r = await fetch(base() + '/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({
      model, messages, stream: true, max_tokens: maxTokens, temperature: 0.3, lisorizon_task: 'chat',
      chat_template_kwargs: { enable_thinking: !!think },
    }),
  });
  if (!r.ok) throw await apiError(r);
  const dec = new TextDecoder();
  let rest = '';
  for await (const chunk of r.body) {
    const f = feedSSE(rest, dec.decode(chunk, { stream: true }));
    rest = f.rest;
    for (const ev of f.events) {
      if (ev.error) throw Object.assign(new Error(errorText(ev.error.code, ev.error.message)), { code: ev.error.code });
      const d = ev.choices?.[0]?.delta ?? {};
      if (d.content || d.reasoning_content) onDelta({ content: d.content ?? '', reasoning: d.reasoning_content ?? '' });
    }
    if (f.done) break;
  }
}

// MARK: - インストール

/** 最新の Release から、x64 のインストーラーと SHA-256 を選ぶ（無ければ null） */
function pickInstaller(release) {
  const a = (release?.assets ?? []).find(x => /_x64-setup\.exe$/i.test(x?.name ?? ''));
  const sha = /^sha256:([0-9a-f]{64})$/i.exec(a?.digest ?? '')?.[1];
  if (!a || !sha || !/^https:\/\/github\.com\//.test(a.browser_download_url ?? '')) return null;
  return { name: a.name, url: a.browser_download_url, sha256: sha.toLowerCase(), size: a.size ?? 0, version: String(release.tag_name ?? '').replace(/^v/, '') };
}

/**
 * 取ってきて確かめてから、窓を出さずに入れる（自分のアカウントにだけ入る。管理者の権限は要らない）。
 * @param {(p: {phase: 'download'|'install', percent?: number}) => void} onProgress
 * @param {typeof fetch} netFetch  インターネットに出る fetch（Electron の net.fetch。PC のプロキシの設定に従う）
 */
async function install(onProgress, netFetch = fetch) {
  const rel = await netFetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'CampusHub' },
  });
  if (!rel.ok) throw new Error(`GitHub から最新の版を調べられませんでした（HTTP ${rel.status}）`);
  const inst = pickInstaller(await rel.json());
  if (!inst) throw new Error('最新の版にインストーラー（と SHA-256）が見つかりませんでした。Releases のページから入れてください');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campushub-winx-'));
  const file = path.join(dir, path.basename(inst.name));
  try {
    const res = await netFetch(inst.url, { headers: { 'User-Agent': 'CampusHub' } });
    if (!res.ok) throw new Error(`インストーラーを取ってこられませんでした（HTTP ${res.status}）`);
    const total = Number(res.headers.get('content-length')) || inst.size;
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(file);
    let got = 0, last = -1;
    for await (const chunk of res.body) {
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise(r => out.once('drain', r));
      got += chunk.length;
      const p = total ? Math.floor(got / total * 100) : 0;
      if (p !== last) { last = p; onProgress({ phase: 'download', percent: p }); }
    }
    await new Promise((resolve, reject) => out.end(err => (err ? reject(err) : resolve())));
    if (hash.digest('hex') !== inst.sha256) throw new Error('取ってきたインストーラーが GitHub の示すもの（SHA-256）と合いません。入れるのをやめました');

    onProgress({ phase: 'install' });
    const code = await new Promise((resolve, reject) => {
      const p = spawn(file, ['/S'], { windowsHide: true, stdio: 'ignore' });
      p.on('error', reject);
      p.on('exit', resolve);
    });
    if (code !== 0) throw new Error(`インストーラーが止まりました（終了コード ${code}）`);
    forgetInstallDir();
    if (!exePath()) throw new Error('入れ終わりましたが、lisorizon-winX が見つかりません');
    return inst.version;
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

/**
 * デスクトップとスタート メニューに lisorizon-winX のショートカットが無ければ作る（入れた直後だけ呼ぶ。
 * 窓を出さずに入れたときにも、ふつうのアプリとして開けるように）。作ったショートカットの場所を返す
 * @param {{ desktop: string, writeLink: (file: string, opts: object) => boolean }} env
 */
function ensureShortcuts(exe, { desktop, writeLink }) {
  const made = [];
  const startMenu = process.env.APPDATA ? path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs') : null;
  for (const dir of [desktop, startMenu].filter(Boolean)) {
    const lnk = path.join(dir, 'lisorizon-winX.lnk');
    if (fs.existsSync(lnk)) continue;
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (writeLink(lnk, { target: exe, cwd: path.dirname(exe), icon: exe, iconIndex: 0, appUserModelId: 'com.lisorizon.winx', description: 'lisorizon-winX — PC を守ることを優先するローカル AI' })) made.push(lnk);
    } catch {}
  }
  return made;
}

module.exports = {
  ensureShortcuts, parseInstallLocation, forgetInstallDir,
  REPO, RELEASES_PAGE, DEFAULT_PORT, port, exePath, status, start, openApp, pickModel, recommendedModel, pull,
  errorText, feedSSE, chat, pickInstaller, install,
};
