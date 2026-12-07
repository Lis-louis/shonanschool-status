'use strict';
// 外のアプリ向けの API（Mac 版 LocalAPITests と同じ確認）
process.env.TZ = 'Asia/Tokyo';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const A = require('../src/main/api');

test('家の中の住所だけを通す', () => {
  for (const ok of ['127.0.0.1', '::1', '192.168.0.17', '10.0.0.5', '172.16.3.4', '172.31.255.1', '169.254.1.1', 'fe80::1%en0', 'fd12::3', '::ffff:192.168.1.2'])
    assert.ok(A.isPrivate(ok), ok);
  for (const ng of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '100.64.0.1', '2001:db8::1', '203.0.113.5', '::ffff:8.8.8.8'])
    assert.ok(!A.isPrivate(ng), ng);
  assert.ok(A.isLoopback('127.0.0.1') && A.isLoopback('::ffff:127.0.0.1') && A.isLoopback('::1') && !A.isLoopback('192.168.0.2'));
});

test('鍵はハッシュで比べる', () => {
  const t = A.newToken();
  assert.ok(t.startsWith('chk_') && t.length > 40);
  const saved = [{ id: '1', name: 'x', hash: A.hash(t) }];
  assert.equal(A.match(`Bearer ${t}`, saved)?.id, '1');
  assert.equal(A.match(`bearer ${t}`, saved)?.id, '1');
  assert.equal(A.match(`Bearer ${t}x`, saved), null);
  assert.equal(A.match(undefined, saved), null);
  assert.equal(A.match(t, saved), null);
});

test('時限の時刻', () => {
  const set = A.DEFAULT_PERIOD_TIMES;
  assert.equal(A.periodTimes('1限', set)?.start, '09:00');
  assert.equal(A.periodTimes('２時限', set)?.end, '12:10');
  assert.equal(A.periodTimes('3限\n13:10〜14:40', set)?.start, '13:10');
  assert.equal(A.periodTimes('昼休み', set), null);
});

test('時間割の形', () => {
  const p = A.timetablePayload({ days: ['月', '火'], periods: [{ label: '1限', byDay: { 月: 'B31N04K1\n微分積分学\n3号館301', 火: '-' } }] }, A.DEFAULT_PERIOD_TIMES);
  assert.equal(p.classes.length, 1);
  assert.deepEqual([p.classes[0].title, p.classes[0].code, p.classes[0].weekday, p.classes[0].start], ['微分積分学', 'B31N04K1', 1, '09:00']);
  assert.equal(A.timetablePayload(null, {}).available, false);
});

test('休講・補講の形', () => {
  const c = A.changesPayload({ cancellations: { header: ['日付', '時限', 'コード', '科目', '区分', '教室'], rows: [['12/19(土)', '1限', 'X1', '社会連携講座【山田】', '補講', '4312']] } }, new Date(2026, 11, 8).getTime());
  assert.equal(c.items[0].date, '2026-12-19');
  assert.equal(c.items[0].course, '社会連携講座');
  assert.equal(c.items[0].kind, '補講');
});

function fakeSource(token) {
  const src = {
    list: [{ id: '1', name: '試し', hash: A.hash(token) }], touched: 0, refreshed: 0,
    apiTokens: () => src.list, touchAPIToken: () => { src.touched++; },
    apiStatus: () => ({ app: 'campushub' }), apiTimetable: () => A.timetablePayload(null, {}),
    apiDeadlines: inc => ({ available: true, items: [], includeDone: inc }), apiChanges: () => A.changesPayload(null),
    apiNotices: () => A.noticesPayload(null, null), apiRefresh: () => ++src.refreshed === 1,
  };
  return src;
}

test('鍵が無ければ答えない・ブラウザからは受けない', () => {
  const t = A.newToken(), src = fakeSource(t);
  const call = (method, path, headers = {}, query = {}) => A.handle(src, { method, path, query, headers });
  const auth = { authorization: `Bearer ${t}` };
  assert.equal(call('GET', '/v1/status').status, 401);
  assert.equal(call('GET', '/v1/status', { authorization: 'Bearer chk_wrong' }).status, 401);
  assert.equal(call('GET', '/v1/status', { ...auth, origin: 'http://evil.example' }).status, 403);
  assert.equal(call('GET', '/v1/status', auth).body.app, 'campushub');
  for (const p of ['/v1/timetable', '/v1/changes', '/v1/notices']) assert.equal(call('GET', p, auth).status, 200);
  assert.equal(call('GET', '/v1/deadlines', auth, { include_done: '1' }).body.includeDone, true);
  assert.equal(call('POST', '/v1/timetable', auth).status, 405);
  assert.equal(call('GET', '/v1/nothing', auth).status, 404);
  assert.equal(call('POST', '/v1/refresh', auth).body.started, true);
  assert.equal(call('POST', '/v1/refresh', auth).body.started, false);
  assert.ok(src.touched > 0);
  src.list = [];
  assert.equal(call('GET', '/v1/status', auth).status, 401);
});

test('この PC の 127.0.0.1 で受け付ける', async () => {
  const t = A.newToken(), src = fakeSource(t);
  const server = new A.ApiServer(src);
  const port = 49152 + Math.floor(Math.random() * 10000);
  await new Promise(r => { src.onApiChange = r; server.apply({ enabled: true, lan: false, port }); });
  try {
    const res = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/v1/timetable', headers: { Authorization: `Bearer ${t}` } }, r => {
        let b = ''; r.on('data', c => (b += c)); r.on('end', () => resolve({ status: r.statusCode, body: JSON.parse(b) }));
      }).on('error', reject);
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.available, false);
  } finally { server.stop(); }
});
