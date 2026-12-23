'use strict';
// 状態管理と読み込みの流れ（Mac版 Store/AppStore.swift と同じ動き）。
// 画面（renderer）には emit() で状態をまるごと送り、画面からの操作は actions で受ける。

const fs = require('node:fs');
const path = require('node:path');
const { app, Notification } = require('electron');
const { fixOldURLs, DEFAULT_CONFIG, DEFAULT_PREFS, mergeDefaults, SafeURL, Urls, serviceLabel } = require('./config');
const { CredentialStore, deleteLegacyGoogleSecrets, Secrets } = require('./secrets');
const { HeadlessSession, WebError, clearAllSessions, sleep } = require('./web');
const Parsers = require('./parsers');
const Scripts = require('./scripts');
const Sample = require('./sample');
const Api = require('./api');
const FormMatch = require('./form-match');
const { Smart } = require('./smart');
const { Attendance } = require('./attendance');

const loading = () => ({ state: 'loading' });
const loaded = value => ({ state: 'loaded', value });
const notConfigured = message => ({ state: 'notConfigured', message });
const failed = message => ({ state: 'failed', message });

const monthKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/** 更新のあとに読み直す月：今月と、それまでに読み込んでいた月（"2026-12" の形）。[[年, 月]]、今月が先 */
function monthsToReload(keys, now = new Date()) {
  const cur = monthKey(now);
  const rest = [...new Set(keys)].filter(k => k !== cur && /^\d{4}-\d{2}$/.test(k)).sort();
  return [cur, ...rest].map(k => k.split('-').map(Number));
}

/** 診断ログのファイル（%APPDATA%\キャンパスハブ\logs\diagnostics.log）。ID・パスワード・内容は書かない */
const DiagFile = {
  get path() { return path.join(app.getPath('logs'), 'diagnostics.log'); },
  append(e) {
    try {
      fs.mkdirSync(path.dirname(this.path), { recursive: true });
      try { if (fs.statSync(this.path).size > 1_000_000) fs.rmSync(this.path); } catch {}
      const t = new Date(e.time);
      const off = -t.getTimezoneOffset();
      const pad = n => String(Math.abs(n)).padStart(2, '0');
      const iso = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`
        + `${off >= 0 ? '+' : '-'}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`;
      fs.appendFileSync(this.path, `${iso} [${e.service}] ${e.ok ? 'OK' : 'NG'} ${e.message}\n`);
    } catch {}
  },
};

class AppStore {
  constructor() {
    this.file = path.join(app.getPath('userData'), 'settings.json');
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {}; } catch {}
    this.config = mergeDefaults(DEFAULT_CONFIG, saved.config);
    // 「成績」「シラバス」の以前の初期値を一度だけ直す（そのあとで自分で選び直したページは変えない）
    this.urlsFixed = true;
    if (saved.urlsFixed !== true) this.config.campusSquare = fixOldURLs(this.config.campusSquare);
    this.prefs = mergeDefaults(DEFAULT_PREFS, saved.prefs);
    // 使い方の案内を入れる前から使っている人（設定はあるが、案内の記録が無い）は、全体の案内ではなく新しい機能の紹介を出す
    if (saved.prefs && typeof saved.prefs === 'object' && !('tourSeenVersion' in saved.prefs)) this.prefs.tourSeenVersion = '0.11.0';
    /** 手で付けた「完了」：id → { title, due }。doneIDs だけがあるのは 0.14.0 までの設定（引き継ぐまで oldDone に置く） */
    const marks = Array.isArray(saved.doneMarks) ? saved.doneMarks.filter(x => Array.isArray(x) && typeof x[0] === 'string' && x[1]) : null;
    this.oldDone = marks ? null : new Set(Array.isArray(saved.doneIDs) ? saved.doneIDs : []);
    this.doneMarks = new Map(marks ?? [...this.oldDone].map(id => [id, { title: '', due: null }]));
    /** 控えで回答済みにした記録（課題名・授業・日時・フォームの ID だけ）と、短い URL の行き先 */
    this.formRecords = Array.isArray(saved.formRecords) ? saved.formRecords.filter(r => r?.itemID && r.receipt) : [];
    this.formLinks = saved.formLinks && typeof saved.formLinks === 'object' ? saved.formLinks : {};
    /** 「コース（教材）」から外したコース（もう受けていないコースなど）の ID */
    this.hiddenCourses = new Set(Array.isArray(saved.hiddenCourses) ? saved.hiddenCourses.filter(Number.isSafeInteger) : []);
    /** 「AI の判断を取り消す」を押した課題（ページの URL）。AI はもう提出済みにしない */
    this.aiSubmitRejected = new Set(Array.isArray(saved.aiSubmitRejected) ? saved.aiSubmitRejected.filter(u => typeof u === 'string').slice(-300) : []);
    /** 外のアプリ向けの API の鍵（ハッシュだけ）: [{ id, name, hash, created, lastUsed }] */
    this.apiTokenList = Array.isArray(saved.apiTokens) ? saved.apiTokens.filter(t => t && typeof t.hash === 'string') : [];

    this.moodle = loading();
    this.campus = loading();
    this.lastUpdated = null;
    /** アプリの自動更新（updater.js が書き換える）: null | { status: 'downloading' | 'ready', version, percent } */
    this.update = null;
    this.isRefreshing = false;
    this.toast = null;
    this.diagnostics = [];
    this.campusMenu = [];
    this.monthItems = {};
    this.monthErrors = {};
    this.monthLoading = new Set();

    this.sessions = {};
    this.browsers = {};
    this.listeners = new Set();
    this.emitTimer = null;
    this.notifyTimer = null;
    this.scheduled = [];
    this.refreshSecrets();
    this.mailDataRemoved = saved.mailDataRemoved === true;
    // 0.8.1 で「AI に聞く」を既定でオンにした。0.8.0 の既定（オフ）のまま保存した人も、一度だけオンにする
    this.aiDefaultApplied = saved.aiDefaultApplied === true;
    if (!this.aiDefaultApplied) { this.prefs.aiEnabled = true; this.aiDefaultApplied = true; }
    this.removeMailData();
    /** AI を使う人向け：大学メール・フォームの控えメール・今日のタスク（smart.js） */
    this.smart = new Smart(this);
    this.attendance = new Attendance(this);
  }

  /** メール連携は 0.4.0 でいったん廃止した（0.10.0 で戻した）。0.3.x までの版が保存した Google の情報と設定を、一度だけ消す */
  removeMailData() {
    if (this.mailDataRemoved) return;
    try {
      // 0.10.0 でメールを戻した。0.3.x までの Google の情報は、ここで一度だけ消す（新しく保存したものは消さない：smart.saveClient で済みにする）
      deleteLegacyGoogleSecrets();
      this.config.mail.googleClientID = '';
      this.config.mail.address = '';
      this.mailDataRemoved = true;
      this.save();
    } catch (e) {
      this.mailDataRemoved = false;
      this.diag('全体', '以前のメール連携の情報を消せませんでした（次の起動でもう一度試します）', false);
    }
  }

  /** 保存済みかどうか（復号は保存・削除のときだけ行い、結果を覚えておく） */
  refreshSecrets() {
    this.savedUsername = { moodle: CredentialStore.read('moodle')?.username ?? null, campus: CredentialStore.read('campus')?.username ?? null };
  }

  // MARK: - 画面への通知

  onChange(fn) { this.listeners.add(fn); }

  emit() {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      const s = this.snapshot();
      for (const fn of this.listeners) fn(s);
    }, 16);
  }

  snapshot() {
    const browsers = {};
    for (const [k, b] of Object.entries(this.browsers)) browsers[k] = b.info();
    return {
      config: this.config, prefs: this.prefs, doneIDs: [...this.doneIDs], hiddenCourses: [...this.hiddenCourses],
      moodle: this.moodle, campus: this.campus,
      lastUpdated: this.lastUpdated, isRefreshing: this.isRefreshing, toast: this.toast,
      diagnostics: this.diagnostics, campusMenu: this.campusMenu,
      savedUsername: this.savedUsername,
      monthItems: this.monthItems, monthErrors: this.monthErrors, monthLoading: [...this.monthLoading],
      browsers, encryptionAvailable: Secrets.available(), diagPath: DiagFile.path,
      update: this.update, appVersion: app.getVersion(),
      // 鍵はハッシュを渡さず、名前と日付だけ
      api: { tokens: this.apiTokenList.map(({ id, name, created, lastUsed }) => ({ id, name, created, lastUsed: lastUsed ?? null })),
        running: this.apiServer?.running ?? null, error: this.apiServer?.lastError ?? null },
      // AI に聞く（main/assist.js）
      ai: this.assist?.snapshot() ?? null,
      // 出席キーワード登録の授業一覧（main/attendance.js）
      attendance: this.attendance?.snapshot() ?? null,
      // メール・今日のタスク（main/smart.js）：mail, aiReady, google, smartWork, today
      ...(this.smart?.snapshot() ?? {}),
    };
  }

  /** undoID：「完了にしました」の知らせから元に戻せる、やることの ID */
  setToast(t, undoID = null) {
    this.toast = t ? { text: t, id: Date.now(), undoID } : null;
    this.emit();
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify({ config: this.config, prefs: this.prefs, ...(this.oldDone ? { doneIDs: [...this.doneIDs] } : { doneMarks: [...this.doneMarks] }),
        formRecords: this.formRecords, formLinks: this.formLinks, hiddenCourses: [...this.hiddenCourses], aiSubmitRejected: [...this.aiSubmitRejected], mailDataRemoved: this.mailDataRemoved, urlsFixed: this.urlsFixed, aiDefaultApplied: this.aiDefaultApplied, apiTokens: this.apiTokenList }, null, 2));
      fs.renameSync(this.file + '.tmp', this.file);
    } catch (e) {
      this.diag('全体', `設定を保存できませんでした: ${e.message}`, false);
    }
  }

  diag(service, message, ok = true) {
    const e = { id: `${Date.now()}-${Math.random()}`, time: Date.now(), service, message, ok };
    this.diagnostics.push(e);
    if (this.diagnostics.length > 300) this.diagnostics.splice(0, this.diagnostics.length - 300);
    DiagFile.append(e);
    this.emit();
  }

  // MARK: - 設定

  setConfig(keyPath, value) {
    const keys = String(keyPath).split('.');
    let o = this.config;
    for (const k of keys.slice(0, -1)) {
      if (!o[k] || typeof o[k] !== 'object') return;
      o = o[k];
    }
    const last = keys.at(-1);
    if (!(last in o) || typeof value !== 'string') return;
    o[last] = value;
    this.save();
    this.emit();
  }

  setPref(key, value) {
    if (!(key in DEFAULT_PREFS) || typeof value !== typeof DEFAULT_PREFS[key]) return;
    const old = this.prefs[key];
    if (old === value) return;
    this.prefs[key] = value;
    this.save();
    this.emit();
    if (key === 'useSampleData' || key === 'deadlineWindowDays') this.refresh();
    if (key === 'notificationsEnabled' || key === 'notifyHoursBefore') this.updateNotifications();
    if (key === 'apiEnabled' || key === 'apiLAN' || key === 'apiPort') this.applyApi();
    if (key === 'aiEnabled') this.assist?.apply();
    if (key === 'showToday') this.smart?.scheduleToday(0);
  }

  // MARK: - 外のアプリ向けの API（api.js）

  applyApi() {
    if (!this.apiServer) this.apiServer = new Api.ApiServer(this);
    const port = Number.isInteger(this.prefs.apiPort) && this.prefs.apiPort > 0 && this.prefs.apiPort < 65536 ? this.prefs.apiPort : Api.DEFAULT_PORT;
    this.apiServer.apply({ enabled: this.prefs.apiEnabled, lan: this.prefs.apiLAN, port });
    this.emit();
  }

  onApiChange() { this.emit(); }

  setPeriodTime(n, value) {
    const k = String(n);
    if (!(k in this.prefs.periodTimes) || typeof value !== 'string') return;
    this.prefs.periodTimes[k] = value.trim().slice(0, 20);
    this.save();
    this.emit();
  }

  /** 鍵を作る（鍵そのものを返す。保存するのはハッシュだけ） */
  issueApiToken(name) {
    const token = Api.newToken();
    this.apiTokenList.push({ id: require('node:crypto').randomUUID(), name: String(name ?? '').trim().slice(0, 60) || '名前なし', hash: Api.hash(token), created: Date.now(), lastUsed: null });
    this.save();
    this.emit();
    return token;
  }

  revokeApiToken(id) {
    this.apiTokenList = this.apiTokenList.filter(t => t.id !== id);
    this.save();
    this.emit();
  }

  // API が読むもの（Mac 版 AppStore の LocalAPISource と同じ）
  apiTokens() { return this.apiTokenList; }
  touchAPIToken(id) {
    const t = this.apiTokenList.find(x => x.id === id);
    if (!t || (t.lastUsed && Date.now() - t.lastUsed < 60e3)) return; // 書き込みを減らすため、1 分に 1 回だけ
    t.lastUsed = Date.now();
    this.save();
  }
  apiStatus() {
    const st = s => ({ state: s.state, ...(s.message ? { message: s.message } : {}) });
    return { app: 'campushub', version: app.getVersion(), apiVersion: Api.API_VERSION, university: this.config.universityName,
      lastUpdated: this.lastUpdated ? new Date(this.lastUpdated).toISOString() : null, refreshing: this.isRefreshing,
      moodle: st(this.moodle), campus: st(this.campus), sample: this.prefs.useSampleData };
  }
  apiTimetable() { return Api.timetablePayload(this.campus.value?.timetable, this.prefs.periodTimes); }
  apiDeadlines(includeDone) { return Api.deadlinesPayload(this.moodle.value, this.doneIDs, includeDone); }
  apiChanges() { return Api.changesPayload(this.campus.value); }
  apiNotices() { return Api.noticesPayload(this.moodle.value, this.campus.value); }
  apiRefresh() {
    if (this.isRefreshing) return false;
    this.refresh();
    return true;
  }

  resetConfig() {
    this.config = structuredClone(DEFAULT_CONFIG);
    this.save();
    this.setToast('URLを初期値に戻しました');
  }

  setCampusPage(key, url) {
    if (!['timetable', 'cancellations', 'grades'].includes(key) || !SafeURL.https(url)) return;
    this.config.campusSquare[key] = SafeURL.stableCampusURL(url);
    this.save();
    this.setToast('設定しました。次の更新から反映されます');
  }

  // MARK: - ログイン情報

  credentials(s) {
    return CredentialStore.read(s === 'campus' && this.prefs.sameCredentials ? 'moodle' : s);
  }

  loginCredentials(s) { return this.prefs.autoLogin ? this.credentials(s) : null; }

  saveCredentials(service, username, password) {
    const u = String(username ?? '').trim();
    if (!u || !password) return 'IDとパスワードを入力してください。';
    if (!Secrets.available()) return 'このPCでは暗号化した保存が使えません。';
    if (!CredentialStore.save(service, { username: u, password: String(password) })) return '保存に失敗しました。';
    this.refreshSecrets();
    this.setToast(`${serviceLabel(service)}のログイン情報を保存しました`);
    this.refresh();
    return null;
  }

  deleteCredentials(service) {
    CredentialStore.delete(service);
    this.refreshSecrets();
    this.setToast(`${serviceLabel(service)}のログイン情報を削除しました`);
  }

  async clearSessions() {
    await clearAllSessions();
    for (const s of Object.values(this.sessions)) s.destroy();
    this.sessions = {};
    this.setToast('ログイン状態（Cookie）を消去しました');
    await this.refresh();
  }

  // MARK: - やること

  /** コースを「コース（教材）」の一覧から外す・戻す */
  setCourseHidden(id, hidden) {
    if (!Number.isSafeInteger(id)) return;
    if (hidden) this.hiddenCourses.add(id); else this.hiddenCourses.delete(id);
    this.save();
    this.emit();
  }

  /** AI が「提出済み」と判断した課題を、元の判定に戻す（まちがっていたとき）。同じ課題は、もう AI に聞かない */
  rejectAISubmit(url) {
    if (typeof url !== 'string' || !url) return;
    this.aiSubmitRejected.add(url);
    const snap = this.moodle.value;
    for (const d of [...(snap?.deadlines ?? []), ...(snap?.notices ?? [])]) {
      if (d.url === url && d.status === 'submittedAI') { d.status = d.aiPrev ?? 'unknown'; delete d.aiEvidence; }
    }
    this.diag('AI', '提出済みという AI の判断を取り消しました', true);
    this.save();
    this.updateNotifications();
    this.emit();
    this.smart.scheduleToday(0);
  }

  get doneIDs() { return new Set(this.doneMarks.keys()); }

  /**
   * フォームの提出確認（Mac 版 FormCheck と同じ決まり）。控えと照合して「回答済み」にし、使い回された活動の「完了」を外す
   */
  async checkForms(snap) {
    const receipts = this.smart.receipts ?? [];
    const all = () => [...snap.deadlines, ...(snap.forms ?? [])].filter(d => d.status === 'form');
    for (const u of new Set(all().map(d => d.formURL).filter(Boolean))) {
      if (!this.formLinks[u]) { const id = await FormMatch.resolve(u); if (id) this.formLinks[u] = id; }
    }
    // 確かめているあいだに読み直していたら、古い一覧には入れない
    if (this.moodle.value !== snap) return;
    const forms = all();
    const items = forms.map(d => ({ id: d.id, title: d.title, formID: this.formLinks[d.formURL] ?? null, opens: d.opens ?? null, due: d.due ?? null }));
    const hits = FormMatch.match(items, receipts);
    const receipted = new Set();
    for (const d of forms) {
      let rec = FormMatch.findRecord(this.formRecords, d);
      if (!rec && hits.has(d.id)) this.formRecords.push(rec = { itemID: d.id, title: d.title, course: d.course ?? null, due: d.due ?? null, receipt: hits.get(d.id) });
      if (rec) { d.status = 'formReceipt'; d.submittedAt = rec.receipt.date; receipted.add(d.id); }
    }
    // 同じ課題の通知も回答済みにする
    const urls = new Set(snap.deadlines.filter(d => d.url && d.status === 'formReceipt').map(d => d.url));
    for (const n of snap.notices ?? []) if (n.url && Parsers.isActivityURL(n.url) && urls.has(n.url)) n.status = 'formReceipt';
    const info = FormMatch.infoOf(snap), before = this.doneMarks.size;
    if (this.oldDone) {
      // 引き継ぐ前に今の版で付けたもの（題名あり）はそのまま
      const fresh = [...this.doneMarks].filter(([, m]) => m.title);
      this.doneMarks = new Map([...FormMatch.migrateDone([...this.oldDone].filter(id => this.doneMarks.has(id)), info, receipted), ...fresh]);
      this.oldDone = null;
    } else this.doneMarks = FormMatch.keepDone(this.doneMarks, info);
    if (this.doneMarks.size !== before) this.diag('アプリ', `フォームの「完了」${before - this.doneMarks.size}件を外しました（別の回に変わった・確かめ直し）`, true);
    this.diag('メール', `フォームの提出確認：控え ${receipts.length}通・フォーム ${items.length}件（ID が分かるもの ${items.filter(i => i.formID).length}件）→ 回答済み ${receipted.size}件`, true);
    this.save();
    this.updateNotifications();
    this.emit();
    this.smart.scheduleToday();
  }

  toggleDone(id) {
    if (this.doneMarks.has(id)) this.doneMarks.delete(id);
    else this.doneMarks.set(id, FormMatch.infoOf(this.moodle.value).get(id) ?? { title: '', due: null });
    this.save();
    // 押しまちがえても、すぐ戻せるようにする
    if (this.doneMarks.has(id)) this.setToast('完了にしました', id);
    else if (this.toast?.undoID === id) this.setToast(null);
    this.emit();
    this.smart?.scheduleToday();
  }

  // MARK: - カレンダー

  async loadMonth(year, month, force = false) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if (this.prefs.useSampleData || this.monthLoading.has(key) || (!force && this.monthItems[key])) return;
    const dash = Urls.moodleDashboard(this.config), host = Urls.loginHost(this.config, 'moodle');
    if (!dash || !host) return;
    this.monthLoading.add(key);
    this.emit();
    const s = this.session('moodle');
    try {
      let raw = await s.run(Scripts.moodleMonth, { year, mon: month }, 'page');
      if (typeof raw !== 'string' || raw.includes('nosesskey')) {
        await s.ensureLoggedIn(dash, host, this.config.moodleLogin, this.loginCredentials('moodle'), (m, ok) => this.diag('Moodle', m, ok));
        raw = await s.run(Scripts.moodleMonth, { year, mon: month }, 'page');
      }
      const items = Parsers.parseMonth(typeof raw === 'string' ? raw : '', this.config);
      this.monthItems[key] = items;
      delete this.monthErrors[key];
      this.diag('Moodle', `カレンダー ${key}: ${items.length}件`);
    } catch (e) {
      this.monthErrors[key] = e.message;
      this.diag('Moodle', `カレンダー ${key}: ${e.message}`, false);
    } finally {
      this.monthLoading.delete(key);
      this.emit();
    }
  }

  // MARK: - 読み込み

  async refresh() {
    if (this.isRefreshing) return;
    this.isRefreshing = true;
    this.emit();
    try {
      if (this.prefs.useSampleData) {
        this.moodle = loaded(Sample.moodle());
        this.campus = loaded(Sample.campus());
        await this.smart.loadMail();
        this.lastUpdated = Date.now();
        this.smart.scheduleToday(0);
        return;
      }
      this.diag('全体', '更新を開始しました');
      this.moodle = loading();
      this.campus = loading();
      this.emit();
      const m = this.fetchMoodle().then(v => { this.moodle = v; this.emit(); });
      // 授業の時間なら、時間割を読んだあとに出席の状況も確かめる（10 分に 1 回まで）
      const c = this.fetchCampus().then(v => { this.campus = v; this.emit(); this.attendance.maybeAuto(); });
      // 大学メール（AI を使えるときだけ。AI の整理は裏で続く）
      const g = this.smart.loadMail().catch(e => this.diag('メール', e.message, false));
      await Promise.all([m, c, g]);
      // 読み込み済みの月（カレンダーで開いた来月など）も読み直す。今月だけにすると、開いている月の予定が消えたままになる
      const months = monthsToReload(Object.keys(this.monthItems));
      this.monthItems = {};
      this.lastUpdated = Date.now();
      for (const [y, mon] of months) await this.loadMonth(y, mon);
      this.updateNotifications();
      this.smart.scheduleToday(0);
    } finally {
      this.isRefreshing = false;
      this.emit();
    }
  }

  session(s) {
    if (!this.sessions[s] || this.sessions[s].win.isDestroyed()) this.sessions[s] = new HeadlessSession();
    return this.sessions[s];
  }

  async fetchMoodle() {
    const dash = Urls.moodleDashboard(this.config), host = Urls.loginHost(this.config, 'moodle');
    if (!dash || !host) return notConfigured('MoodleのURLが正しくありません。設定を確認してください。');
    const s = this.session('moodle');
    const log = (m, ok) => this.diag('Moodle', m, ok);
    try {
      await s.ensureLoggedIn(dash, host, this.config.moodleLogin, this.loginCredentials('moodle'), log);
      const start = new Date(); start.setHours(0, 0, 0, 0);
      const from = Math.floor((start.getTime() - 14 * 86400e3) / 1000);
      const to = Math.floor((Date.now() + this.prefs.deadlineWindowDays * 86400e3) / 1000);
      const raw = await s.run(Scripts.moodleFetch, { from, to }, 'page');
      if (typeof raw !== 'string') { log('読み取りスクリプトの結果が空です', false); throw new Error('Moodleの応答を読み取れませんでした。'); }
      const snap = Parsers.parseMoodle(raw, this.config, log);
      await this.checkSubmissions(snap, s, log);
      delete snap.calendarDue;
      // AI を使える人は、プログラムで「未提出」「判定できない」になったものを AI にも確かめてもらう（裏で）
      this.smart.checkSubmissions(snap, this.pageTexts ?? new Map());
      // コースのページを見て回るのは時間がかかる（URL の活動が数百件）ので、締切を先に出してから裏で行う
      snap.forms = [];
      snap.formsLoading = true;
      this.scanCourseForms(snap, s, log);
      return loaded(snap);
    } catch (e) {
      if (e instanceof WebError && e.kind === 'needsLogin') return notConfigured(e.message);
      log(e.message, false);
      return failed(e.message);
    }
  }

  /** 課題・アンケートのページを開いて提出状況を確かめる。
   *  通知（「提出期限 …: 第7回課題」など）も、リンク先が課題などのページなら同じように確かめる */
  async checkSubmissions(snap, s, log) {
    const targets = snap.deadlines.filter(d => d.url).slice(0, 60);
    const noticeTargets = snap.notices.filter(n => n.url && Parsers.isActivityURL(n.url));
    // 月のカレンダーにだけある締切（表示期間内）。ページに外部フォームがあれば締切に加える
    const limit = Date.now() + this.prefs.deadlineWindowDays * 86400e3;
    const calendarDue = (snap.calendarDue ?? []).filter(d => d.url && d.due <= limit).slice(0, 40);
    const urls = [...new Set([...targets.map(d => d.url), ...noticeTargets.map(n => n.url), ...calendarDue.map(d => d.url)])];
    if (!urls.length) return;
    try {
      const raw = await s.run(Scripts.moodleSubmissionStatus, { urls }, 'page');
      let results;
      try { results = JSON.parse(raw); } catch { results = null; }
      if (!Array.isArray(results)) { log('提出状況の確認: 結果を読めませんでした', false); return; }
      const byURL = new Map();
      for (const r of results) if (!byURL.has(r.url)) byURL.set(r.url, r);
      const valid = ['unknown', 'submitted', 'notSubmitted', 'notOpenYet', 'form', 'draft'];
      // 未提出・判定できないものの、提出状況の部分の文（AI に確かめてもらう。メモリの中だけ）
      this.pageTexts = new Map(results.filter(r => typeof r.text === 'string' && r.text).map(r => [r.url, r.text.slice(0, 1500)]));
      for (const d of snap.deadlines) {
        const r = d.url && byURL.get(d.url);
        if (!r) continue;
        d.status = valid.includes(r.status) ? r.status : 'unknown';
        d.formURL = r.form ? SafeURL.https(r.form) : null;
      }
      for (const n of noticeTargets) {
        const r = byURL.get(n.url);
        if (r) n.status = valid.includes(r.status) ? r.status : 'unknown';
      }
      let added = 0;
      for (const d of calendarDue) {
        const r = byURL.get(d.url);
        if (r?.status !== 'form') continue;
        d.status = 'form';
        d.formURL = r.form ? SafeURL.https(r.form) : null;
        snap.deadlines.push(d);
        added++;
      }
      if (calendarDue.length) log(`カレンダーにだけある締切 ${calendarDue.length}件のうち、外部フォームの課題 ${added}件を追加`, true);
      snap.deadlines.sort((a, c) => a.due - c.due);
      // 何の文言で判定したかを集計してログに残す（内容は残さない）
      const counts = {};
      for (const r of results) { const k = `${r.status}:${r.hit}`; counts[k] = (counts[k] ?? 0) + 1; }
      log(`提出状況の確認 ${results.length}件: ` + Object.entries(counts).map(([k, v]) => `${k}×${v}`).sort().join(' / '), true);
      // 「提出したのに未提出と出る」の確かめ用：今週の締切で、済んでいないと判定したものを 1 件ずつ（課題名と判定の言葉だけ）
      const week = Date.now() + 8 * 86400e3;
      const open = snap.deadlines.filter(d => d.url && d.due <= week && ['notSubmitted', 'unknown', 'draft'].includes(d.status));
      for (const d of open.slice(0, 15)) log(`未提出などと判定：${d.title}（${d.course ?? ''}）→ ${d.status}:${byURL.get(d.url)?.hit ?? ''}`, true);
      if (noticeTargets.length) {
        const doneN = noticeTargets.filter(n => Parsers.doneStatus(n.status)).length;
        log(`通知のうち課題などへのリンク ${noticeTargets.length}件: 提出済み ${doneN}件を「提出済みの通知」にまとめます`, true);
      }
    } catch (e) {
      log(`提出状況の確認に失敗: ${e.message}`, false);
    }
  }

  async scanCourseForms(snap, s, log) {
    const gen = (this.formScanGen = (this.formScanGen ?? 0) + 1);
    try {
      await this.findCourseForms(snap, s, log);
    } catch (e) {
      log(`フォームの確認に失敗: ${e.message}`, false);
    } finally {
      snap.formsLoading = false;
      // 読み込み中に更新し直していたら、古い結果は使わない
      if (gen === this.formScanGen && this.moodle.value === snap) {
        this.updateNotifications();
        this.emit();
        // フォームの課題を、控えメールで「回答済み」にする
        this.checkForms(snap).catch(e => this.diag('メール', `フォームの提出確認に失敗: ${e.message}`, false));
      }
    }
  }

  /** コースのページから、カレンダーに載らないフォーム（「URL」「ページ」「ラベル」に置かれた Google フォームなど）を探す。
   *  非表示にしたコースと、終了したコースは見ない */
  async findCourseForms(snap, s, log) {
    snap.forms = [];
    const now = Date.now();
    const hidden = new Set(this.hiddenCourses ?? []);
    const ids = snap.courses.filter(c => !hidden.has(c.id) && (c.endDate == null || c.endDate > now - 14 * 86400e3)).map(c => c.id).slice(0, 40);
    if (!ids.length) return;
    try {
      // URL の活動のリンク先は変わらないので、確かめた結果を覚えておき、次からは開かない
      // 先生がリンク先を差し替えることがあるので、今の回はいつも開き直し（scripts.js）、1 日たったら全部を忘れる
      if (!this.formCache || Date.now() - this.formCacheSince > 86400e3) { this.formCache = {}; this.formCacheSince = Date.now(); }
      const raw = await s.run(Scripts.moodleCourseForms, { ids, known: this.formCache }, 'page');
      const known = snap.deadlines.map(d => Parsers.cmID(d.url) ?? (d.formURL ? `form:${d.formURL}` : null)).filter(Boolean);
      const r = Parsers.parseCourseForms(typeof raw === 'string' ? raw : '', this.config, snap.courses, known, now, this.prefs.deadlineWindowDays);
      Object.assign(this.formCache, r.checked);
      snap.deadlines.push(...r.deadlines);
      snap.deadlines.sort((a, c) => a.due - c.due);
      snap.forms = r.forms;
      const st = r.stats ?? {};
      log(`コースのページ ${st.courses ?? 0}件（活動 ${st.activities ?? 0}件・URL ${st.urls ?? 0}件・開いたページ ${st.opened ?? 0}件${st.cached ? `・確認済み ${st.cached}件` : ''}${st.skippedPages ? `・開かなかった ${st.skippedPages}件` : ''}${st.errors ? `・失敗 ${st.errors}件` : ''}）から外部フォーム: `
        + `締切あり ${r.deadlines.length}件・締切の記載なし ${r.forms.length}件（うち今の回 ${r.forms.filter(f => f.recent).length}件）・締切を過ぎた／1か月以上前の回／表示期間より先 ${r.skipped}件`, st.errors ? false : true);
    } catch (e) {
      log(`コースのページからフォームを探せませんでした: ${e.message}`, false);
    }
  }

  async fetchCampus() {
    const portal = SafeURL.https(this.config.campusSquare.portal), host = Urls.loginHost(this.config, 'campus');
    if (!portal || !host) return notConfigured('Campus SquareのURLが正しくありません。設定を確認してください。');
    const s = this.session('campus');
    const log = (m, ok) => this.diag('Campus Square', m, ok);
    try {
      await s.ensureLoggedIn(portal, host, this.config.campusLogin, this.loginCredentials('campus'), log);
      await sleep(1500); // ポータルの枠は後から読み込まれることがある
      const portlets = (await s.runJSON(Scripts.campusPortlets)) ?? [];
      log(`ポータルの枠: ${portlets.length}個（${portlets.map(p => p.title).join('、')}）`, true);
      const menu = (await s.runJSON(Scripts.campusMenu)) ?? [];
      this.campusMenu = menu.map(m => [m.text, m.flow]);
      log('メニュー: ' + menu.map(m => `${m.text || '?'}=${m.flow}`).join(' / '), true);
      const warnings = [];

      let timetable = null;
      const ttURL = SafeURL.https(this.config.campusSquare.timetable);
      if (ttURL) {
        try {
          await s.load(ttURL);
          await sleep(3000);
          timetable = await s.runJSON(Scripts.campusTimetable);
          if (!timetable) {
            const h = await s.run(Scripts.pageHeading).catch(() => null);
            if (typeof h === 'string') {
              log(`時間割ページの見出し: ${h}`, false);
              const shapes = await s.run(Scripts.tableShapes).catch(() => null);
              if (typeof shapes === 'string') log(`表の構造: ${shapes}`, false);
            }
          }
          log(`時間割ページ ${s.where}: ` + (timetable ? `${timetable.periods.length}時限分` : '表が見つかりません'), !!timetable);
          if (!timetable) warnings.push('時間割ページで表を見つけられませんでした。「ブラウザ」タブで時間割を開き、「このページを時間割に設定」を押してください。');
        } catch (e) { warnings.push('時間割: ' + e.message); log(`時間割: ${e.message}`, false); }
      }

      let cancellations = null;
      const cURL = SafeURL.https(this.config.campusSquare.cancellations);
      if (cURL) {
        try {
          await s.load(cURL);
          await sleep(1000);
          cancellations = await s.runJSON(Scripts.campusCancellations);
          if (cancellations) {
            const kinds = {};
            for (const r of cancellations.rows) kinds[r[4]] = (kinds[r[4]] ?? 0) + 1;
            log(`休講・補講（一覧・今日から5週間）: ${cancellations.rows.length}件` + Object.entries(kinds).map(([k, n]) => ` ${k}×${n}`).join(''), true);
          } else {
            // 休講補講参照以外のページが設定されているときは、いちばん大きい表を読む
            cancellations = await s.runJSON(Scripts.largestTable);
            log(`休講ページ ${s.where}: ${cancellations?.rows?.length ?? 0}行`, true);
          }
        } catch (e) { warnings.push('休講情報: ' + e.message); log(`休講: ${e.message}`, false); }
      }
      return loaded({ timetable, portlets, cancellations, warnings });
    } catch (e) {
      if (e instanceof WebError && e.kind === 'needsLogin') return notConfigured(e.message);
      log(e.message, false);
      return failed(e.message);
    }
  }

  // MARK: - 締切の通知（アプリが起動している間だけ。Windows の通知センターに出る）

  updateNotifications() {
    this.scheduled = [];
    if (!this.prefs.notificationsEnabled || this.prefs.useSampleData || !Notification.isSupported()) return;
    const now = Date.now();
    const deadlines = (this.moodle.value?.deadlines ?? []).filter(d => d.due > now && d.needsAction && !Parsers.doneStatus(d.status));
    for (const d of deadlines.slice(0, 50)) {
      const fireAt = d.due - this.prefs.notifyHoursBefore * 3600e3;
      if (fireAt > now) this.scheduled.push({ id: d.id, fireAt, body: [d.title, d.course].filter(Boolean).join(' / ') });
    }
    if (!this.notifyTimer) {
      this.notifyTimer = setInterval(() => this.fireNotifications(), 30000);
    }
  }

  fireNotifications() {
    const now = Date.now();
    const due = this.scheduled.filter(n => n.fireAt <= now);
    this.scheduled = this.scheduled.filter(n => n.fireAt > now);
    for (const n of due) {
      if (this.doneIDs.has(n.id)) continue;
      new Notification({ title: '締切が近づいています', body: n.body }).show();
    }
  }

  testNotification() {
    if (!Notification.isSupported()) return this.setToast('このPCでは通知を使えません');
    new Notification({ title: 'キャンパスハブ', body: '通知のテストです。締切が近づくとこのように知らせます。' }).show();
  }
}

module.exports = { AppStore, monthKey, monthsToReload, DiagFile };
