'use strict';
// 大学ごとの初期設定値（湘南工科大学）。Mac版 Sources/CampusHub/Config/DefaultConfig.swift と同じ値。
// - URL はすべて「設定」画面から上書きできます（settings.json に保存）。
// - Campus Square のページは、学生のメニューと実際に開いたページで確かめた値です（2026-12-14）。
// - ここには公開情報だけを書きます。ID・パスワードは書かないでください（設定画面から入力 → 暗号化して保存）。

const DEFAULT_QUERY = 'newer_than:30d -category:promotions -category:social';

const DEFAULT_CONFIG = Object.freeze({
  universityName: '湘南工科大学',
  // 自動ログイン・アプリ内ブラウザで「大学のサイト」とみなすドメイン
  trustedDomain: 'shonan-it.ac.jp',
  moodleBaseURL: 'https://moodle2026.shonan-it.ac.jp',
  // 公開ログインページで確認したフォーム（2026-11-23 時点）
  moodleLogin: { username: '#username', password: '#password', submit: '#loginbtn', error: '#loginerrormessage' },
  campusSquare: {
    login: 'https://portal.shonan-it.ac.jp/campusweb/',
    portal: 'https://portal.shonan-it.ac.jp/campusweb/portal.do?page=main',
    timetable: 'https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=RSW0001000-flow', // 履修登録・登録状況照会
    cancellations: 'https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=KHW0001100-flow', // 休講補講参照（2026-11-24 確認）
    grades: 'https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=SIW0001200-flow', // 履修成績照会（ポータルのメニューで確認）
    syllabus: 'https://syllabus.shonan-it.ac.jp/', // 大学のシラバス検索（ログイン不要）
    attendance: 'https://syusseki.shonan-it.ac.jp/campusaa/', // ログインページ上のリンクより
  },
  campusLogin: { username: '#userNameInput', password: '#passwordInput', submit: '#login-form button[type=submit]', error: null },
  // 大学メール：MX が Google を指している（2026-11-23 DNSで確認）。0.10.0 で、AI（lisorizon-winX）を使う人向けに戻した
  mail: { webURL: 'https://mail.google.com/', address: '', googleClientID: '', searchQuery: DEFAULT_QUERY },
});

/** 0.13.1 までの初期値（推定）。「成績」は「単位修得状況照会」のページ、「シラバス」は学生だと「実行権限エラー」だった */
const OLD_URLS = Object.freeze({
  grades: 'https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=SIW0001300-flow',
  syllabus: 'https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=SYW0001000-flow',
});
/** 以前の初期値のままなら、確かめたページに直す（自分で決めたページは変えない） */
function fixOldURLs(cs) {
  const out = { ...cs };
  for (const [k, old] of Object.entries(OLD_URLS)) if (out[k] === old) out[k] = DEFAULT_CONFIG.campusSquare[k];
  return out;
}

const DEFAULT_PREFS = Object.freeze({
  showTodayClasses: true,
  showDeadlines: true,
  showNotices: true,
  showMail: true, // ホームに大学メール（AI を使えるときだけ）
  showToday: true, // ホームに今日のタスク（AI を使えるときだけ）
  showAttendance: true, // ホームに出席登録（今日の授業の申告済み・未申告。授業の時間は自動で確かめる）
  deadlineWindowDays: 30,
  notificationsEnabled: false,
  notifyHoursBefore: 24,
  useSampleData: false,
  autoLogin: true, // 保存したID・パスワードで公式ログインページに自動入力し、ログインボタンを押す
  sameCredentials: true, // Campus Square も Moodle と同じID・パスワードを使う
  themeOfficialPages: true, // アプリ内ブラウザで大学のページに鈴テーマの配色を少しだけ重ねる
  showTimetableInCalendar: true,
  showIntro: true, // 起動したときに lisorizon の演出を出す
  // 使い方の案内（renderer/tour.js）。見た版（はじめての人は ''。終えるか飛ばすと今の版になる）と、新しい版の機能を紹介するか
  tourSeenVersion: '',
  showWhatsNew: true,
  apiEnabled: false, // 外のアプリ向けの API（既定はオフ。鍵が必須）
  apiLAN: false, // API を同じ Wi-Fi の中（家の中の住所）からも使えるようにする。オフならこの PC だけ
  apiPort: 47321,
  // AI に聞く（lisorizon-winX）。既定はオン（使うときに lisorizon-winX を入れてもらう。入れるまでは何も取ってこない）
  aiEnabled: true,
  aiMode: 'answer', // answer（答えだけ）・explain（解き方）
  aiThink: true, // 答える前に考える（正しくなりやすいが、時間がかかる）
  aiPinned: true, // AI の窓を、ほかの窓の上に出す
  // 時限の時刻。時間割の見出しに時刻が無いときに API で使う（Mac 版 AppPreferences.defaultPeriodTimes と同じ）
  periodTimes: { 1: '09:00-10:30', 2: '10:40-12:10', 3: '13:00-14:30', 4: '14:40-16:10', 5: '16:20-17:50', 6: '18:00-19:30', 7: '' },
});

/** 保存済みの値に、増えた項目の初期値を足す（古い設定も読めるように） */
function mergeDefaults(defaults, saved) {
  if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) return structuredClone(defaults);
  const out = {};
  for (const [k, v] of Object.entries(defaults)) {
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) out[k] = mergeDefaults(v, saved[k]);
    else out[k] = k in saved && (v === null || typeof saved[k] === typeof v || saved[k] === null) ? saved[k] : v;
  }
  return out;
}

// MARK: - URL の検証

/** アプリ内ブラウザで開く Google のサイト（スライド・ドキュメント・ドライブとそのログイン） */
const GOOGLE_HOSTS = [
  'docs.google.com', 'drive.google.com', 'slides.google.com', 'sheets.google.com',
  'accounts.google.com', 'accounts.google.co.jp', 'accounts.youtube.com',
];

const SafeURL = {
  /** https で、ホストがあり、ユーザー名・パスワードを含まないURLだけを通す */
  https(s) {
    try {
      const u = new URL(String(s ?? '').trim());
      if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null;
      return u.href;
    } catch {
      return null;
    }
  },
  host(s) {
    try { return new URL(s).hostname.toLowerCase(); } catch { return null; }
  },
  isPlaceholder(url) {
    const h = url && SafeURL.host(url);
    if (!h) return true;
    return h === 'example' || h.endsWith('.example') || h.endsWith('.invalid')
      || h.endsWith('example.com') || h.endsWith('example.org') || h.endsWith('example.net');
  },
  appending(path, base) {
    const b = SafeURL.https(base);
    if (!b) return null;
    return SafeURL.https(b.replace(/\/+$/, '') + path);
  },
  /** 大学のドメイン（またはそのサブドメイン）かどうか */
  isTrusted(url, domain) {
    let u;
    try { u = new URL(url); } catch { return false; }
    if (u.protocol !== 'https:') return false;
    const d = String(domain || '').toLowerCase().replace(/^[. ]+|[. ]+$/g, '');
    if (!d) return false;
    const h = u.hostname.toLowerCase();
    return h === d || h.endsWith('.' + d);
  },
  /**
   * アプリ内ブラウザで開くか（そうでなければ既定のブラウザ）。大学のドメインに加えて、
   * Moodle に置かれた Google スライド・ドキュメント・ドライブとそのログイン（2026-12-14 利用者の指示）。
   * Google フォームは今まで通り既定のブラウザ。from（今のページ）が Google のログインなら、
   * 大学のアカウントのログイン（SSO）へ進めるよう、どの https でもアプリ内で開く。
   */
  opensInApp(url, domain, from) {
    if (SafeURL.isTrusted(url, domain)) return true;
    let u;
    try { u = new URL(url); } catch { return false; }
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (SafeURL.isGoogleForm(url)) return false;
    if (GOOGLE_HOSTS.includes(h) || h.endsWith('.googleusercontent.com')) return true;
    return SafeURL.host(from || '') === 'accounts.google.com';
  },
  /** Google フォーム（アプリ内では開かない） */
  isGoogleForm(url) {
    let u;
    try { u = new URL(url); } catch { return false; }
    const h = u.hostname.toLowerCase();
    return h === 'forms.gle' || (h === 'docs.google.com' && /^\/forms\//.test(u.pathname));
  },
  /** Campus Square のURLから、セッション固有の値（_flowExecutionKey など）を取り除く */
  stableCampusURL(url) {
    let u;
    try { u = new URL(url); } catch { return url; }
    const flow = u.searchParams.get('_flowId');
    if (flow) {
      u.search = '';
      u.searchParams.set('_flowId', flow);
    } else {
      for (const k of [...u.searchParams.keys()]) {
        if (k.startsWith('_flowExecutionKey') || k === '_eventId') u.searchParams.delete(k);
      }
    }
    u.hash = '';
    return u.href;
  },
};

const Urls = {
  moodleHome: c => SafeURL.https(c.moodleBaseURL),
  moodleLogin: c => SafeURL.appending('/login/index.php', c.moodleBaseURL),
  moodleDashboard: c => SafeURL.appending('/my/', c.moodleBaseURL),
  moodleCourses: c => SafeURL.appending('/my/courses.php', c.moodleBaseURL),
  moodleUpcoming: c => SafeURL.appending('/calendar/view.php?view=upcoming', c.moodleBaseURL),
  moodleNotifications: c => SafeURL.appending('/message/output/popup/notifications.php', c.moodleBaseURL),
  moodleCourse: (c, id) => SafeURL.appending(`/course/view.php?id=${id}`, c.moodleBaseURL),
  loginSpec: (c, s) => (s === 'moodle' ? c.moodleLogin : c.campusLogin),
  loginHost: (c, s) => {
    const u = s === 'moodle' ? Urls.moodleLogin(c) : SafeURL.https(c.campusSquare.login);
    return u ? SafeURL.host(u) : null;
  },
  startURL: (c, s) => (s === 'moodle' ? Urls.moodleCourses(c) : SafeURL.https(c.campusSquare.portal)),
};

const serviceLabel = s => (s === 'moodle' ? 'Moodle' : 'Campus Square');

module.exports = { OLD_URLS, fixOldURLs, DEFAULT_CONFIG, DEFAULT_PREFS, DEFAULT_QUERY, mergeDefaults, SafeURL, Urls, serviceLabel };
