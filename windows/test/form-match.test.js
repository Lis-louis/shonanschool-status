'use strict';
// フォームの提出確認（Mac 版 FormMatchTests と同じ例）
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../src/main/form-match.js');
const Parsers = require('../src/main/parsers.js');
const Api = require('../src/main/api.js');
const at = (m, d, h = 0, min = 0) => new Date(2026, m - 1, d, h, min).getTime();
const item = (id, title, formID, opens = null, due = null) => ({ id, title, formID, opens, due });
const obj = m => Object.fromEntries(m);

test('期限切れのフォームを 14 日残す・授業日は 0 時', () => {
  const f = (cm, name, section) => ({ course: 5, cm: String(cm), mod: 'url', name, form: `https://docs.google.com/forms/d/e/x${cm}/viewform`, url: null, section, current: false, position: 1, dates: '', text: '', done: false });
  const r = Parsers.parseCourseForms(JSON.stringify({ forms: [f(1, '課題（締切：12月2日）', '第10回 11月26日'), f(2, '課題（締切：11月29日）', '第9回 11月25日')] }),
    { trustedDomain: 'shonan-it.ac.jp', moodleBaseURL: 'https://moodle2026.shonan-it.ac.jp' }, [], [], at(12, 15, 12), 30);
  assert.deepEqual(r.deadlines.map(d => [d.id, d.status, d.opens]), [['f-1', 'form', at(11, 26)]]);
  assert.equal(r.skipped, 1);
});

test('フォームの ID', () => {
  assert.equal(F.formID('https://docs.google.com/forms/d/e/ABC_-1/viewform?vc=0'), 'ABC_-1');
  assert.equal(F.formID('https://docs.google.com/forms/u/0/d/e/ABC/viewscore?x=1'), 'ABC');
  assert.equal(F.formID('https://forms.gle/abc'), null);
  assert.equal(F.formID('https://example.com/forms/d/e/ABC/viewform'), null);
  assert.equal(F.formIDInText('<a href="https://docs.google.com/forms/d/e/A/viewform">x</a> https://docs.google.com/forms/d/e/B/viewform'), null);
  assert.equal(F.receiptTitle('フォームにご記入いただきありがとうございます: 第11回課題'), '第11回課題');
});

test('短い URL は転送先の ID を使い、開けなければ null', async () => {
  const to = loc => async () => ({ headers: new Headers(loc ? { location: loc } : {}) });
  assert.equal(await F.resolve('https://forms.gle/x', to('https://docs.google.com/forms/d/e/ABC/viewform?usp=send_form')), 'ABC');
  assert.equal(await F.resolve('https://forms.gle/x', to(null)), null);
  assert.equal(await F.resolve('https://forms.gle/x', async () => { throw new Error('offline'); }), null);
  assert.equal(await F.resolve('https://example.com/x', to('https://docs.google.com/forms/d/e/ABC/viewform')), null);
});

test('毎週同じフォームは、その週の控えだけ', () => {
  const items = [item('a', '振り返り', 'W', at(12, 8)), item('b', '振り返り', 'W', at(12, 15))];
  const first = { formID: 'W', title: '振り返り', date: at(12, 8, 11, 30) }, second = { formID: 'W', title: '振り返り', date: at(12, 15, 11, 45) };
  assert.deepEqual(obj(F.match(items, [first])), { a: first });
  assert.deepEqual(obj(F.match(items, [second, first])), { a: first, b: second });
  assert.equal(F.match([items[1]], [first]).size, 0);
  assert.equal(F.match([item('c', '振り返り', 'W', null, at(12, 15, 23, 59))], [{ formID: 'W', title: '振り返り', date: at(12, 1) }]).size, 0);
});

test('週の境目が重なるときは、まだ控えの無い回に使う', () => {
  const items = [item('a', '振り返り', 'W', at(12, 8), at(12, 14, 23, 59)), item('b', '振り返り', 'W', at(12, 15), at(12, 21, 23, 59))];
  const first = { formID: 'W', title: '振り返り', date: at(12, 8, 11, 30) }, second = { formID: 'W', title: '振り返り', date: at(12, 15, 11, 45) };
  assert.deepEqual(obj(F.match(items, [first, second])), { a: first, b: second });
  assert.equal(F.match(items, [second]).size, 0); // 先週の回が未確認なら決められない
});

test('年の無い締切：1 月に見た「12月28日」は先月のこと', () => {
  const r = Parsers.parseCourseForms(JSON.stringify({ forms: [{ course: 5, cm: '1', mod: 'url', name: '課題（締切：12月28日）', form: 'https://docs.google.com/forms/d/e/x/viewform', url: null, section: '第12回 12月23日' }] }),
    { trustedDomain: 'shonan-it.ac.jp', moodleBaseURL: 'https://moodle2026.shonan-it.ac.jp' }, [], [], new Date(2027, 0, 5, 12).getTime(), 30);
  assert.equal(r.deadlines[0]?.due, at(12, 28, 23, 59));
});

test('締切の 1 日後まで・別のフォームは題名が同じでも合わない', () => {
  const i = [item('a', '課題', 'X', at(12, 2), at(12, 8, 23, 59))];
  assert.equal(F.match(i, [{ formID: 'X', title: '課題', date: at(12, 9, 20) }]).size, 1);
  assert.equal(F.match(i, [{ formID: 'X', title: '課題', date: at(12, 10, 20) }]).size, 0);
  assert.equal(F.match([item('a', '第11回課題', 'X', at(12, 9), at(12, 15))], [{ formID: 'Y', title: '第11回課題', date: at(12, 9, 20) }]).size, 0);
});

test('決めきれないものは合わせない', () => {
  const r = { formID: 'X', title: 'アンケート', date: at(11, 20) };
  assert.equal(F.match([item('a', 'アンケート', 'X')], [r]).size, 1);
  assert.equal(F.match([item('a', 'アンケート', 'X'), item('b', 'アンケート', 'X')], [r]).size, 0);
  assert.equal(F.match([item('a', 'アンケート', 'X')], [r, { ...r, date: at(11, 27) }]).size, 0);
  assert.equal(F.match([item('a', '課題', 'X', at(12, 9), at(12, 15)), item('b', '課題', 'X', at(12, 9), at(12, 15))], [{ formID: 'X', title: '課題', date: at(12, 10) }]).size, 0);
});

test('題名を使うのは、フォームが分からず回の番号が同じときだけ', () => {
  const ok = t => F.match([item('a', t, null, at(12, 9), at(12, 15, 23, 59))], [{ formID: 'X', title: '第１１回課題', date: at(12, 10) }]).size === 1;
  assert.equal(ok('第11回課題（締切：12月15日）'), true);
  assert.equal(ok('第10回課題'), false);
  assert.equal(ok('課題'), false);
});

test('「完了」の使い回しと引き継ぎ・記録', () => {
  const marks = new Map([['f-1', { title: '第10回課題', due: at(12, 8) }], ['f-2', { title: '出席', due: null }], ['f-3', { title: '消えた課題', due: null }], ['77', { title: 'レポート', due: at(12, 8) }]]);
  const items = new Map([['f-1', { title: '第11回課題', due: at(12, 15) }], ['f-2', { title: '出席', due: null }], ['77', { title: 'レポート', due: at(12, 20) }]]);
  assert.deepEqual([...F.keepDone(marks, items).keys()], ['f-2', 'f-3', '77']);
  assert.deepEqual([...F.migrateDone(['f-1', 'f-2', 'f-9', '77', 'mail-x'], items, new Set(['f-2'])).keys()], ['f-2', 'f-9', '77', 'mail-x']);
  assert.deepEqual([...F.migrateDone(['f-1', 'f-2'], items, new Set()).keys()], ['f-1', 'f-2']); // 控えが無い人の「完了」は外さない
  const rec = { itemID: 'f-1', title: '第10回課題', due: at(12, 8), receipt: {} };
  assert.equal(F.findRecord([rec], { id: 'f-1', title: '第10回課題', due: at(12, 8) }), rec);
  assert.equal(F.findRecord([rec], { id: 'f-1', title: '第11回課題', due: at(12, 15) }), null);
});

test('API：フォームの状態と回答日時', () => {
  const p = Api.deadlinesPayload({ deadlines: [{ id: 'f-1', title: 'a', due: at(12, 15), status: 'formReceipt', submittedAt: at(12, 10) }], forms: [{ id: 'f-2', title: 'b', status: 'form' }] }, new Set(), false);
  assert.equal(p.items[0].submittedAt, new Date(at(12, 10)).toISOString());
  assert.equal(p.forms[0].status, 'form');
  assert.equal(p.forms[0].submittedAt, null);
});
