'use strict';
// 出席キーワード登録（main/attendance.js）。Mac 版 AttendanceTests と同じ例
const test = require('node:test');
const assert = require('node:assert/strict');
const { classNow, isDone, periodOf, upperCreds, summary } = require('../src/main/attendance');
const Scripts = require('../src/main/scripts');

const TT = {
  periods: [
    { label: '1限', byDay: { 木: '' } },
    { label: '3限', byDay: { 木: '英語総合発展\nB30G02C1' } },
    { label: '4限 14:40～16:10', byDay: { 木: '文章作成法' } },
    { label: '5限', byDay: { 木: '休講 教育方法' } },
  ],
};
const PT = { 1: '09:00-10:30', 3: '13:00-14:30', 5: '16:20-17:50' };
const at = (h, m) => new Date(2026, 11, 10, h, m).getTime(); // 2026-12-10 は木曜日

test('授業の時間か（始まる 10 分前〜終わるまで・見出しの時刻が先・休講と空きのコマは除く）', () => {
  assert.equal(classNow(TT, PT, at(12, 49)), null);
  assert.deepEqual(classNow(TT, PT, at(12, 50)), { period: '3', start: 780, end: 870, text: '英語総合発展\nB30G02C1' });
  assert.equal(classNow(TT, PT, at(14, 30))?.period, '3');
  assert.equal(classNow(TT, PT, at(14, 35))?.period, '4');
  assert.equal(classNow(TT, PT, at(16, 30)), null); // 5限は休講
  assert.equal(classNow(TT, PT, at(9, 30)), null); // 1限は空き
  assert.equal(classNow(null, PT, at(13, 0)), null);
});

test('授業一覧の行：申告済み・時限・要約', () => {
  assert.equal(isDone({ status: '申告済' }), true);
  assert.equal(isDone({ status: '未申告' }), false);
  assert.equal(isDone({ status: '' }), false);
  assert.equal(periodOf({ when: '12/10(木)・3時限' }), '3');
  assert.equal(periodOf({ when: '12/10(木)・１０時限' }), '10');
  assert.equal(summary([{ status: '申告済' }, { status: '', args: ['2026', 'a', 'b', '20261210', '4'] }]), '2件（申告済 1件・未申告 1件・選べる 1件）');
});

test('学籍番号は大文字で入れる', () => {
  assert.deepEqual(upperCreds({ username: ' 26b2008 ', password: 'x' }), { username: '26B2008', password: 'x' });
  assert.equal(upperCreds(null), null);
  assert.equal(upperCreds({ username: '', password: 'x' }), null);
});

test('出席のスクリプトは文字列で、Mac 版と同じ名前で用意されている', () => {
  for (const k of ['attendanceList', 'attendanceSelect', 'attendanceShape', 'attendanceLogout']) assert.equal(typeof Scripts[k], 'string', k);
  assert.match(Scripts.attendanceList, /keywordTorokuJugyoList/);
  assert.match(Scripts.attendanceSelect, /jugyoListForm/);
});
