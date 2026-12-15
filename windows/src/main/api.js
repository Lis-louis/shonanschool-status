'use strict';
// 外のアプリ向けの API（0.7.0・2026-12-07）。Mac 版 Sources/CampusHub/Services/LocalAPI.swift と同じ道・同じ形の JSON。
// ・既定はオフ。オンにすると、この PC（127.0.0.1）だけで受け付ける。「Wi-Fi の中も」にしたときだけ、
//   家の中の住所（192.168.x.x・10.x.x.x・172.16〜31.x.x・169.254.x.x・fe80::・fc00::/7）からの接続を受ける。それ以外はすぐ切る
// ・鍵（トークン）が必須。鍵は設定で名前をつけて作り、作ったときに一度だけ見せる。保存するのは SHA-256 だけ
// ・読むだけ＋「読み直して」（POST /v1/refresh）。大学への操作・ID・パスワードは扱わない
const http = require('node:http');
const crypto = require('node:crypto');
const { Timetable, ChangeList, guessDate } = require('../renderer/logic');

const API_VERSION = 1;
const DEFAULT_PORT = 47321;
const DEFAULT_PERIOD_TIMES = Object.freeze({ 1: '09:00-10:30', 2: '10:40-12:10', 3: '13:00-14:30', 4: '14:40-16:10', 5: '16:20-17:50', 6: '18:00-19:30' });

/** 家の中（またはこの PC）の住所か */
function isPrivate(host) {
  let h = String(host ?? '').toLowerCase();
  const pct = h.indexOf('%');
  if (pct >= 0) h = h.slice(0, pct);
  if (h.startsWith('::ffff:')) h = h.slice(7);
  if (h === '::1' || h === 'localhost') return true;
  const parts = h.split('.');
  if (parts.length === 4 && parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255)) {
    const [a, b] = parts.map(Number);
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31);
  }
  if (h.includes(':')) return /^fe[89ab]/.test(h) || /^f[cd]/.test(h);
  return false;
}

function isLoopback(host) {
  let h = String(host ?? '').toLowerCase();
  if (h.startsWith('::ffff:')) h = h.slice(7);
  return h === '::1' || h.startsWith('127.');
}

const hash = token => crypto.createHash('sha256').update(String(token)).digest('hex');
const newToken = () => 'chk_' + crypto.randomBytes(32).toString('base64url');

/** 「Authorization: Bearer …」から、合う鍵を探す（ハッシュどうしを長さの変わらない比べ方で） */
function match(header, tokens) {
  if (typeof header !== 'string' || !/^bearer /i.test(header)) return null;
  const given = Buffer.from(hash(header.slice(7).trim()));
  return (tokens ?? []).find(t => {
    const saved = Buffer.from(String(t.hash));
    return saved.length === given.length && crypto.timingSafeEqual(saved, given);
  }) ?? null;
}

/** 時限の数（「1限」「２時限」→ 1） */
function periodNumber(label) {
  const m = String(label ?? '').normalize('NFKC').match(/\d+/);
  return m ? Number(m[0]) : null;
}

/** 時限の時刻：見出しに「9:00〜10:30」などがあればそれ、無ければ設定（{ "1": "09:00-10:30" }） */
function periodTimes(label, settings) {
  const read = s => {
    const m = String(s ?? '').normalize('NFKC').match(/(\d{1,2})[:：](\d{2})\s*[~〜～\-－ー]\s*(\d{1,2})[:：](\d{2})/);
    if (!m) return null;
    const p = (a, b) => `${String(a).padStart(2, '0')}:${b}`;
    return { start: p(m[1], m[2]), end: p(m[3], m[4]) };
  };
  const own = read(label);
  if (own) return own;
  const n = periodNumber(label);
  return n != null ? read(settings?.[String(n)]) : null;
}

const iso = t => (t == null ? null : new Date(t).toISOString());
const WEEKDAY = { 日: 0, 月: 1, 火: 2, 水: 3, 木: 4, 金: 5, 土: 6 };

function timetablePayload(tt, settings) {
  if (!tt) return { available: false, days: [], periods: [], classes: [] };
  const periods = [], classes = [];
  for (const p of tt.periods ?? []) {
    const times = periodTimes(p.label, settings);
    const label = String(p.label ?? '').split('\n')[0].trim();
    periods.push({ label, number: periodNumber(p.label), start: times?.start ?? null, end: times?.end ?? null });
    for (const day of tt.days ?? []) {
      const raw = String(p.byDay?.[day] ?? '').trim();
      if (!raw || raw === '-' || raw === '－') continue;
      const s = Timetable.split(raw);
      classes.push({ day, weekday: WEEKDAY[day] ?? null, period: label, periodNumber: periodNumber(p.label),
        start: times?.start ?? null, end: times?.end ?? null, title: s.title, code: s.code ?? null, details: s.rest });
    }
  }
  return { available: true, days: tt.days ?? [], periods, classes };
}

function changesPayload(campus, now = Date.now()) {
  const t = campus?.cancellations;
  if (!t) return { available: false, note: ChangeList.note, items: [], header: [], rows: [] };
  const items = ChangeList.is(t) ? t.rows.map(r => {
    const at = i => r[i] ?? '';
    const d = guessDate(at(0), now);
    const date = d == null ? null : (() => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; })();
    return { date, dateText: at(0), period: at(1), periodNumber: periodNumber(at(1)), code: at(2), course: ChangeList.course(at(3)),
      kind: at(4), room: at(5), detail: ChangeList.detail(at(4), at(5)) };
  }) : [];
  return { available: true, note: ChangeList.note, items, header: t.header ?? [], rows: t.rows ?? [] };
}

function deadlinesPayload(moodle, doneIDs, includeDone) {
  if (!moodle) return { available: false, items: [] };
  const seen = new Set();
  const all = [...(moodle.deadlines ?? []), ...(moodle.calendarDue ?? [])].filter(d => !seen.has(d.id) && seen.add(d.id)).sort((a, b) => a.due - b.due);
  const items = all.filter(d => includeDone || !doneIDs.has(d.id)).map(d => ({
    id: String(d.id), title: d.title, course: d.course ?? null, due: iso(d.due), url: d.url ?? null, needsAction: d.needsAction !== false,
    module: d.module ?? null, status: d.status ?? 'unknown', formURL: d.formURL ?? null, done: doneIDs.has(d.id), submittedAt: d.submittedAt != null ? iso(d.submittedAt) : null,
  }));
  const forms = (moodle.forms ?? []).map(f => ({ id: String(f.id), title: f.title, course: f.course ?? null, url: f.url ?? null,
    formURL: f.formURL ?? null, recent: !!f.recent, done: doneIDs.has(f.id),
    status: f.status ?? 'form', submittedAt: f.submittedAt != null ? iso(f.submittedAt) : null }));
  return { available: true, items, forms };
}

function noticesPayload(moodle, campus) {
  return {
    moodle: (moodle?.notices ?? []).map(n => ({ id: n.id, subject: n.subject, time: iso(n.time), read: !!n.read, url: n.url ?? null, status: n.status ?? 'unknown' })),
    moodleUnread: moodle?.unreadCount ?? 0,
    portal: (campus?.portlets ?? []).map(p => ({ title: p.title, lines: p.lines ?? [] })),
  };
}

const PATHS = ['/v1/status', '/v1/timetable', '/v1/deadlines', '/v1/changes', '/v1/notices', '/v1/refresh'];

/**
 * 問い合わせに答える（source は AppStore 相当：apiTokens・touchAPIToken・apiStatus・apiTimetable・apiDeadlines・apiChanges・apiNotices・apiRefresh）
 * @returns {{ status: number, body: object }}
 */
function handle(source, { method, path, query, headers }) {
  if (headers.origin != null) return { status: 403, body: { error: 'browser requests are not allowed' } };
  const token = match(headers.authorization, source.apiTokens());
  if (!token) return { status: 401, body: { error: 'a valid token is required (Authorization: Bearer chk_...)' } };
  source.touchAPIToken(token.id);
  const get = method === 'GET';
  if (get && ['/v1/status', '/v1', '/'].includes(path)) return { status: 200, body: source.apiStatus() };
  if (get && path === '/v1/timetable') return { status: 200, body: source.apiTimetable() };
  if (get && path === '/v1/deadlines') return { status: 200, body: source.apiDeadlines(query.include_done === '1' || query.include_done === 'true') };
  if (get && path === '/v1/changes') return { status: 200, body: source.apiChanges() };
  if (get && path === '/v1/notices') return { status: 200, body: source.apiNotices() };
  if (method === 'POST' && path === '/v1/refresh') return { status: 202, body: { started: source.apiRefresh(), refreshing: true } };
  if (PATHS.includes(path)) return { status: 405, body: { error: 'method not allowed' } };
  return { status: 404, body: { error: 'not found', paths: PATHS } };
}

/** 受け付ける側（設定に合わせて始める・止める・作り直す） */
class ApiServer {
  constructor(source) {
    this.source = source;
    this.server = null;
    this.running = null; // { port, lan }
    this.lastError = null;
  }

  apply({ enabled, lan, port }) {
    if (!enabled) { this.stop(); return; }
    if (this.running && this.running.port === port && this.running.lan === lan) return;
    this.stop();
    const server = http.createServer((req, res) => this.onRequest(req, res, lan));
    server.headersTimeout = 10000;
    server.requestTimeout = 10000;
    server.on('connection', sock => {
      // 家の外・ほかの端末（「この PC だけ」のとき）からは、何も返さずに切る
      if (!(lan ? isPrivate(sock.remoteAddress) : isLoopback(sock.remoteAddress))) sock.destroy();
    });
    server.on('error', e => { this.lastError = `API を始められませんでした：${e.message}`; this.stop(); this.source.onApiChange?.(); });
    // この PC だけなら 127.0.0.1 でだけ受ける
    server.listen({ port, host: lan ? '::' : '127.0.0.1', ipv6Only: false }, () => { this.source.onApiChange?.(); });
    this.server = server;
    this.running = { port, lan };
    this.lastError = null;
  }

  stop() {
    if (this.server) { try { this.server.close(); } catch {} }
    this.server = null;
    this.running = null;
  }

  onRequest(req, res, lan) {
    if (!(lan ? isPrivate(req.socket.remoteAddress) : isLoopback(req.socket.remoteAddress))) { req.socket.destroy(); return; }
    const u = new URL(req.url ?? '/', 'http://x');
    const query = Object.fromEntries(u.searchParams);
    let out;
    try { out = handle(this.source, { method: req.method, path: u.pathname, query, headers: req.headers }); }
    catch { out = { status: 500, body: { error: 'internal error' } }; }
    const body = JSON.stringify(out.body);
    const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Connection: 'close' };
    if (out.status === 401) h['WWW-Authenticate'] = 'Bearer realm="campushub"';
    res.writeHead(out.status, h);
    res.end(body);
    req.resume();
  }
}

module.exports = { API_VERSION, DEFAULT_PORT, DEFAULT_PERIOD_TIMES, isPrivate, isLoopback, hash, newToken, match, periodNumber, periodTimes,
  timetablePayload, changesPayload, deadlinesPayload, noticesPayload, handle, ApiServer };
