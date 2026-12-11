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

// MARK: - モデル（返答専用の 3 つ）

/**
 * キャンパスハブが答えに使うモデル（返答専用）。3 つとも画像を読める Gemma 4。
 * need：動かすのに要るメモリ（GiB。lisorizon-winX のおすすめの表と同じ：モデル＋画像の部品＋16k 字句の会話）
 * minTotal：入れる PC のメモリ（GiB。Windows が見せる量。16 GB の PC は 15.x と見える）
 * 学生が lisorizon-winX に入れたほかのモデルは使わない（PC ごとに動きがばらつかないように）
 */
const TIERS = [
  { key: 'light', id: 'gemma-4-E2B-it-GGUF', repo: 'ggml-org/gemma-4-E2B-it-GGUF:Q4_0', title: 'Gemma 4 E2B', label: '軽い', gb: 3.2, need: 3.44, minTotal: 0 },
  { key: 'mid', id: 'gemma-4-E4B-it-GGUF', repo: 'ggml-org/gemma-4-E4B-it-GGUF:Q4_0', title: 'Gemma 4 E4B', label: 'ふつう', gb: 4.8, need: 5.67, minTotal: 12 },
  { key: 'high', id: 'gemma-4-12B-it-GGUF', repo: 'ggml-org/gemma-4-12B-it-GGUF:Q4_0', title: 'Gemma 4 12B', label: '賢い', gb: 6.9, need: 12.12, minTotal: 24 },
];
/** lisorizon-winX は、空きがモデル＋2 GB に満たないと読み込まない（README「保護」） */
const LOAD_MARGIN_GB = 2;
/**
 * 学生が同時にほかのアプリを使っていても重くならないように（利用者が決めた：2026-12-11）。
 * モデルが使うのは PC 全体のメモリの半分まで、読み込んだあとも 6 GB か全体の 25% の多いほうを空けておく
 */
const MODEL_SHARE = 0.5;
const KEEP_FREE_GB = 6;
const KEEP_FREE_SHARE = 0.25;
const GiB = 1024 ** 3;

/** この PC に入れるモデル（メモリで動くものだけ。軽い順） */
function tiersFor(totalBytes = os.totalmem()) {
  const total = totalBytes / GiB;
  return TIERS.filter(t => total >= t.minTotal);
}

/**
 * 3 つのモデルの様子：この PC で使うか（wanted）・入っているか・読み込み済みか。
 * @param {{models?: {id:string, state?:string}[]}|null} st  lisorizon-winX の状態
 */
function tierPlan(st, totalBytes = os.totalmem()) {
  const wanted = new Set(tiersFor(totalBytes).map(t => t.key));
  return TIERS.map(t => {
    const m = (st?.models ?? []).find(x => x.id === t.id);
    return { key: t.key, id: t.id, title: t.title, label: t.label, gb: t.gb, wanted: wanted.has(t.key), installed: !!m, loaded: m?.state === 'loaded' || m?.state === 'busy' };
  });
}

/**
 * 聞く順（はじめに使うモデル → だめなときに聞き直すモデル）。入っている 3 つのうち、
 * 学生のぶんのメモリを残して読み込めるいちばん賢いものから、軽い順に並べる。どれも入っていなければ空。
 * 空き：今の空き＋読み込み済みの 3 つが使っている分（lisorizon-winX は、使っていないモデルを降ろして入れ替える）。
 * 読み込めるのは need が全体の MODEL_SHARE 以下で、読み込んだあとも KEEP_FREE_GB か全体の KEEP_FREE_SHARE の多いほうが空くもの。
 * 読み込み済みのものは、それ以上メモリを使わないので使ってよい。
 * 読み込めるものが無いときも、いちばん軽いものを試す（lisorizon-winX が判断し、だめなら memory_low で断る）
 */
function modelOrder(st, freeBytes = os.freemem(), totalBytes = os.totalmem()) {
  const plan = tierPlan(st, Infinity).filter(t => t.installed);
  if (!plan.length) return [];
  const total = totalBytes / GiB;
  const free = freeBytes / GiB + plan.filter(t => t.loaded).reduce((n, t) => n + TIERS.find(x => x.key === t.key).need, 0);
  const keep = Math.max(LOAD_MARGIN_GB, KEEP_FREE_GB, total * KEEP_FREE_SHARE);
  const fits = t => {
    const need = TIERS.find(x => x.key === t.key).need;
    return t.loaded || (need <= total * MODEL_SHARE && need + keep <= free);
  };
  const best = [...plan].reverse().find(fits) ?? plan[0];
  return plan.slice(0, plan.indexOf(best) + 1).reverse().map(t => t.id);
}

/**
 * lisorizon-winX が止まっているときに、入っているモデルをフォルダから調べる（モデルのフォルダ\作者\名前\*.gguf。名前が一覧の id）。
 * フォルダは設定（config.json の models.folder）か、%LOCALAPPDATA%\lisorizon-winX\models
 */
function modelsOnDisk() {
  const c = readJSON(path.join(home(), 'config.json'));
  const root = typeof c?.models?.folder === 'string' && c.models.folder ? c.models.folder : path.join(home(), 'models');
  const out = [];
  let authors = [];
  try { authors = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()); } catch { return out; }
  for (const a of authors) {
    let names = [];
    try { names = fs.readdirSync(path.join(root, a.name), { withFileTypes: true }).filter(d => d.isDirectory()); } catch {}
    for (const n of names) {
      let files = [];
      try { files = fs.readdirSync(path.join(root, a.name, n.name)); } catch {}
      // 取りかけ（.part など）ではなく、本体の .gguf があるものだけ
      if (files.some(f => /\.gguf$/i.test(f) && !/mmproj/i.test(f))) out.push({ id: n.name, state: 'not_loaded' });
    }
  }
  return out;
}

const tierTitle = id => TIERS.find(t => t.id === id)?.title ?? id;

/** メモリが足りないなどで、軽いモデルで聞き直せば答えられそうなエラーか */
function isMemoryError(e) {
  return ['memory_low', 'model_cooldown', 'model_in_use', 'protection_paused', 'empty_answer'].includes(e?.code)
    || /memory|メモリ|unload|降ろ|out of|alloc/i.test(String(e?.message ?? ''));
}

/** 軽いモデルで聞き直したときに、答えの上に出す一言（Mac 版 LocalAI.retryNote と同じ） */
function retryNote(code, next) {
  return code === 'empty_answer' ? `答えが返ってこなかったため、${next} で聞き直しました` : `メモリが足りないため、${next} で聞き直しました`;
}

// MARK: - 使い終わったら降ろす

/** モデルを降ろす（lisorizon-winX の POST /api/v1/models/unload）。鍵の設定によっては 403 で断られる */
async function unload(id) {
  const r = await fetch(base() + '/api/v1/models/unload', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: id }), signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw await apiError(r);
}

/**
 * 降ろすもの：キャンパスハブが読み込ませたもの（ours）のうち、読み込み済みで使われていないもの。
 * 使い中（busy）・読み込み中のものは、学生が lisorizon で使っているので手を出さず、覚えるのをやめる（forget）。
 * もう降りているものも forget
 */
function unloadTargets(ours, st) {
  const unload = [], forget = [];
  for (const id of ours) {
    const m = (st?.models ?? []).find(x => x.id === id);
    (m?.state === 'loaded' ? unload : forget).push(id);
  }
  return { unload, forget };
}

/** 裏の仕事（メール・今日のタスク・提出の確認）が終わってから降ろすまで。続けて頼むときに読み込み直さないよう少しだけ待つ */
const RELEASE_AFTER_BACKGROUND_MS = 15 * 1000;
/** AI に聞くの窓：最後の答えから降ろすまで（続けて聞くことが多い）。窓を閉じたらすぐ */
const RELEASE_AFTER_WINDOW_MS = 3 * 60 * 1000;

/**
 * モデルを、必要なときだけ読み込んでおく（利用者の依頼：2026-12-11）。
 * lisorizon-winX は使っていないモデルを 10 分で降ろすが、キャンパスハブは裏でくり返し頼むので、ずっと載ったままになっていた。
 * - use(id)：聞く前に呼ぶ。まだ読み込まれていなければ「キャンパスハブが読み込ませたもの」として覚える
 *   （学生が自分で読み込んでいたモデルは降ろさない）
 * - begin(who)／end(who, ms)：使っている人（'window'・'background'）。だれも使っていなくなって ms たったら降ろす
 * Mac 版 LocalAI.ModelKeeper と同じ決まり
 */
class Keeper {
  constructor({ statusFn = status, unloadFn = unload } = {}) {
    this.statusFn = statusFn;
    this.unloadFn = unloadFn;
    this.ours = new Set();
    this.users = new Set();
    this.timer = null;
    this.denied = false; // 鍵の設定で降ろせない（403）。lisorizon-winX の「10 分で降ろす」に任せる
    this.onLog = () => {};
  }

  async use(id) {
    if (this.denied) return;
    const m = ((await this.statusFn())?.models ?? []).find(x => x.id === id);
    if (!m || m.state === 'not_loaded') this.ours.add(id);
  }

  begin(who) {
    this.users.add(who);
    clearTimeout(this.timer);
    this.timer = null;
  }

  /** who が使い終わった。だれも使っていなければ ms 後に降ろす（もっと早く降ろす予定があればそちら） */
  end(who, ms) {
    this.users.delete(who);
    if (this.users.size || !this.ours.size) return;
    const at = Date.now() + ms;
    if (this.timer && this.at <= at) return;
    clearTimeout(this.timer);
    this.at = at;
    this.timer = setTimeout(() => { this.timer = null; this.release(); }, ms);
    this.timer.unref?.();
  }

  /** 今すぐ降ろす（だれも使っていなければ） */
  async release() {
    if (this.users.size || !this.ours.size) return;
    const st = await this.statusFn();
    if (!st) { this.ours.clear(); return; }
    const { unload: targets, forget } = unloadTargets(this.ours, st);
    for (const id of forget) this.ours.delete(id);
    for (const id of targets) {
      if (this.users.size) return; // 降ろしているあいだに、また使い始めた
      this.ours.delete(id);
      try {
        await this.unloadFn(id);
        this.onLog(`${tierTitle(id)} を降ろしました（使い終わったため）`, true);
      } catch (e) {
        this.onLog(`${tierTitle(id)} を降ろせませんでした（${e.code ?? e.status ?? e.message}）。lisorizon-winX が 10 分後に降ろします`, false);
        if (e.status === 403) { this.denied = true; this.ours.clear(); return; }
      }
    }
  }
}

const keeper = new Keeper();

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
 * 聞く。onDelta({ content, reasoning }) に少しずつ渡す。
 * tools（OpenAI の形）を渡すと、AI が道具を呼んだとき toolCalls（配列）に入れる（少しずつ届く名前・引数をつなげる）
 * @param {{ model: string, messages: any[], think?: boolean, maxTokens?: number, tools?: any[] }} req
 */
async function chat({ model, messages, think = true, maxTokens = 4096, tools = null }, { signal, onDelta, toolCalls = null }) {
  const r = await fetch(base() + '/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({
      model, messages, stream: true, max_tokens: maxTokens, temperature: 0.3, lisorizon_task: 'chat',
      chat_template_kwargs: { enable_thinking: !!think },
      ...(tools?.length ? { tools } : {}),
    }),
  });
  if (!r.ok) throw await apiError(r);
  const dec = new TextDecoder();
  let rest = '', finish = null;
  for await (const chunk of r.body) {
    const f = feedSSE(rest, dec.decode(chunk, { stream: true }));
    rest = f.rest;
    for (const ev of f.events) {
      if (ev.error) throw Object.assign(new Error(errorText(ev.error.code, ev.error.message)), { code: ev.error.code });
      const d = ev.choices?.[0]?.delta ?? {};
      if (ev.choices?.[0]?.finish_reason) finish = ev.choices[0].finish_reason;
      if (d.content || d.reasoning_content) onDelta({ content: d.content ?? '', reasoning: d.reasoning_content ?? '' });
      if (toolCalls && Array.isArray(d.tool_calls)) addToolCalls(toolCalls, d.tool_calls);
    }
    if (f.done) break;
  }
  return finish;
}

/** 少しずつ届く道具の呼び出し（index ごとに id・名前・引数の切れ端）をつなげる */
function addToolCalls(into, deltas) {
  for (const [n, t] of deltas.entries()) {
    const i = Number.isInteger(t.index) ? t.index : n;
    const cur = (into[i] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
    if (t.id) cur.id = t.id;
    if (t.function?.name) cur.function.name += t.function.name;
    if (t.function?.arguments) cur.function.arguments += t.function.arguments;
  }
}

/**
 * 答えが空で終わったときの失敗。finish：最後に届いた finish_reason（Mac 版 LocalAI.emptyAnswer と同じ）。
 * 終わりの印が無い（途中で切れた・降ろされた）ときだけ empty_answer（軽いモデルで聞き直す）。
 * 考えるのに字数を使い切った（length）ときは聞き直さず、「よく考えてから答える」をオフにするよう伝える
 */
function emptyAnswer(finish) {
  const [code, message] = finish == null ? ['empty_answer', 'AI から答えが返ってきませんでした。もう一度聞いてください']
    : finish === 'length' ? ['thinking_too_long', '考えるのに字数を使い切って、答えまで届きませんでした。「よく考えてから答える」をオフにして、もう一度聞いてください']
      : ['empty_stop', 'AI から答えが返ってきませんでした。もう一度聞くか、「よく考えてから答える」を切り替えてみてください'];
  return Object.assign(new Error(message), { code });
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
  addToolCalls,
  ensureShortcuts, parseInstallLocation, forgetInstallDir,
  REPO, RELEASES_PAGE, DEFAULT_PORT, port, exePath, status, start, openApp, TIERS, tiersFor, tierPlan, modelOrder, modelsOnDisk, tierTitle, isMemoryError, retryNote, emptyAnswer, pull,
  unload, unloadTargets, Keeper, keeper, RELEASE_AFTER_BACKGROUND_MS, RELEASE_AFTER_WINDOW_MS, MODEL_SHARE, KEEP_FREE_GB, KEEP_FREE_SHARE,
  errorText, feedSSE, chat, pickInstaller, install,
};
