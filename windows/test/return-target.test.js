'use strict';
// ログインが切れているときに押したリンクへ、ログインのあとで戻る（Mac 版 ReturnTargetTests と同じ例）
const test = require('node:test');
const assert = require('node:assert/strict');
const { ReturnTarget } = require('../src/main/return-target');
const { DEFAULT_CONFIG, Urls, fixOldURLs, OLD_URLS } = require('../src/main/config');

const P = 'https://portal.shonan-it.ac.jp/campusweb/';
const grades = P + 'campussquare.do?_flowId=SIW0001200-flow';
const M = 'https://moodle2026.shonan-it.ac.jp';

test('ログインが切れていたら、ログインのあとで押したページを開き直す', () => {
  const t = new ReturnTarget(grades, 0);
  // 未ログインで直接開くと「認証エラー」のあと、ポータルのログイン画面に移される
  assert.equal(t.step({ url: grades, title: '認証エラー', isLogin: false, now: 1e3 }), null);
  assert.equal(t.step({ url: P + 'portal.do', title: 'CAMPUSSQUARE', isLogin: true, now: 2e3 }), null);
  assert.equal(t.step({ url: P + 'portal.do?page=main', title: 'CAMPUSSQUARE', isLogin: false, now: 4e3 }), grades);
  assert.equal(t.step({ url: P + 'portal.do?page=main', title: 'CAMPUSSQUARE', isLogin: false, now: 5e3 }), null, '二度は開かない');
});

test('ログイン済みでそのまま開けたら、あとから勝手に戻さない', () => {
  const t = new ReturnTarget(grades, 0);
  assert.equal(t.step({ url: grades, title: '履修成績照会', isLogin: false, now: 1e3 }), null);
  assert.equal(t.step({ url: P + 'portal.do', title: 'CAMPUSSQUARE', isLogin: true, now: 2e3 }), null);
  assert.equal(t.step({ url: P + 'portal.do', title: 'CAMPUSSQUARE', isLogin: false, now: 3e3 }), null);
});

test('開けたあと URL が _flowExecutionKey だけになっても、着いたと分かる', () => {
  const opened = P + 'campussquare.do?_flowExecutionKey=_cA_kB';
  const t = new ReturnTarget(grades, 0);
  assert.ok(t.isAt(opened));
  assert.equal(t.step({ url: opened, title: 'CAMPUSSQUARE', isLogin: false, now: 1e3 }), null);
  assert.ok(t.done);
  assert.ok(!new ReturnTarget(grades, 0).isAt(P + 'campussquare.do?_flowId=RSW0001000-flow'));
});

test('ポータルのトップを押したときは開き直さない', () => {
  const t = new ReturnTarget(P + 'portal.do?page=main', 0);
  t.step({ url: P + 'portal.do', title: '', isLogin: true, now: 1e3 });
  assert.equal(t.step({ url: P + 'portal.do', title: '', isLogin: false, now: 2e3 }), null);
});

test('Moodle：目的のページに戻っていれば何もしない。ダッシュボードに出たら開き直す', () => {
  const course = M + '/course/view.php?id=5';
  const a = new ReturnTarget(course, 0);
  a.step({ url: M + '/login/index.php', title: '', isLogin: true, now: 1e3 });
  assert.equal(a.step({ url: course, title: '', isLogin: false, now: 2e3 }), null);
  const b = new ReturnTarget(course, 0);
  b.step({ url: M + '/login/index.php', title: '', isLogin: true, now: 1e3 });
  assert.equal(b.step({ url: M + '/my/', title: '', isLogin: false, now: 2e3 }), course);
});

test('ほかのサイトに移ったとき・時間がたったときは戻さない', () => {
  const t = new ReturnTarget(M + '/mod/url/view.php?id=1', 0);
  t.step({ url: M + '/login/index.php', title: '', isLogin: true, now: 1e3 });
  assert.equal(t.step({ url: 'https://docs.google.com/presentation/d/x', title: '', isLogin: false, now: 2e3 }), null);
  const late = new ReturnTarget(grades, 0);
  late.step({ url: P + 'portal.do', title: '', isLogin: true, now: 1e3 });
  assert.equal(late.step({ url: P + 'portal.do', title: '', isLogin: false, now: 400e3 }), null);
});

test('Moodle のブラウザはマイコースから始まる', () => {
  assert.equal(Urls.startURL(DEFAULT_CONFIG, 'moodle'), M + '/my/courses.php');
});

test('「成績」は履修成績照会、「シラバス」は大学のシラバス検索を開く。以前の初期値だけを直し、自分で決めたページは変えない', () => {
  assert.equal(DEFAULT_CONFIG.campusSquare.grades, grades);
  const d = DEFAULT_CONFIG.campusSquare;
  assert.equal(d.syllabus, 'https://syllabus.shonan-it.ac.jp/');
  assert.deepEqual(fixOldURLs({ ...d, ...OLD_URLS }), d);
  const own = { ...d, grades: 'https://portal.shonan-it.ac.jp/x', syllabus: 'https://portal.shonan-it.ac.jp/y' };
  assert.deepEqual(fixOldURLs(own), own);
});
