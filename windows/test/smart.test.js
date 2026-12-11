'use strict';
// AI を使う人向けの機能（メールの整理・フォームの控えメール・今日のタスク）の試験。Electron なしで動く部分だけ。
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/main/mail-ai');
const L = require('../src/renderer/logic');

const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

test('答えの文から JSON を取り出す（```json や前後の説明があっても）', () => {
  assert.deepEqual(M.parseJSON('```json\n[{"n":1}]\n```'), [{ n: 1 }]);
  assert.deepEqual(M.parseJSON('はい。\n{"summary":"a","tips":[]}\nどうぞ'), { summary: 'a', tips: [] });
  assert.equal(M.parseJSON('わかりません'), null);
});

test('メールの頼み：番号・件名・本文を入れ、本文は長ければ切る', () => {
  const m = M.mailMessages([{ id: 'a', from: '教務課', fromAddress: 'k@x.jp', date: at(2026, 12, 3, 9), subject: '件名A', snippet: 's', body: 'あ'.repeat(3000) }]);
  assert.equal(m[0].content, M.MAIL_SYSTEM);
  assert.match(m[1].content, /メール 1/);
  assert.match(m[1].content, /件名：件名A/);
  assert.ok(m[1].content.length < M.BODY_CHARS + 200);
});

test('メールの答え：分類は決まったものだけ。期限は本文にある日付と月日が合うときだけ（時刻は本文から）', () => {
  const mails = [
    { id: 'a', subject: '奨学金', body: '継続願の提出期限は12月15日17時までです。', date: at(2026, 12, 3) },
    { id: 'b', subject: '休講', body: '12月2日3限は休講です。', date: at(2026, 12, 1) },
    { id: 'c', subject: 'セール', body: '20%オフ', date: at(2026, 12, 1) },
  ];
  const text = JSON.stringify([
    { n: 1, category: 'action', summary: '奨学金の継続', todo: '継続願を出す', due: '12/15', overdue: false },
    { n: 2, category: 'classChange', summary: '休講', todo: '', due: '12/20', overdue: false }, // 本文に無い日付 → 捨てる
    { n: 3, category: 'spam', summary: 'x' }, // 知らない分類 → 捨てる
    { n: 9, category: 'info' }, // 無い番号 → 捨てる
  ]);
  const r = M.parseMailAnswer(text, mails);
  assert.equal(r.length, 2);
  assert.equal(r[0].id, 'a');
  assert.equal(r[0].ai.category, 'action');
  assert.equal(r[0].ai.todo, '継続願を出す');
  assert.equal(r[0].ai.due, at(2026, 12, 15, 17, 0));
  assert.equal(r[1].ai.due, null);
});

test('期限の確かめ：「12月15日」と「12/15」のどちらの書き方でも合わせる。年をまたぐ日付', () => {
  const mail = { subject: '', body: '1/10(金)までに提出', date: at(2026, 12, 20) };
  assert.equal(M.verifiedDue('1/10', mail), at(2027, 1, 10, 23, 59));
  assert.equal(M.verifiedDue('1月10日', mail), at(2027, 1, 10, 23, 59));
  assert.equal(M.verifiedDue('', mail), null);
  assert.equal(M.verifiedDue('1/11', mail), null);
});

test('AI に読ませるのは大学・Moodle のメールだけ', () => {
  assert.equal(M.needsAI({ isFromSchool: true, from: '', fromAddress: '' }), true);
  assert.equal(M.needsAI({ isFromSchool: false, from: 'Moodle', fromAddress: 'noreply@x.jp' }), true);
  assert.equal(M.needsAI({ isFromSchool: false, from: 'Shop', fromAddress: 'a@shop.example' }), false);
});

test('フォームの控え：名前がそのまま入っていて、日付が締切の前後なら回答済み', () => {
  const receipts = [{ text: '「第7回 提出課題」の回答のコピー', date: at(2026, 12, 1) }];
  assert.equal(M.hasReceipt({ title: '第7回 提出課題（締切：12月2日）', due: at(2026, 12, 2, 23, 59) }, receipts), true);
  assert.equal(M.hasReceipt({ title: '第7回 提出課題', due: at(2027, 2, 1) }, receipts), false); // 日付が離れすぎ
  assert.equal(M.hasReceipt({ title: '第8回 提出課題', due: null }, receipts), false);
});

test('フォームの控え：AI の組み合わせは番号が正しく、日付が合うものだけ', () => {
  const forms = [{ title: '第7回課題', due: at(2026, 12, 2) }, { title: 'アンケート', due: null }, { title: '第1回', due: at(2026, 4, 10) }];
  const receipts = [{ text: '第7回 提出フォーム', date: at(2026, 12, 1) }, { text: '授業アンケート', date: at(2026, 11, 1) }];
  const m = M.receiptMessages(forms, receipts);
  assert.match(m[1].content, /1\. 第7回課題/);
  assert.match(m[1].content, /控えメール：\n1\. 第7回 提出フォーム/);
  const hit = M.parseReceiptAnswer('[{"form":1,"receipt":1},{"form":2,"receipt":2},{"form":3,"receipt":1},{"form":7,"receipt":1}]', forms, receipts);
  assert.deepEqual(hit, [0, 1]); // 3 は日付が合わない、7 は無い
});

test('今日のタスク：期限切れ → 24 時間以内 → 3 日以内 → もう出せる → そのほか → 締切なし の順', () => {
  const now = at(2026, 12, 10, 9);
  const items = [
    { id: 'later', title: 'b', due: at(2026, 12, 16), reason: 'Moodleで未提出・未完了', overdueHint: false },
    { id: 'nodue', title: 'f', due: null, reason: '外部フォームです', overdueHint: false },
    { id: 'can', title: 'c', due: at(2026, 12, 15), reason: 'まだ提出していません（ページで確認）', overdueHint: false },
    { id: 'soon', title: 's', due: at(2026, 12, 12), reason: 'x', overdueHint: false },
    { id: 'today', title: 't', due: at(2026, 12, 10, 23, 59), reason: 'x', overdueHint: false },
    { id: 'over', title: 'o', due: at(2026, 12, 9), reason: 'x', overdueHint: true },
  ];
  const p = L.TodayPlan.pick(items, now);
  assert.deepEqual(p.map(x => x.id), ['over', 'today', 'soon', 'can', 'later']);
  assert.equal(p.length, L.TodayPlan.MAX);
  assert.equal(p[0].tier, 0);
});

test('今日の空き時間：授業のあいだの 45 分以上（休講のコマは空き）、21 時まで', () => {
  const now = at(2026, 12, 10, 9, 0); // 木曜
  const tt = {
    days: ['木'],
    periods: [
      { label: '1限', byDay: { 木: '数学' } },
      { label: '2限', byDay: { 木: '' } },
      { label: '3限\n13:00〜14:30', byDay: { 木: '英語' } },
      { label: '4限', byDay: { 木: '物理 休講' } },
    ],
  };
  const pt = { 1: '09:00-10:30', 2: '10:40-12:10', 3: '13:00-14:30', 4: '14:40-16:10' };
  const s = L.TodayPlan.slots(tt, pt, now);
  assert.deepEqual(s.map(x => [new Date(x.start).getHours(), new Date(x.start).getMinutes(), new Date(x.end).getHours()]), [[10, 30, 13], [14, 30, 21]]);
});

test('今日のタスクのひとこと：番号の合うものだけ。日付の入ったひとことは捨てる', () => {
  const items = [{ id: 'a', title: 'A', due: null, reason: 'r' }, { id: 'b', title: 'B', due: null, reason: 'r' }];
  const m = M.todayMessages(items, [], at(2026, 12, 10, 9));
  assert.match(m[1].content, /1\. A／締切の記載なし／r/);
  assert.match(m[1].content, /今日の空き時間：なし/);
  const r = M.parseTodayAnswer('{"summary":"まず A から。","tips":[{"n":1,"text":"次の空き時間に"},{"n":2,"text":"12月11日までに"},{"n":5,"text":"x"}]}', items);
  assert.equal(r.summary, 'まず A から。');
  assert.deepEqual(r.tips, { a: '次の空き時間に' });
  assert.equal(M.parseTodayAnswer('[]', items), null);
});

test('メールのやること：AI を使えるときだけ、分類が「要対応」のものを出す', () => {
  const now = at(2026, 12, 10, 9);
  const S = {
    doneIDs: [], config: { moodleBaseURL: 'https://m.example.jp', mail: { address: 'a@x.jp' } }, prefs: {},
    moodle: { value: { deadlines: [], forms: [], courses: [] } }, campus: { value: null },
    mail: { value: { email: 'a@x.jp', messages: [
      { id: '1', threadId: 't1', subject: '奨学金', from: '学生課', date: now - 3600e3, ai: { category: 'action', todo: '継続願を出す', due: at(2026, 12, 12), overdue: false } },
      { id: '2', threadId: 't2', subject: '休講', from: '教務課', date: now, ai: { category: 'classChange', todo: '', due: null, overdue: false } },
      { id: '3', threadId: 't3', subject: '読む前', from: '教務課', date: now, ai: null },
    ] } },
    aiReady: true,
  };
  const t = L.todos(S, false, now);
  assert.deepEqual(t.map(x => x.id), ['mail-1']);
  assert.equal(t[0].title, '継続願を出す');
  assert.equal(t[0].source, 'mail');
  assert.equal(L.todos({ ...S, aiReady: false }, false, now).length, 0);
  // カレンダーにも出る
  assert.equal(L.calendarItems({ ...S, prefs: { showTimetableInCalendar: false }, monthItems: {} }, at(2026, 12, 12)).filter(x => x.kind === 'mail').length, 1);
});

test('控えメールで回答済みになったフォームは「済み」', () => {
  assert.equal(L.SubmissionStatus.isDone('formReceipt'), true);
  assert.match(L.SubmissionStatus.label('formReceipt'), /控えメール/);
});

// MARK: - 提出の確認（AI でも）

test('提出の確認：AI の「提出済み」は、根拠の文がページにそのままあり、済んだことを表すときだけ採る', () => {
  const pages = [
    { title: '第7回課題', course: '情報', text: '提出ステータス 評定のために提出済み 評定ステータス 評定なし 残り時間 課題は期限内に提出されました' },
    { title: '第8回課題', course: '情報', text: '提出ステータス 下書き (未提出) 提出を編集する' },
    { title: '小テスト3', course: '数学', text: '開始済み: 2026年12月1日 終了済み: 2026年12月8日 この小テストは終了しました' },
    { title: 'アンケート提出済み確認', course: '英語', text: 'アンケート提出済み確認 アンケートに回答する' },
  ];
  const ans = JSON.stringify([
    { n: 1, status: 'submitted', evidence: '評定のために提出済み' },
    { n: 2, status: 'submitted', evidence: '下書き (未提出)' }, // 未提出の言葉 → 採らない
    { n: 3, status: 'submitted', evidence: '終了済み: 2026年12月8日' }, // 小テストの終わりの日時 → 採らない
    { n: 4, status: 'submitted', evidence: 'アンケート提出済み確認' }, // 題名の書き抜き → 採らない
  ]);
  assert.deepEqual(M.parseSubmitAnswer(ans, pages), ['評定のために提出済み', null, null, null]);
  // ページに無い文（AI が作った文）・番号ちがい・notSubmitted は採らない
  assert.deepEqual(M.parseSubmitAnswer(JSON.stringify([{ n: 1, status: 'submitted', evidence: '提出が完了しました' }, { n: 9, status: 'submitted', evidence: 'x' }]), pages), [null, null, null, null]);
  assert.deepEqual(M.parseSubmitAnswer('わかりません', pages), [null, null, null, null]);
  // ページごとに別の配列で書いた答え（実機の E2B）も読む
  const split = '[{"n": 1, "status": "submitted", "evidence": "評定のために提出済み"}]\n[{"n": 2, "status": "notSubmitted", "evidence": "下書き (未提出)"}]\n[{"n": 3, "status": "unknown", "evidence": ""}]';
  assert.deepEqual(M.parseSubmitAnswer(split, pages), ['評定のために提出済み', null, null, null]);
  assert.deepEqual(M.parseSubmitAnswer('[{"n": 2, "status": "unknown"}]\n[{"n": 1, "status": "submitted", "evidence": "評定のために提出済み"}]', pages), ['評定のために提出済み', null, null, null]);
  assert.equal(M.verifiedEvidence('「評定のために 提出済み」', pages[0]), '評定のために提出済み');
});

test('提出の確認の頼み：番号・題・授業・ページの文（長ければ切る）', () => {
  const m = M.submitMessages([{ title: '第7回課題', course: '情報', text: 'あ'.repeat(3000) }]);
  assert.equal(m[0].content, M.SUBMIT_SYSTEM);
  assert.match(m[1].content, /^\[1\] 題：第7回課題（授業：情報）\nページ：/);
  assert.ok(m[1].content.length < M.PAGE_CHARS + 60);
});

test('AI が提出済みと判断した課題は「済み」、下書きのままの課題は「まだ提出していません」', () => {
  const now = at(2026, 12, 11, 9);
  const S = { moodle: { value: { deadlines: [
    { id: 'a', title: 'A', course: 'c', due: now + 3600e3, url: 'u1', status: 'submittedAI', needsAction: true },
    { id: 'b', title: 'B', course: 'c', due: now + 3600e3, url: 'u2', status: 'draft', needsAction: true },
  ] } }, campus: {}, doneIDs: [], config: { moodleBaseURL: 'https://m.example.jp' }, prefs: {}, mail: null, aiReady: true };
  const t = L.todos(S, false, now, { thisWeek: true });
  assert.deepEqual(t.map(x => x.id), ['b']);
  assert.match(t[0].reason, /下書きのまま.*まだ提出していません/);
  assert.equal(L.SubmissionStatus.label('submittedAI'), '提出済み（AI が確認）');
  assert.ok(L.SubmissionStatus.isDone('submittedAI'));
  assert.ok(!L.SubmissionStatus.isDone('draft'));
});

test('今日の優先タスク：段ごとの優先度と理由（Mac 版 TodayPlan.priority と同じ文）', () => {
  assert.deepEqual(L.TodayPlan.PRIORITY.map(p => p.label), ['最優先', '最優先', '高', '中', '中', '低']);
  assert.equal(L.TodayPlan.priority(9).label, '低');
  const swift = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../Sources/CampusHub/Models/Domain.swift'), 'utf8');
  for (const p of L.TodayPlan.PRIORITY) assert.ok(swift.includes(`(level: "${p.level}", label: "${p.label}", why: "${p.why}")`), p.why);
});

test('提出の確認の指示・Moodle のページを読むスクリプトは、Mac 版と同じ文', () => {
  const fs = require('node:fs'), path = require('node:path');
  const root = path.join(__dirname, '../..');
  const mail = fs.readFileSync(path.join(root, 'Sources/CampusHub/Services/MailAI.swift'), 'utf8');
  for (const line of M.SUBMIT_SYSTEM.split('\n')) assert.ok(mail.includes(`"${line.replace(/"/g, '\\"')}"`), line);
  const S = require('../src/main/scripts');
  const sw = fs.readFileSync(path.join(root, 'Sources/CampusHub/Web/Scripts.swift'), 'utf8').replace(/\r/g, '');
  const key = 'static let moodleSubmissionStatus = """\n';
  const a = sw.indexOf(key) + key.length, b = sw.indexOf('\n    """', a);
  const un = sw.slice(a, b).split('\n').map(l => l.replace(/^ {4}/, '')).join('\n').replace(/\\\\/g, '\\');
  assert.equal(un, S.moodleSubmissionStatus.replace(/^\n|\n$/g, ''));
});
