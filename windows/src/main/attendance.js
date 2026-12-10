'use strict';
// 出席キーワード登録（https://syusseki.shonan-it.ac.jp/campusaa/。ID・パスワードはキャンパススクエアと同じ）。
// - 授業一覧（その日の授業・申告済みかどうか）は、裏のウィンドウでログインして読み、すぐログアウトする
// - 出席の登録は、アプリ内ブラウザでログイン → その授業を選ぶところまでアプリが進め、番号は学生が公式の画面で押す
//   （番号を順に試すようなことはしない。送るのは学生が選んだものだけ）
// Mac 版は Sources/CampusHub/Store/Attendance.swift（同じ規則）

const { HeadlessSession, WebError, runAutoLogin, sleep } = require('./web');
const Scripts = require('./scripts');
const { SafeURL } = require('./config');

/** 学籍番号のアルファベットは大文字で入れる決まり（ログインページに書いてある） */
const upperCreds = c => (c && c.username ? { username: String(c.username).trim().toUpperCase(), password: c.password } : null);

/** 「09:00-10:30」→ [分, 分]（logic.js の TodayPlan.range と同じ） */
function range(s) {
  const m = String(s ?? '').normalize('NFKC').match(/(\d{1,2})[:：](\d{2})\s*[~〜～\-－ー]\s*(\d{1,2})[:：](\d{2})/);
  return m ? [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])] : null;
}

const DAYS = ['日', '月', '火', '水', '木', '金', '土'];

/**
 * 今が授業の時間か（始まる 10 分前〜終わるまで）。時間割の今日のコマの時刻（見出し → 設定の時限の時刻）で見る。
 * 授業中なら { period: '3', start, end }（分）、そうでなければ null
 */
function classNow(tt, periodTimes, now = Date.now()) {
  const d = new Date(now);
  const day = DAYS[d.getDay()];
  const min = d.getHours() * 60 + d.getMinutes();
  for (const p of tt?.periods ?? []) {
    const text = String(p.byDay?.[day] ?? '').trim();
    if (!text || text === '-' || text === '－' || text.includes('休講')) continue;
    const n = (String(p.label ?? '').normalize('NFKC').match(/\d+/) ?? [])[0];
    const r = range(p.label) ?? (n != null ? range(periodTimes?.[n]) : null);
    if (r && min >= r[0] - 10 && min <= r[1]) return { period: n ?? '', start: r[0], end: r[1], text };
  }
  return null;
}

/** 授業一覧の 1 行が申告済みか */
const isDone = row => /済/.test(String(row?.status ?? ''));

/** 「12/10(木)・3時限」から時限の数字 */
const periodOf = row => (String(row?.when ?? '').normalize('NFKC').match(/(\d+)\s*時限/) ?? [])[1] ?? null;

/** 授業一覧の時刻のついた要約（診断ログ用。名前は出さない） */
const summary = rows => `${rows.length}件（申告済 ${rows.filter(isDone).length}件・未申告 ${rows.filter(r => !isDone(r)).length}件・選べる ${rows.filter(r => r.args).length}件）`;

/** 自動で確かめるのは 10 分に 1 回まで */
const AUTO_INTERVAL = 10 * 60e3;

class Attendance {
  /** @param {import('./store').AppStore} store */
  constructor(store) {
    this.store = store;
    this.state = { status: 'idle', rows: [], checkedAt: null, message: null };
    this.lastAuto = 0;
  }

  snapshot() { return this.state; }

  url() { return SafeURL.https(this.store.config.campusSquare.attendance); }

  host() { const u = this.url(); return u ? SafeURL.host(u) : null; }

  set(patch) { this.state = { ...this.state, ...patch }; this.store.emit(); }

  /** 更新のあと：授業の時間なら、授業一覧を確かめる（10 分に 1 回まで） */
  maybeAuto(now = Date.now()) {
    if (this.store.prefs.useSampleData || !this.store.prefs.showAttendance) return;
    if (!classNow(this.store.campus.value?.timetable, this.store.prefs.periodTimes, now)) return;
    if (now - this.lastAuto < AUTO_INTERVAL) return;
    this.lastAuto = now;
    this.check().catch(() => {});
  }

  /** 授業一覧を読む（裏のウィンドウでログイン → 読む → ログアウト） */
  async check() {
    if (this.state.status === 'loading') return;
    const url = this.url(), host = this.host();
    const log = (m, ok) => this.store.diag('出席', m, ok);
    if (!url || !host) return this.set({ status: 'failed', message: '出席管理の URL が正しくありません。設定を確認してください。' });
    const creds = upperCreds(this.store.loginCredentials('campus'));
    if (!creds) return this.set({ status: 'notConfigured', message: 'キャンパススクエアの ID・パスワードを設定で保存すると、出席の状況を確かめられます。' });
    this.set({ status: 'loading', message: null });
    const s = new HeadlessSession();
    try {
      await s.load(url);
      if (await runAutoLogin(s.wc, this.store.config.campusLogin, null, { submit: false, checkOnly: true }) === 'login') {
        let cur = null;
        try { cur = new URL(s.wc.getURL()); } catch {}
        if (!cur || cur.protocol !== 'https:' || cur.hostname.toLowerCase() !== host) throw new WebError('loginFailed');
        const before = s.finished;
        const r = await runAutoLogin(s.wc, this.store.config.campusLogin, creds, { submit: true, checkOnly: false });
        if (r !== 'submitted') throw new WebError('loginFailed');
        await s.waitForFinish(before, 30000);
        await sleep(500);
      }
      const r = await s.runJSON(Scripts.attendanceList);
      if (!r?.list) {
        log(`授業一覧が見つかりません（${s.where}・${r?.heading || r?.title || '?'}）`, false);
        throw new WebError('loginFailed');
      }
      log(`授業一覧 ${summary(r.rows)}`, true);
      this.set({ status: 'loaded', rows: r.rows, checkedAt: Date.now(), message: null });
      // 開いたままにすると 60 秒で「ログアウトしました」が出るので、すぐログアウトする
      if (await s.run(Scripts.attendanceLogout).catch(() => false)) await sleep(800);
    } catch (e) {
      log(e.message, false);
      this.set({ status: 'failed', message: e instanceof WebError && e.kind === 'loginFailed'
        ? '出席のサイトにログインできませんでした。キャンパススクエアの ID・パスワードを確かめてください。' : e.message });
    } finally {
      s.destroy();
    }
  }

  /**
   * 出席を登録する：アプリ内ブラウザで出席のサイトを開き、ログインして、この授業を選ぶ（browser.js の afterAttendance）。
   * 番号は、開いた公式の画面で学生が押す
   */
  open(args) {
    const b = this.store.browsers.campus, url = this.url();
    if (!b || !url) return false;
    b.pendingAttendance = Array.isArray(args) && args.length === 5 ? { args: args.map(String), stage: 'list', at: Date.now() } : null;
    b.load(url);
    return true;
  }
}

module.exports = { Attendance, classNow, isDone, periodOf, upperCreds, range, summary };
