'use strict';
// Mac版 Tests/CampusHubTests と同じ確認を、Windows版のコードに対して行う（node --test、Electron なしで動く）。
process.env.TZ = 'Asia/Tokyo';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_CONFIG, DEFAULT_PREFS, mergeDefaults, SafeURL, Urls } = require('../src/main/config');
const P = require('../src/main/parsers');
const L = require('../src/renderer/logic');
const { wrap } = require('../src/main/wrap');

const C = DEFAULT_CONFIG;

test('https だけを通す', () => {
  assert.ok(SafeURL.https('https://moodle2026.shonan-it.ac.jp'));
  assert.equal(SafeURL.https('http://moodle2026.shonan-it.ac.jp'), null);
  assert.equal(SafeURL.https('javascript:alert(1)'), null);
  assert.equal(SafeURL.https('https://user:pass@host.example'), null);
});

test('大学のドメインはサブドメインだけ一致', () => {
  const d = 'shonan-it.ac.jp';
  assert.ok(SafeURL.isTrusted('https://moodle2026.shonan-it.ac.jp/my/', d));
  assert.ok(SafeURL.isTrusted('https://shonan-it.ac.jp/', d));
  assert.ok(!SafeURL.isTrusted('https://evilshonan-it.ac.jp/', d));
  assert.ok(!SafeURL.isTrusted('https://shonan-it.ac.jp.evil.example/', d));
  assert.ok(!SafeURL.isTrusted('http://moodle2026.shonan-it.ac.jp/', d));
});

test('アプリ内ブラウザで開くもの：大学と Google のスライドなど（フォームは既定のブラウザ）', () => {
  const d = 'shonan-it.ac.jp';
  const slide = 'https://docs.google.com/presentation/d/1YCb3eVRDP5vpmqgtqLLldhQRP3m4VBpqAtjgAWiq8Pk/edit?usp=sharing';
  assert.ok(SafeURL.opensInApp('https://moodle2026.shonan-it.ac.jp/mod/url/view.php?id=1', d));
  assert.ok(SafeURL.opensInApp(slide, d));
  assert.ok(SafeURL.opensInApp('https://drive.google.com/file/d/x/view', d));
  assert.ok(SafeURL.opensInApp('https://accounts.google.com/ServiceLogin?continue=x', d));
  assert.ok(SafeURL.opensInApp('https://lh3.googleusercontent.com/a.png', d));
  assert.ok(!SafeURL.opensInApp('https://docs.google.com/forms/d/e/x/viewform', d));
  assert.ok(!SafeURL.opensInApp('https://forms.gle/abc', d));
  assert.ok(!SafeURL.opensInApp('http://docs.google.com/presentation/d/x', d));
  assert.ok(!SafeURL.opensInApp('https://docs.google.com.evil.example/', d));
  assert.ok(!SafeURL.opensInApp('https://www.youtube.com/watch?v=x', d));
  assert.ok(!SafeURL.opensInApp('mailto:a@b', d));
  // Google のログインから大学のアカウントのログイン（SSO）へ進むときだけ、ほかのサイトもアプリ内
  assert.ok(SafeURL.opensInApp('https://idp.example.org/saml', d, 'https://accounts.google.com/v3/signin'));
  assert.ok(!SafeURL.opensInApp('https://idp.example.org/saml', d, slide));
});

test('Campus Square のURLからセッションの値を除く', () => {
  assert.equal(SafeURL.stableCampusURL('https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowExecutionKey=_c1_k2&_flowId=RSW0001000-flow&x=1#top'),
    'https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=RSW0001000-flow');
  assert.equal(SafeURL.stableCampusURL('https://portal.shonan-it.ac.jp/campusweb/portal.do?page=main&_flowExecutionKey=abc'),
    'https://portal.shonan-it.ac.jp/campusweb/portal.do?page=main');
});

test('初期設定のログインホスト', () => {
  assert.equal(Urls.loginHost(C, 'moodle'), 'moodle2026.shonan-it.ac.jp');
  assert.equal(Urls.loginHost(C, 'campus'), 'portal.shonan-it.ac.jp');
  assert.equal(Urls.moodleLogin(C), 'https://moodle2026.shonan-it.ac.jp/login/index.php');
});

test('古い設定も読める', () => {
  const p = mergeDefaults(DEFAULT_PREFS, { showTodayClasses: false, autoLogin: false, unknown: 1 });
  assert.equal(p.showTodayClasses, false);
  assert.equal(p.autoLogin, false);
  assert.equal(p.showTimetableInCalendar, true);
  assert.ok(!('unknown' in p));
  const c = mergeDefaults(C, { moodleBaseURL: 'https://m.example', campusLogin: { error: '#e' } });
  assert.equal(c.moodleBaseURL, 'https://m.example');
  assert.equal(c.campusLogin.error, '#e');
  assert.equal(c.campusLogin.username, '#userNameInput');
});

test('Moodle の応答を読む', () => {
  const json = `{"courses":{"data":{"courses":[{"id":5,"fullname":"情報&amp;数理","shortname":"IM","coursecategory":"工学部","progress":40,"viewurl":"https://moodle2026.shonan-it.ac.jp/course/view.php?id=5"}],"nextoffset":1}},
   "events":{"data":{"events":[{"id":9,"name":"レポート1 の提出期限","timesort":1796050740,"url":"https://evil.example/x","course":{"fullname":"情報&amp;数理"}}]}},
   "notices":{"error":"accessexception"}}`;
  const s = P.parseMoodle(json, C, () => {}, 0);
  assert.equal(s.courses[0].fullName, '情報&数理');
  assert.equal(s.courses[0].progress, 40);
  assert.equal(s.deadlines[0].due, 1796050740 * 1000);
  assert.equal(s.deadlines[0].url, null); // 大学外のURLはリンクにしない
  assert.equal(s.notices.length, 0);
  assert.equal(s.warnings.length, 1);
});

test('未ログインはエラー', () => {
  assert.throws(() => P.parseMoodle('{"fatal":"nosesskey"}', C), P.ParseError);
});

test('未完了一覧が取れないときは今後の予定で補う', () => {
  const json = `{"events":{"error":"servicenotavailable"},
   "upcoming":{"data":{"events":[
     {"id":3,"name":"課題2 期限","timestart":1796050740,"timesort":1796050740,"eventtype":"due","modulename":"assign","course":{"fullname":"情報数理"}},
     {"id":4,"name":"オフィスアワー","timestart":1796000000,"timeduration":3600,"eventtype":"course"}]}}}`;
  const s = P.parseMoodle(json, C, () => {}, 0);
  assert.equal(s.deadlines.length, 1);
  assert.equal(s.deadlines[0].needsAction, false);
  assert.equal(s.upcoming.length, 2);
  const e4 = s.upcoming.find(x => x.id === 'c-4');
  assert.equal(e4.kind, 'moodleEvent');
  assert.ok(e4.end != null);
});

test('月のカレンダーを平らにして重複を除く', () => {
  const json = `{"month":{"data":{"weeks":[{"days":[{"events":[{"id":1,"name":"A","timestart":1796000000,"eventtype":"due"}]},{"events":[]}]},
    {"days":[{"events":[{"id":1,"name":"A","timestart":1796000000,"eventtype":"due"},{"id":2,"name":"B","timestart":1796100000}]}]}]}}}`;
  const items = P.parseMonth(json, C);
  assert.deepEqual(items.map(i => i.id), ['c-1', 'c-2']);
  assert.equal(items[0].kind, 'deadline');
});

test('受付終了のアンケートは除き、遅れて出せる課題は残す', () => {
  const past = Math.floor(Date.now() / 1000) - 86400;
  const json = JSON.stringify({ events: { data: { events: [
    { id: 1, name: '出席アンケート（アンケート終了）', timesort: past, eventtype: 'close', modulename: 'questionnaire', action: { actionable: true } },
    { id: 2, name: 'レポート1 期限', timesort: past, eventtype: 'due', modulename: 'assign', action: { actionable: true } },
    { id: 3, name: 'アンケート開始', timesort: past + 200000, eventtype: 'open', modulename: 'questionnaire' },
  ] } } });
  assert.deepEqual(P.parseMoodle(json, C).deadlines.map(d => d.id), ['m-2']);
});

test('HTMLの文字参照を戻す', () => {
  assert.equal(P.plainText('<b>A&amp;B</b>&nbsp;'), 'A&B');
  assert.equal(P.plainText('It&#39;s &#x30A2;&amp;B'), "It's ア&B");
});

// 日付の読み取り
const ref = new Date(2026, 10, 23, 10).getTime();
test('1月の日付は翌年', () => assert.equal(new Date(P.DateExtractor.findDeadline('1月10日までに提出', ref)).getFullYear(), 2027));
test('期限の言葉がなければ期限にしない', () => assert.equal(P.DateExtractor.findDeadline('12月5日に説明会を開催します', ref), null));

test('活動の日付欄から締切を読む', () => {
  const now = new Date(2026, 10, 25).getTime();
  assert.equal(P.activityDue('開始: 2026年 11月 25日(水曜日) 0:00 期限: 2026年 12月 2日(水曜日) 23:59', now), new Date(2026, 11, 2, 23, 59).getTime());
  assert.equal(P.activityDue('開始: 2026年 11月 25日(水曜日) 0:00', now), null);
  assert.equal(P.activityDue('', now), null);
});

test('コースのページで見つけたフォームを、締切あり・なしに分ける', () => {
  const now = new Date(2026, 10, 25, 12).getTime();
  const courses = [{ id: 5, fullName: '情報数理', url: 'https://moodle2026.shonan-it.ac.jp/course/view.php?id=5' },
    { id: 6, fullName: '英語', url: 'https://moodle2026.shonan-it.ac.jp/course/view.php?id=6' }];
  const f = (cm, o) => ({ course: 5, cm, mod: 'url', name: `フォーム${cm}`, form: 'https://docs.google.com/forms/d/e/x' + cm + '/viewform',
    url: `https://moodle2026.shonan-it.ac.jp/mod/url/view.php?id=${cm}`, section: '', current: false, position: 1, dates: '', text: '', done: false, ...o });
  const json = JSON.stringify({ stats: { courses: 2 }, forms: [
    f(1, { name: '第8回 課題（12/1まで）' }),                          // 名前の締切
    f(2, { dates: '期限: 2026年 11月 20日(金曜日) 23:59' }),            // 締切を過ぎた → 14 日は「提出は未確認」として残す
    f(3, { section: '第8回 11月25日' }),                                 // セクションの日付が今週 → 今の回
    f(4, { section: '第6回 11月1日' }),                                  // 前の回
    f(10, { section: '第2回 10月7日' }),                                 // 1か月以上前の回 → 出さない
    f(11, { name: '出席確認（15:30まで）', section: '11/20：第7回' }),    // 時刻だけ → 授業の日のその時刻（過ぎた → 残す）
    f(12, { name: '出席確認（15:30まで）', section: '11/26：第8回' }),    // 時刻だけ → 明日の15:30
    f(13, { name: '提出課題（締切：次回授業前日夜23:59まで）', section: '第９回 11月25日', text: '第９回 11月25日 の資料' }), // → 12/1 23:59
    f(14, { name: '#7 課題', section: 'DS入門1 #7 データを読む (1)（6月2日）' }), // 前学期（来年の6月ではない）→ 出さない
    f(15, { name: '提出課題（締切は授業で指示）', text: '11月25日 の授業資料' }), // 説明文の関係ない日付は締切にしない
    f(16, { name: '出席登録', section: '第８回 11月18日' }),             // 先週の回 → 今の回ではない
    f(5, { course: 6, position: 2 }), f(6, { course: 6, position: 5 }), // 日付のないコース → 一番下のセクションが今の回
    f(7, { course: 6, position: 5, done: true }),                        // 完了マーク済み
    f(8, {}),                                                            // 締切に既にある活動
    f(9, { form: 'https://evil.example/forms' }),                       // フォームではない（スクリプト側で除くが念のため）
  ] });
  const r = P.parseCourseForms(json, C, courses, ['8'], now, 30);
  assert.deepEqual(r.deadlines.map(d => d.id).sort(), ['f-1', 'f-11', 'f-12', 'f-13', 'f-2']);
  assert.equal(r.deadlines[0].due, new Date(2026, 10, 20, 15, 30).getTime());
  assert.equal(r.deadlines[1].due, new Date(2026, 10, 20, 23, 59).getTime());
  assert.equal(r.deadlines[2].due, new Date(2026, 10, 26, 15, 30).getTime());
  assert.equal(r.deadlines[3].due, new Date(2026, 11, 1, 23, 59).getTime());
  assert.equal(r.deadlines[4].due, new Date(2026, 11, 1, 23, 59).getTime());
  assert.equal(r.skipped, 2);
  const byID = Object.fromEntries(r.forms.map(x => [x.id, x]));
  assert.equal(byID['f-3'].recent, true);
  assert.equal(byID['f-4'].recent, false);
  assert.equal(byID['f-5'].recent, false);
  assert.equal(byID['f-6'].recent, true);
  assert.equal(byID['f-7'].status, 'submitted');
  assert.equal(byID['f-15'].due, null);
  assert.equal(byID['f-16'].recent, false);
  assert.ok(!byID['f-8']);
  assert.equal(byID['f-9'].formURL, 'https://evil.example/forms'); // https なら外部リンクとして持つ（開くのはフォームの URL）
  assert.equal(P.parseCourseForms('壊れた', C, courses, [], now).forms.length, 0);
});

test('月のカレンダーにだけある締切を候補にする', () => {
  const t = Math.floor(Date.now() / 1000) + 86400;
  const json = JSON.stringify({ events: { data: { events: [{ id: 1, name: 'A', timesort: t, eventtype: 'due', modulename: 'assign' }] } },
    calendar: [{ data: { weeks: [{ days: [{ events: [
      { id: 1, name: 'A', timesort: t, eventtype: 'due', modulename: 'assign' },
      { id: 2, name: 'B 期限', timesort: t, eventtype: 'due', modulename: 'assign', url: 'https://moodle2026.shonan-it.ac.jp/mod/assign/view.php?id=9' },
      { id: 3, name: 'C 開始', timesort: t, eventtype: 'open', modulename: 'assign' },
      { id: 4, name: '古い', timesort: t - 5 * 86400, eventtype: 'due', modulename: 'assign' }]}] }] } }] });
  const s = P.parseMoodle(json, C);
  assert.deepEqual(s.calendarDue.map(d => d.id), ['m-2']);
});

test('メールの設定（0.10.0 で戻した）：保存済みの値を読み、無い項目は初期値', () => {
  const m = mergeDefaults(DEFAULT_CONFIG, { universityName: 'X', mail: { googleClientID: 'x' } });
  assert.equal(m.universityName, 'X');
  assert.equal(m.mail.googleClientID, 'x');
  assert.equal(m.mail.searchQuery, DEFAULT_CONFIG.mail.searchQuery);
  assert.equal(mergeDefaults(DEFAULT_CONFIG, {}).mail.address, '');
});

// 起動の演出（Mac 版・鈴 AI と同じ時刻）
test('起動の演出：時刻の順番と長さ', () => {
  const { IntroTimeline: I, introUnit } = require('../src/renderer/intro');
  const t = I.standard;
  assert.ok(t.stars < t.beam && t.beam < t.rings && t.rings < t.logo && t.logo < t.words && t.words < t.tagline && t.tagline < t.reveal);
  assert.ok(I.total(t) <= 5.5 && I.total(I.reduced) <= 1.8);
  // 消え方は lisorizon-MLX と同じ：1.1 秒かけて、ロゴが大きくなりながらぼやける。飛ばしたら 0.5 秒
  assert.deepEqual([t.revealLength, t.skipLength, t.swell, t.haze], [1.1, 0.5, 0.06, 8]);
  assert.equal(I.fade(t, t.reveal, null), 0);
  assert.ok(Math.abs(I.fade(t, t.reveal + t.revealLength / 2, null) - 0.5) < 1e-9);
  assert.equal(I.fade(t, I.total(t) + 0.01, null), 1);
  assert.ok(I.fade(t, 1, 1) === 0 && I.fade(t, 1.51, 1) === 1);
  assert.ok(I.reduced.swell === 0 && I.reduced.haze === 0);
  assert.deepEqual([0, 1, 2].map(i => Math.round(introUnit(i, 11) * 1e6)), [566139, 960594, 950318]);
  assert.equal(mergeDefaults(DEFAULT_PREFS, {}).showIntro, true);
});

test('ホームの背景：きらめきは 0〜1', () => {
  const { introUnit } = require('../src/renderer/intro');
  globalThis.introUnit = introUnit;
  const { skyGlint } = require('../src/renderer/sky');
  for (let i = 0; i < 22; i++) for (let t = 0; t < 20; t += 0.25) { const g = skyGlint(i, t); assert.ok(g >= 0 && g <= 1); }
  assert.equal(skyGlint(0, 1, true), skyGlint(0, 5, true));
});

// 画面側の計算
test('時間割：空きコマを除く', () => {
  const tt = { days: ['月', '火'], periods: [{ label: '1限', byDay: { 月: '講義A\n1号館', 火: '' } }, { label: '2限', byDay: { 月: '-', 火: '演習B' } }] };
  assert.deepEqual(L.Timetable.classes(tt, '月').map(c => c.period), ['1限']);
  assert.deepEqual(L.Timetable.classes(tt, '火').map(c => c.text), ['演習B']);
  assert.equal(L.Timetable.classes(tt, '水').length, 0);
  assert.equal(L.Timetable.dayChar(new Date(2026, 10, 23, 12).getTime()), '月');
});

test('時間割：科目コードの行を分ける', () => {
  const r = L.Timetable.split('B30A02K1\n共通基盤ワークショップ1B\n担当 A\n2.0単位');
  assert.equal(r.code, 'B30A02K1');
  assert.equal(r.title, '共通基盤ワークショップ1B');
  assert.deepEqual(r.rest, ['担当 A', '2.0単位']);
  assert.equal(L.Timetable.split('情報数理\n1号館101').code, null);
});

test('残り時間と急ぎ度', () => {
  const H = 3600e3;
  assert.equal(L.urgency(-H, 0), 'overdue');
  assert.equal(L.urgency(5 * H, 0), 'urgent');
  assert.equal(L.urgency(48 * H, 0), 'soon');
  assert.equal(L.urgency(100 * H, 0), 'normal');
  assert.equal(L.remainingText(30 * 60e3, 0), 'あと30分');
  assert.equal(L.remainingText(-1, 0), '期限切れ');
  assert.ok(L.Importance.is('【休講】情報数理'));
  assert.ok(!L.Importance.is('図書館のお知らせ'));
});

test('やることの並び：期限切れが先、次に期限順', () => {
  const now = Date.now();
  const S = {
    config: C, doneIDs: ['m-done'], prefs: DEFAULT_PREFS, monthItems: {}, campus: { state: 'loading' },
    moodle: { state: 'loaded', value: { deadlines: [
      { id: 'm-over', title: 'E', due: now - 86400e3, needsAction: true, status: 'unknown', url: null },
      { id: 'm-late', title: 'B', due: now + 5 * 86400e3, needsAction: true, status: 'unknown', url: null },
      { id: 'm-soon', title: 'A', due: now + 86400e3, needsAction: true, status: 'unknown', url: null },
      { id: 'm-sub', title: 'C', due: now + 86400e3, needsAction: true, status: 'submitted', url: null },
      { id: 'm-done', title: 'D', due: now + 86400e3, needsAction: true, status: 'unknown', url: null },
    ] } },
  };
  assert.deepEqual(L.todos(S).map(t => t.id), ['m-over', 'm-soon', 'm-late']);
  assert.equal(L.todos(S, true).length, 4);
});

test('やること：締切の書かれていないフォームは今の回のものだけ', () => {
  const S = {
    config: C, doneIDs: [], prefs: DEFAULT_PREFS, monthItems: {}, campus: { state: 'loading' },
    moodle: { state: 'loaded', value: { deadlines: [], courses: [], forms: [
      { id: 'f-1', title: '今の回', recent: true, status: 'form', formURL: 'https://docs.google.com/forms/x', due: null },
      { id: 'f-2', title: '前の回', recent: false, status: 'form', due: null },
      { id: 'f-3', title: '回答済み', recent: true, status: 'submitted', due: null },
    ] } },
  };
  assert.deepEqual(L.todos(S).map(t => [t.id, t.url]), [['f-1', 'https://docs.google.com/forms/x']]);
  assert.deepEqual(L.todos(S, false, Date.now(), { thisWeek: true }).map(t => t.id), ['f-1']);
});

test('ページ内スクリプトに引数を渡す形', async () => {
  const code = wrap('return a + b.length;', { a: 1, b: 'x"y', 'bad-name': 2 });
  assert.equal(await eval(code), 4);
});

test('通知のリンク先が課題などのページかを見分ける', () => {
  assert.ok(P.isActivityURL('https://moodle2026.shonan-it.ac.jp/mod/assign/view.php?id=123'));
  assert.ok(P.isActivityURL('https://moodle2026.shonan-it.ac.jp/mod/quiz/view.php?id=9'));
  assert.equal(P.isActivityURL('https://moodle2026.shonan-it.ac.jp/course/view.php?id=5'), false);
  assert.equal(P.isActivityURL('https://moodle2026.shonan-it.ac.jp/calendar/view.php?view=upcoming'), false);
  assert.equal(P.isActivityURL('https://moodle2026.shonan-it.ac.jp/mod/assign/view.php'), false);
  assert.equal(P.isActivityURL(null), false);
});

test('通知は提出状況が分かるまで未確認（unknown）', () => {
  const json = JSON.stringify({
    courses: { data: { courses: [] } }, events: { data: { events: [] } }, upcoming: { data: { events: [] } },
    notices: { data: { unreadcount: 1, notifications: [{ id: 1, subject: '提出期限: 第7回課題', timecreated: 1, read: false,
      contexturl: 'https://moodle2026.shonan-it.ac.jp/mod/assign/view.php?id=123' }] } },
  });
  const s = P.parseMoodle(json, C);
  assert.equal(s.notices[0].status, 'unknown');
  assert.equal(L.SubmissionStatus.isDone(s.notices[0].status), false);
  assert.ok(L.SubmissionStatus.isDone('submitted'));
});

test('時間割のコマから Moodle のコースを見つける', () => {
  const T = L.Timetable;
  const now = new Date('2026-11-24T10:00:00+09:00').getTime(); // 後学期
  const cs = [
    [1404, '【情】後学期_プログラミング実習[火1]（全体）', '後学期_プログラミング実習-B31L07K101'],
    [1476, '【情】後学期_プログラミング実習[火1]（クラスA）', '【情】後学期_プログラミング実習[火1]（クラスA）'],
    [173, '【工】前学期_（教）教育原理[火5]', '前学期_（教）教育原理-70W021A101'],
    [1033, '【工】後学期_（教）教職入門[火5]', '後学期_（教）教職入門-70W012K101'],
    [910, '【工】後学期_文章作成法[木4]-自己表現の技法-', '後学期_文章作成法-70D052L101'],
    [1357, '【情】後学期_英語総合発展木３－３[木3]', '後学期_英語総合発展-B30G02C101'],
    [877, '【工＆情】後学期_共通基盤ワークショップ１Ｂ　～社会問題を解決に導く工学とは～[月1]', '後学期_共通基盤ワークショップ１Ｂ-70A022K101'],
    [553, '【情】前学期_コンピュータシステム入門（メ）[火2]', '前学期_コンピュータシステム入門（メ）-B31L01A101'],
  ].map(([id, fullName, shortName]) => ({ id, fullName, shortName, url: `https://m.example/course/view.php?id=${id}` }));
  const find = (text, day, per) => T.moodleCourse(cs, text, day, per, now)?.id ?? null;
  // 科目コードが合うもの（全体のコース）を選ぶ
  assert.equal(find('B31L07K1\nプログラミング実習【担当A・担当B】\n担当 A\n2.0単位', '火', '1限'), 1404);
  // コードが違っても科目名で見つける（【担当】・[曜限]・学期・全角を無視）
  assert.equal(find('Z30W01K1\n（教）教職入門【担当C】\n担当 C\n2.0単位', '火', '5限'), 1033);
  assert.equal(find('B30D05L1\n文章作成法【担当D】\n担当 D\n2.0単位', '木', '4限'), 910);
  assert.equal(find('B30G02C1\n英語総合発展【担当E】 木３－３\n担当 E\n2.0単位', '木', '3限'), 1357);
  assert.equal(find('B30A02K1\n共通基盤ワークショップ１Ｂ ～社会問題を解決に導く工学とは～【担当F】', '月', '2限'), 877);
  // 対応するコースがなければ null
  assert.equal(find('X99Z99K1\n存在しない科目【担当G】', '水', '1限'), null);
  // 表記ゆれ（ひらがな／漢字、カタカナ／ひらがな）でも見つける。コードが違っても OK
  const more = [
    [2001, '【工・情】後学期_心理を読む[水2]', '後学期_心理を読む-70X001K101'],
    [2002, '【情】後学期_ＩＴ演習基礎２（メ）[木4]', '後学期_ＩＴ演習基礎２（メ）-B31R02K101'],
    [2003, '【情】後学期_データ分析ゼミ[金2]', 'x'],
    [2004, '【情】後学期_情報学実習Ａ[金3]', 'x'],
  ].map(([id, fullName, shortName]) => ({ id, fullName, shortName, url: `https://m.example/course/view.php?id=${id}` }));
  const find2 = (text, day, per) => T.moodleCourse(more, text, day, per, now)?.id ?? null;
  assert.equal(find2('B30X01K1\n心理をよむ【担当H】', '水', '2限'), 2001);
  assert.equal(find2('B30Y01K1\nでーた分析ゼミ【担当I】', '金', '2限'), 2003);
  // 英数字が違う科目（基礎1 と 基礎2、実習A と 実習B）は結び付けない
  assert.equal(find2('B31R01K1\nＩＴ演習基礎１（メ）【担当J】', '火', '4限'), null);
  assert.equal(find2('B31M02K1\n情報学実習Ｂ【担当K】', '金', '3限'), null);
  // 見つからないときは Moodle のコース検索（担当は除く）
  assert.equal(T.searchURL('https://m.example/', 'B30X01K1\n心理をよむ【担当H】\n担当 H'),
    'https://m.example/course/search.php?search=' + encodeURIComponent('心理をよむ'));
  assert.equal(T.searchURL('', '心理をよむ'), null);
  assert.equal(T.moodleCourse(null, 'B31L07K1\nプログラミング実習', '火', '1限', now), null);
});

test('ホームの「やること」は今週の分だけ（受付前・あと8日以上先は出さない。早めに出ている課題は出す）', () => {
  const now = new Date('2026-11-24T13:49:00+09:00').getTime();
  const at = s => new Date(s).getTime();
  const dl = (id, course, due, status) => ({ id, title: id, course, due: at(due), url: null, needsAction: true, module: 'assign', status, formURL: null });
  const S = {
    doneIDs: [], config: C,
    moodle: { value: { deadlines: [
      dl('今週', '【情】後学期_確率統計リテラシ２（メ）[火3]', '2026-11-30T23:59:00+09:00', 'unknown'),
      dl('あと7日', '【情】後学期_確率統計リテラシ２（メ）[火3]', '2026-12-01T17:00:00+09:00', 'notSubmitted'),
      dl('受付前', '【情】後学期_微分積分学（メ）[金1]', '2026-11-27T23:59:00+09:00', 'notOpenYet'),
      dl('来週の分', '【情】後学期_微分積分学（メ）[金1]', '2026-12-04T23:59:00+09:00', 'unknown'),
      dl('もう出せる', '【情】後学期_ＩＴ演習基礎１（メ）[火4]', '2026-12-08T23:59:00+09:00', 'notSubmitted'),
      dl('休講で早め', '【情】後学期_データサイエンス入門２（メ）[水3]', '2026-12-09T23:59:00+09:00', 'unknown'),
      dl('休講が締切の後', '【情】後学期_英語総合発展木３－３[木3]', '2026-12-10T23:59:00+09:00', 'unknown'),
    ] } },
    campus: { value: {
      cancellations: { rows: [['12/2(水)', '3限', 'データサイエンス入門２（メ）【担当】', '休講'], ['12/9(水)', '5限', '微分積分学（メ）', '補講']] },
      portlets: [{ title: 'お知らせ', lines: ['英語総合発展 12月17日 休講'] }],
    } },
  };
  const ids = L.todos(S, false, now, { thisWeek: true }).map(t => t.id);
  assert.deepEqual(ids.sort(), ['あと7日', 'もう出せる', '今週', '休講で早め'].sort());
  const early = L.todos(S, false, now, { thisWeek: true }).find(t => t.id === '休講で早め');
  assert.match(early.reason, /12月2日が休講/);
  // 絞り込まないとき（Moodle 画面など）はすべて出る
  assert.equal(L.todos(S, false, now).length, 7);
  // 日付の読み取り（年なしは近い年）
  assert.equal(L.guessDate('12/2(水) 3限', now), new Date(2026, 11, 2).getTime());
  assert.equal(L.guessDate('1月8日 休講', now), new Date(2027, 0, 8).getTime());
  assert.equal(L.guessDate('休講のお知らせ', now), null);
});

test('休講補講参照（一覧形式）の行から、時間割コードでも科目を照合する', () => {
  const now = new Date('2026-11-24T13:49:00+09:00').getTime();
  const at = s => new Date(s).getTime();
  assert.equal(L.courseCode('後学期_微分積分学（メ）-B31N04K101'), 'B31N04K1');
  assert.equal(L.courseCode('【情】通年活動_ＢＹＯＤ対応'), null);
  const S = {
    doneIDs: [], config: C,
    moodle: { value: {
      courses: [{ id: 1, fullName: '【情】後学期_微分積分学（メ）[金1]', shortName: '後学期_微分積分学（メ）-B31N04K101', url: 'u' }],
      deadlines: [{ id: 'd', title: '演習', course: '【情】後学期_微分積分学（メ）[金1]', due: at('2026-12-11T23:59:00+09:00'), url: null, needsAction: true, module: 'quiz', status: 'unknown', formURL: null }],
    } },
    campus: { value: {
      // 実際の一覧形式と同じ並び（日付・時限・時間割コード・科目・区分・教室）。科目名は大学側で略されていてもコードで合う
      cancellations: { title: '休講・補講・教室変更（今日から5週間）', header: ['日付', '時限', '時間割コード', '科目', '区分', '教室'],
        rows: [['12月4日(金)', '1限', 'B31N04K1', '微積（略称）【担当】', '休講', 'H402講義室'], ['12月19日(土)', '1限', 'B30E01K1', '社会連携講座【担当】', '補講', '4312講義室']] },
      portlets: [],
    } },
  };
  const list = L.cancellations(S, now);
  assert.equal(list.length, 1); // 補講は休講ではない
  const items = L.todos(S, false, now, { thisWeek: true });
  assert.equal(items.length, 1);
  assert.match(items[0].reason, /12月4日が休講/);
});

test('休講・補講・教室変更は「その日だけ」と分かる書き方にする', () => {
  const CL = L.ChangeList;
  const t = { title: '休講・補講・教室変更', header: ['日付', '時限', '時間割コード', '科目', '区分', 'この日の教室'], rows: [] };
  assert.ok(CL.is(t));
  assert.equal(CL.is({ header: ['A', 'B'] }), false);
  assert.equal(CL.line(['12月19日(土)', '1限', 'B30E01K1', '社会連携講座（１）～いろいろな関数～【担当】', '補講', '4312講義室']),
    '12月19日(土) 1限 社会連携講座（１）～いろいろな関数～ → 補講（この日だけ・4312講義室）');
  assert.equal(CL.line(['12月4日(金)', '1限', 'B31N04K1', '微分積分学（メ）【担当】', '休講', 'H402講義室']), '12月4日(金) 1限 微分積分学（メ） → 休講');
  assert.match(CL.detail('教室変更', '4312講義室'), /この日だけ 4312講義室 で授業（ほかの週はいつもの教室）/);
  assert.equal(CL.detail('休講', 'H402講義室'), 'この日の授業はありません');
  assert.match(CL.note, /1回だけ/);
});

test('更新のあとは、今月に加えて読み込んでいた月も読み直す（カレンダーで開いている来月の予定が消えない）', () => {
  const { monthsToReload } = require('../src/main/store');
  const now = new Date(2026, 11, 7);
  assert.deepEqual(monthsToReload([], now), [[2026, 12]]);
  assert.deepEqual(monthsToReload(['2027-01', '2026-12', '2026-11', 'x'], now), [[2026, 12], [2026, 11], [2027, 1]]);
});
