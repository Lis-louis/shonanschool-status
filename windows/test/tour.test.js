'use strict';
// 使い方の案内（renderer/tour.js の TourPlan）。Mac 版 TourTests と同じ例。文が Mac 版（Views/Tour.swift）と同じことも確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
global.window = undefined;
const { TourPlan } = require('../src/renderer/tour');

test('版の大小', () => {
  assert.equal(TourPlan.compare('0.12.0', '0.11.0'), 1);
  assert.equal(TourPlan.compare('0.9.2', '0.10.0'), -1);
  assert.equal(TourPlan.compare('1.0', '1.0.0'), 0);
  assert.equal(TourPlan.compare('', '0.1.0'), -1);
});

test('はじめての人は全体の案内、使っている人は新しい版の機能だけ', () => {
  const full = TourPlan.plan('', '0.12.0');
  assert.equal(full.kind, 'full');
  assert.deepEqual(full.steps, TourPlan.FULL);
  const news = TourPlan.plan('0.11.0', '0.12.0');
  assert.equal(news.kind, 'news');
  assert.deepEqual(news.steps, ['news', 'attendance', 'guide', 'newsDone']);
  assert.equal(news.version, '0.12.0');
  assert.deepEqual(news.features, ['出席登録', '使い方の案内']);
  assert.equal(TourPlan.plan('0.12.0', '0.12.0'), null); // 見た版と同じなら出さない
  assert.equal(TourPlan.plan('0.12.0', '0.12.1'), null); // 新しい機能の無い版
  assert.equal(TourPlan.plan('0.11.0', '0.12.0', false), null); // 紹介をオフにしている
  assert.equal(TourPlan.plan('0.11.0', '0.11.5'), null); // まだその版になっていない
  assert.equal(TourPlan.BEFORE_TOUR, '0.11.0');
});

test('手順はすべて定義されていて、{…} は決まったものだけ', () => {
  for (const id of [...TourPlan.FULL, ...TourPlan.WHATS_NEW.flatMap(v => v.steps), 'news', 'newsDone']) assert.ok(TourPlan.STEPS[id], id);
  for (const s of Object.values(TourPlan.STEPS)) {
    for (const m of s.text.matchAll(/\{(\w+)\}/g)) assert.ok(['shortcut', 'version', 'features'].includes(m[1]), m[1]);
  }
  assert.equal(TourPlan.fill('{version}：{features}', { version: '0.12.0', features: 'a・b' }), '0.12.0：a・b');
});

test('文は Mac 版（Views/Tour.swift）と同じ', () => {
  const swift = fs.readFileSync(path.join(__dirname, '../../Sources/CampusHub/Views/Tour.swift'), 'utf8');
  for (const [id, s] of Object.entries(TourPlan.STEPS)) {
    assert.ok(swift.includes(`"${id}"`), `${id} がない`);
    assert.ok(swift.includes(`"${s.title}"`), `${id} の題が違う`);
    assert.ok(swift.includes(`"${s.text}"`), `${id} の文が違う`);
  }
  assert.ok(swift.includes(TourPlan.FULL.map(x => `"${x}"`).join(', ')), '全体の案内の順番が違う');
  for (const v of TourPlan.WHATS_NEW) assert.ok(swift.includes(`.init(version: "${v.version}", steps: [${v.steps.map(x => `"${x}"`).join(', ')}])`), v.version);
});
