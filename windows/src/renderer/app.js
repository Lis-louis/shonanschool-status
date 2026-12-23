'use strict';
/* global hub, Intro, Sky, icon, esc, Fmt, remainingText, urgency, startOfDay, sameDay, monthKey, Importance, Timetable, SubmissionStatus,
   MailCategory, gmailURL, TodayPlan, todos, calendarItems, validURL, isPlaceholder */
// 画面（Mac版の SwiftUI の各 View と同じ構成）。状態はメインプロセスから受け取り、操作は hub.act() で送る。

// hub は preload.js の contextBridge が window.hub として渡す（書き換え不可のプロパティ）。
// ここで `const hub` と宣言し直すと SyntaxError になり画面が真っ白になるので、宣言せずにそのまま使う。
let S = null; // メインプロセスの状態
let ART = {};
const V = { // 画面だけの状態
  selection: 'home', moodleMode: 'summary', campusMode: 'summary',
  calMonth: (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })(),
  calSelected: startOfDay(Date.now()),
  showDone: false, portletOpen: new Set(),
  mailFilter: null, schoolOnly: true, mailOpen: new Set(), googleGuide: false,
  campusDay: Timetable.dayChar(Date.now()), diagAll: false,
  inputs: {}, errors: {}, settingsTab: 'login',
  folds: new Set(), // 開いている折りたたみ（描き直しても閉じないように覚えておく）
};

// 設定の中の見出し（Mac 版 SettingsTab と同じ）
const SETTINGS_TABS = [['login', 'ログイン'], ['display', '表示・通知'], ['ai', 'AI・メール'], ['app', 'アプリ・詳細']];

const SECTIONS = [
  ['home', 'ホーム', 'home'], ['calendar', 'カレンダー', 'calendar'], ['moodle', 'Moodle', 'book'],
  ['campusSquare', 'Campus Square', 'building'], ['mail', 'メール', 'mail'], ['settings', '設定', 'sliders'],
];
const label = s => (s === 'moodle' ? 'Moodle' : 'Campus Square');
const attr = (k, v) => (v == null ? '' : ` data-${k}="${esc(v)}"`);
const DOT = c => `<span class="dot5" style="--c:var(--${c})"></span>`;

// MARK: - 部品

/** 広いときは 2 列、狭いときは左のあとに右を続けて 1 列（style.css の .cols） */
const columns = (left, right) => `<div class="cols"><div class="col">${left}</div><div class="col">${right}</div></div>`;

/** 折りたたみ。key で開いているかを覚える（件数は変わるので key に入れない） */
const fold = (key, title, body) => `<details data-fold="${esc(key)}"${V.folds.has(key) ? ' open' : ''}><summary>${esc(title)}</summary><div class="stack">${body}</div></details>`;

function card({ title, ic, trail, tinted, body, tour }) {
  const head = title == null ? '' : `<div class="head">${ic ? `<span class="ic">${icon(ic)}</span>` : ''}<span class="title">${esc(title)}</span>`
    + `${trail ? `<span class="trail">${esc(trail)}</span>` : ''}<span class="spark">${icon('sparkle')}</span></div>`;
  return `<section class="card${tinted ? ' tinted' : ''}"${tour ? ` data-tour="${tour}"` : ''}>${head}${body}</section>`;
}

const chip = (text, color = 'accent', ic) => `<span class="chip" style="--c:var(--${color})">${ic ? icon(ic) : ''}${esc(text)}</span>`;
const btn = (text, act, data = {}, kind = 'soft', extra = '') =>
  `<button class="btn ${kind}" data-act="${act}"${Object.entries(data).map(([k, v]) => attr(k, v)).join('')}${extra}>${text}</button>`;

function face(name, size) {
  const src = ART[name];
  return `<div class="face" style="width:${size}px;height:${size}px">${src ? `<img src="${src}" alt="">` : `<span style="font-size:${size * 0.4}px">鈴</span>`}</div>`;
}

function pageTitle(title, sub) {
  return `<div class="pagetitle"><div class="t"><h1>${icon('flower')}${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`
    + `<div class="side">${refreshButton()}${S.lastUpdated ? `<span class="small">最終更新 ${Fmt.hm(S.lastUpdated)}</span>` : ''}</div></div>`;
}

function refreshButton(onHero) {
  const busy = S.isRefreshing;
  return `<button class="btn soft" data-act="refresh" ${busy ? 'disabled' : ''} title="最新の情報に更新（Ctrl+R）"${onHero ? '' : ''}>`
    + `${busy ? '<span class="spin"></span>' : icon('refresh')}${busy ? '更新中' : '更新'}</button>`;
}

function statusMsg(kind, message, opt = {}) {
  const ic = { loading: '<span class="spin"></span>', notConfigured: icon('userKey'), error: icon('triangle'), info: icon('leaf') }[kind];
  const buttons = [];
  if (opt.retry) buttons.push(btn('再試行', 'refresh'));
  if (opt.settings) buttons.push(btn('設定を開く', 'go', { s: 'settings', tab: opt.settingsTab ?? 'login' }));
  if (opt.loginService) buttons.push(btn('ブラウザでログイン', 'browserLogin', { s: opt.loginService }));
  return `<div class="status ${kind}"><span class="ic">${ic}</span><div><div class="msg">${esc(message)}</div>`
    + `${buttons.length ? `<div class="row">${buttons.join('')}</div>` : ''}</div></div>`;
}

/** 読み込み中・未連携・エラーをまとめて表示 */
function stateContent(state, service, fn) {
  switch (state.state) {
    case 'loading': return statusMsg('loading', `${service ? label(service) : 'メール'}から読み込み中…`);
    case 'notConfigured': return statusMsg('notConfigured', state.message, { settings: true, settingsTab: service ? 'login' : 'ai', loginService: service });
    case 'failed': return statusMsg('error', state.message, { retry: true, loginService: service });
    default: return fn(state.value);
  }
}

function sampleBanner() {
  return S.prefs.useSampleData ? `<div class="banner">${icon('masks')}サンプルデータを表示中です（実際の情報ではありません）</div>` : '';
}

/** アプリの自動更新の知らせ（画面の上に出す） */
function updateBanner() {
  const u = S.update;
  if (!u || V.updateHidden === u.version + u.status) return '';
  if (u.status === 'downloading') {
    return `<div class="updatebar"><span class="spin"></span><span class="msg">新しいバージョン ${esc(u.version)} をダウンロード中…（${Number(u.percent) || 0}%）</span>`
      + `<button class="close" data-act="hideUpdate" title="閉じる">${icon('x')}</button></div>`;
  }
  return `<div class="updatebar ready"><span class="ic">${icon('sparkles')}</span>`
    + `<span class="msg">新しいバージョン ${esc(u.version)} の準備ができました。再起動すると更新されます（数秒で起動し直します）</span>`
    + btn(icon('refresh') + '再起動して更新', 'installUpdate', {}, 'primary') + btn('あとで', 'hideUpdate')
    + '</div>';
}

const warnings = items => (items ?? []).map(w => statusMsg('error', w)).join('');

function noticeLine(text, read) {
  const imp = Importance.is(text);
  return `<div class="notice${imp ? ' important' : ''}${read ? ' read' : ''}"><span class="dot"></span><span>${esc(text)}</span></div>`;
}

/** 時間割の1コマ。対応する Moodle のコースが見つかれば、押すとそのコースをアプリ内で開く */
function classCell(period, text, day) {
  const p = Timetable.split(text);
  const tag = text.includes('休講') ? chip('休講', 'alert') : text.includes('教室変更') ? chip('教室変更', 'warn') : '';
  const course = day ? Timetable.moodleCourse(S.moodle.value?.courses, text, day, period) : null;
  const cell = `<div class="classcell${Importance.is(text) ? ' important' : ''}${course ? ' linked' : ''}"><div class="p">${esc(period)}</div><div style="flex:1;min-width:0">`
    + `<div class="name">${esc(p.title)}${tag}</div>${p.rest.slice(0, 3).map(l => `<div class="small">${esc(l)}</div>`).join('')}`
    + `${p.code ? `<div class="code">${esc(p.code)}</div>` : ''}</div>`
    + (course ? `<span class="tomoodle">${icon('book')}Moodle${icon('right')}</span>` : '') + '</div>';
  if (course) return `<button class="plain" data-act="openMoodle" data-url="${esc(course.url)}" title="Moodleの「${esc(course.fullName)}」を開く">${cell}</button>`;
  // 対応するコースが見つからないとき（Moodle に登録されていない・名前が大きく違う）は、Moodle のコース検索を科目名で開く
  const search = day ? Timetable.searchURL(S.config.moodleBaseURL, text) : null;
  if (!search) return cell;
  const searchCell = cell.replace(/<\/div>$/, `<span class="tomoodle search">${icon('compass')}Moodleで探す</span></div>`).replace('class="classcell', 'class="classcell linked');
  return `<button class="plain" data-act="openMoodle" data-url="${esc(search)}" title="対応するコースが見つからないので、Moodle で「${esc(p.title)}」を検索します">${searchCell}</button>`;
}

/** 控えメールの届いた日時（「12/12 15:59 に回答」） */
function submittedLine(d) {
  if (d.submittedAt == null) return '';
  const t = new Date(d.submittedAt);
  return `<div class="small">${t.getMonth() + 1}/${t.getDate()} ${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')} に回答</div>`;
}

function deadlineRow(d) {
  const done = SubmissionStatus.isDone(d.status);
  const u = done ? 'normal' : urgency(d.due);
  const color = done ? 'ok' : u === 'overdue' || u === 'urgent' ? 'alert' : u === 'soon' ? 'warn' : 'accent2';
  const lbl = SubmissionStatus.label(d.status);
  const right = lbl
    ? chip(lbl, done ? 'ok' : d.status === 'notOpenYet' ? 'subtle' : 'warn', done ? 'checkCircle' : d.status === 'notOpenYet' ? 'clock' : 'question')
    : chip(remainingText(d.due), u === 'normal' ? 'accent' : color);
  const row = `<button class="plain" data-act="openMoodle" data-url="${esc(d.url ?? '')}"><div class="deadline${u !== 'normal' ? ' hot' : ''}" style="--c:var(--${color})">`
    + `<span class="bar"></span><div class="body"><div class="ttl">${esc(d.title)}</div>`
    + `${d.course ? `<div class="small">${esc(d.course)}</div>` : ''}`
    + `<div class="small">${Fmt.mdwhm(d.due)}${d.needsAction ? '' : '（提出済みかは未確認）'}</div>${submittedLine(d)}</div>${right}</div></button>`;
  // AI が提出済みと判断したもの：根拠の文と、まちがっていたときに戻すボタン
  if (d.status !== 'submittedAI') return row;
  return row + `<div class="aijudge">${icon('sparkles')}<span>AI がページの「${esc(d.aiEvidence ?? '')}」から提出済みと判断しました</span>`
    + `${btn('ちがう（未提出に戻す）', 'rejectAISubmit', { url: d.url ?? '' }, 'soft mini')}</div>`;
}

/** 締切の書かれていないフォーム（コースのページで見つけたもの） */
function formRow(f) {
  const done = SubmissionStatus.isDone(f.status);
  const lbl = SubmissionStatus.label(f.status) ?? 'フォーム';
  return `<button class="plain" data-act="openMoodle" data-url="${esc(f.url ?? '')}"><div class="deadline" style="--c:var(--${done ? 'ok' : 'accent2'})">`
    + `<span class="bar"></span><div class="body"><div class="ttl">${esc(f.title)}</div>`
    + `${f.course ? `<div class="small">${esc(f.course)}</div>` : ''}`
    + `<div class="small">締切は不明（Moodle に記載なし・先生に確認）${f.section ? `（${esc(f.section)}）` : ''}</div>${submittedLine(f)}</div>`
    + `${chip(lbl, done ? 'ok' : 'warn', done ? 'checkCircle' : 'question')}</div></button>`;
}

function linkRow(title, ic, act, data, sub, external) {
  return `<button class="plain" data-act="${act}"${Object.entries(data).map(([k, v]) => attr(k, v)).join('')}><div class="linkrow">`
    + `<span class="ic">${icon(ic)}</span><span class="t">${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>`
    + `<span class="go">${icon(external ? 'external' : 'right')}</span></div></button>`;
}

function toggle(text, key, { disabled = false, small = false, view = false } = {}) {
  const on = view ? !!V[key] : !!S.prefs[key];
  return `<label class="switch${small ? ' small' : ''}"><input type="checkbox" ${view ? `data-view="${key}"` : `data-pref="${key}"`} ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''}>`
    + `<span${small ? ' class="small"' : ''}>${esc(text)}</span></label>`;
}

// MARK: - やること

function todoCard(limit = 30, { thisWeek = false } = {}) {
  const showDone = V.showDone;
  const done = new Set(S.doneIDs);
  const all = todos(S, showDone, Date.now(), { thisWeek });
  // 今週の分だけにしたとき、出さなかった件数（Moodle 画面の「課題・締切」で見られる）
  const later = thisWeek ? todos(S, showDone).length - all.length : 0;
  const hot = all.filter(t => !done.has(t.id) && (t.overdueHint || (t.due != null && t.due < Date.now() + 86400e3))).length;
  let body = '';
  if (hot > 0) body += `<div class="hot-label">${icon('alertCircle')}期限切れ・24時間以内が ${hot} 件</div>`;
  if (!all.length) body += statusMsg('info', '今のところ、やることは見つかっていません。');
  body += all.slice(0, limit).map(t => todoRow(t)).join('');
  if (later > 0) body += `<button class="plain small laterlink" data-act="go" data-s="moodle">${icon('clock')}あと8日以上先・受付開始前の課題 ${later}件は、Moodle の「課題・締切」で見られます${icon('right')}</button>`;
  body += `<label class="switch"><input type="checkbox" data-showdone="1" ${showDone ? 'checked' : ''}><span class="small">完了にしたものも表示</span></label>`;
  return card({ title: 'やること（まだできていないこと）', ic: 'checklist', tinted: hot > 0, trail: `${all.length}件`, body });
}

/** 優先度の色（今日の優先タスク） */
const PRIORITY_COLOR = { top: 'alert', high: 'warn', mid: 'accent', low: 'subtle' };

/** rank：今日の優先タスクの順位（1 から）。付けると、順位と優先度・その理由を出す */
function todoRow(t, tip = null, rank = null) {
  const done = S.doneIDs.includes(t.id);
  const pr = rank != null ? TodayPlan.priority(t.tier) : null;
  const overdue = t.overdueHint || (t.due != null && t.due < Date.now());
  const soon = t.due != null && t.due < Date.now() + 86400e3;
  const color = done ? 'subtle' : overdue || soon ? 'alert' : 'accent';
  const right = t.due != null ? `${chip(remainingText(t.due), color)}<span class="tiny">${Fmt.mdhm(t.due)}</span>` : '';
  const mail = t.source === 'mail';
  return `<div class="todo${done ? ' done' : ''}" style="--c:var(--${done ? 'ok' : color})">`
    + (pr ? `<span class="rank" style="--p:var(--${PRIORITY_COLOR[pr.level]})" title="今日の優先順位 ${rank}">${rank}</span>` : '')
    + `<button class="check" data-act="toggleDone" data-id="${esc(t.id)}" title="${done ? '未完了に戻す' : '完了にする'}" aria-label="${esc(t.title)}を${done ? '未完了に戻す' : '完了にする'}">${icon(done ? 'checkCircle' : 'circle')}</button>`
    + `<button class="plain body" data-act="${mail ? 'openExternal' : 'openMoodle'}" data-url="${esc(t.url ?? '')}">`
    + (pr ? `<div class="prio">${chip(pr.label, PRIORITY_COLOR[pr.level])}<span class="tiny">${esc(pr.why)}</span></div>` : '')
    + `<div class="ttl"><span class="tiny">${icon(mail ? 'mail' : 'book')}</span>${esc(t.title)}</div>`
    + `${t.detail ? `<div class="small">${esc(t.detail)}</div>` : ''}<div class="tiny" style="${overdue && !done ? 'color:var(--alert)' : ''}">${esc(t.reason)}</div>`
    + `${tip ? `<div class="tip">${icon('sparkles')}${esc(tip)}</div>` : ''}</button>`
    + `<div class="due">${right}${!done && taskAskable(t) ? `<button class="btn soft mini" data-act="aiAskTask" data-url="${esc(t.url)}" title="課題のページを開いて、AI に取りかかり方を聞きます">${icon('sparkles')}取りかかり方</button>` : ''}</div></div>`;
}

/** 「取りかかり方」を AI に聞ける課題か（AI を使えるときの、Moodle の課題のページ） */
function taskAskable(t) {
  if (!S.aiReady || t.source === 'mail' || !t.url) return false;
  const base = String(S.config.moodleBaseURL).replace(/\/+$/, '');
  return t.url.startsWith(base + '/mod/');
}

function mailRow(m) {
  const open = V.mailOpen.has(m.id);
  const a = m.ai;
  const cat = a?.category ?? null;
  const color = cat === 'action' ? 'alert' : cat === 'classChange' ? 'warn' : 'accent2';
  const chips = [m.unread ? chip('未読') : '', a?.overdue ? chip('督促・未完了？', 'alert') : '', a?.due != null ? chip('期限 ' + Fmt.md(a.due), 'alert') : '',
    !a ? chip('AI が読んでいます', 'subtle') : a.failed ? chip('AI が読めませんでした', 'subtle') : ''].join('');
  return `<div class="mailrow${cat === 'action' ? ' action' : ''}${open ? ' open' : ''}" style="--c:var(--${color})">`
    + `<button class="plain" data-act="toggleMail" data-id="${esc(m.id)}" aria-expanded="${open}"><div class="top"><span class="ic">${icon(MailCategory.icon(cat))}</span><div class="body">`
    + `<div class="subj">${m.unread ? `<b>${esc(m.subject)}</b>` : `<span class="s">${esc(m.subject)}</span>`}<span class="small">${Fmt.md(m.date)}</span></div>`
    + `<div class="row" style="gap:6px"><span class="small">${esc(m.from)}</span>${chips}</div>`
    + (a?.summary ? `<div class="aisum">${icon('sparkles')}${esc(a.summary)}</div>` : open ? '' : `<div class="snip">${esc(m.snippet)}</div>`)
    + (a?.todo ? `<div class="aitodo">${icon('checklist')}${esc(a.todo)}</div>` : '')
    + `</div><span class="fold">${icon('down')}</span></div></button>`
    + (open ? `<div class="more"><div class="snip">${esc(m.snippet)}</div><div class="why">分類：${esc(MailCategory.label(cat))}（AI が本文を読んで付けました。まちがえることがあります）</div>`
      + `<div class="row" style="margin-top:6px">${btn('Gmailで開く', 'openExternal', { url: gmailURL(S, m) })}</div></div>` : '')
    + '</div>';
}

/** AI を使えないとき：メール・今日のタスクの代わりに、lisorizon-winX を入れてもらう案内 */
function aiInvite(what) {
  const ai = S.ai, t = ai?.task;
  let body = `<div class="small">${esc(what)}は、この PC の中で動く AI（lisorizon-winX）が読んで作ります。lisorizon-winX と返答用のモデルを入れると使えます（無料。問題やメールは PC の外に出ません）。</div>`;
  if (t && !t.error) {
    body += statusMsg('loading', t.kind === 'install' ? 'lisorizon-winX を入れています…' : t.kind === 'pull' ? `モデル ${t.model ?? ''} をダウンロードしています…（${t.percent ?? 0}%）` : 'lisorizon-winX を起こしています…');
  } else {
    body += `<div class="row">${btn(icon('plus') + 'lisorizon-winX を入れて使えるようにする', 'aiEnableSetup', {}, 'primary')}${btn('くわしく（設定）', 'go', { s: 'settings', tab: 'ai' })}</div>`;
    if (t?.error) body += statusMsg('error', t.error);
  }
  return card({ title: `${what}（AI）`, ic: 'sparkles', body });
}

/** 今日のタスク：順番はアプリが決め（TodayPlan）、AI がひとこと添える */
function todayCard() {
  const now = Date.now();
  if (S.moodle.state === 'loading') return card({ title: '今日の優先タスク', ic: 'sparkles', body: statusMsg('loading', 'Moodleから読み込み中…') });
  const items = TodayPlan.pick(todos(S, false, now, { thisWeek: true }), now);
  const t = S.today ?? {};
  const fresh = t.key === TodayPlan.key(items, now);
  const slots = TodayPlan.slots(S.campus.value?.timetable, S.prefs.periodTimes, now);
  let body = '';
  if (!items.length) body += statusMsg('info', '今日やるとよいことは見つかっていません。ゆっくり休んでね。');
  else {
    body += '<div class="small">急ぐ順に並べています（期限切れ・24 時間以内 → 3 日以内 → もう出せるもの → そのほか）。</div>';
    if (fresh && t.summary) body += `<div class="todaysum">${icon('sparkles')}<span>${esc(t.summary)}</span></div>`;
    else if (t.loading || !fresh) body += `<div class="small"><span class="spin"></span> AI がひとことを考えています…</div>`;
    if (slots.length) body += `<div class="small">${icon('clock')} 今日の空き時間：${slots.map(x => `${Fmt.hm(x.start)}〜${Fmt.hm(x.end)}`).join('、')}</div>`;
    body += items.map((x, i) => todoRow(x, fresh ? t.tips?.[x.id] : null, i + 1)).join('');
    if (t.error && fresh) body += `<div class="small">AI のひとことを作れませんでした（${esc(t.error)}）。順番はアプリが決めています。</div>`;
  }
  body += `<div class="row">${btn(icon('refresh') + 'ひとことを作り直す', 'remakeToday', {}, 'soft', t.loading ? ' disabled' : '')}</div>`;
  return card({ title: '今日の優先タスク', ic: 'sparkles', tour: 'today', trail: `${items.length}件`, tinted: items.some(x => x.tier <= 1), body });
}

// MARK: - 出席登録（出席キーワード登録のサイト。main/attendance.js）

/** 授業一覧の 1 行が申告済みか（attendance.js の isDone と同じ） */
const attendanceDone = r => /済/.test(String(r?.status ?? ''));

function attendanceCard() {
  const a = S.attendance ?? { status: 'idle', rows: [] };
  const url = S.config.campusSquare.attendance;
  let body = '';
  if (a.status === 'loading') body += statusMsg('loading', '出席のサイトで確かめています…');
  else if (a.status === 'notConfigured') body += statusMsg('notConfigured', a.message, { settings: true });
  else if (a.status === 'failed') body += statusMsg('error', a.message);
  const rows = a.rows ?? [];
  if (rows.length) {
    body += rows.map(r => {
      const done = attendanceDone(r);
      const name = Timetable.split(r.name).title || r.name;
      return `<div class="attrow${done ? ' done' : ''}"><div class="when">${esc(r.when)}</div><div class="name">${esc(name)}</div>`
        + (done ? chip(r.status || '申告済', 'ok', 'check')
          : r.args ? btn(icon('check') + '出席を登録', 'openAttendance', { args: JSON.stringify(r.args) }, 'primary')
            : chip(r.status || '未申告', 'warn'))
        + '</div>';
    }).join('');
  } else if (a.status === 'loaded') {
    body += statusMsg('info', '今日、出席を申告する授業はありません（授業の時間になると出てきます）。');
  } else if (a.status === 'idle') {
    body += `<div class="small">授業の時間になると、出席のサイトで申告済みかどうかを確かめます。「出席を登録」を押すと、ログインと授業の選択はアプリが行い、番号は開いた画面で選びます。</div>`;
  }
  if (a.checkedAt) body += `<div class="small">${icon('clock')} ${Fmt.hm(a.checkedAt)} に確かめました</div>`;
  body += `<div class="row">${btn(icon('refresh') + '出席の状況を確かめる', 'checkAttendance', {}, 'soft', a.status === 'loading' ? ' disabled' : '')}`
    + `${url ? btn('出席のページを開く', 'openCampus', { url }) : ''}</div>`;
  const open = rows.filter(r => !attendanceDone(r) && r.args).length;
  return card({ title: '出席登録', ic: 'check', trail: rows.length ? (open ? `未申告 ${open}件` : 'すべて申告済') : null, tinted: open > 0, body, tour: 'attendance' });
}

// MARK: - ホーム

function greeting() {
  const h = new Date().getHours();
  return h >= 4 && h < 11 ? 'おはようございます' : h >= 11 && h < 17 ? 'こんにちは' : 'こんばんは';
}

function homeView() {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const hero = ART[dark ? 'hero_night' : 'hero_day'];
  const now = Date.now();
  let html = `<div class="hero">${hero ? `<img src="${hero}" alt="">` : ''}<div class="over"><div class="t">`
    + `<div class="greet">${greeting()}</div><div class="date">${Fmt.mdwLong(now)}</div><div class="uni">${esc(S.config.universityName)}</div></div>`
    + `${refreshButton(true)}</div></div>`;
  html += sampleBanner();

  let left = '', right = '', todo = '';
  // AI を使う人向け：今日のタスク（AI が無い人への案内は、いちばん下に置く）
  if (S.prefs.showToday && S.aiReady) left += todayCard();

  // 出席登録：今日の授業があるとき（授業一覧を読んだあとは、その結果があるとき）
  if (S.prefs.showAttendance) {
    const tt = S.campus.value?.timetable;
    const hasClass = tt ? Timetable.classes(tt, Timetable.dayChar(now)).length > 0 : false;
    if (hasClass || (S.attendance?.rows ?? []).length || S.attendance?.status === 'loading') left += attendanceCard();
  }

  if (S.prefs.showTodayClasses) {
    const day = Timetable.dayChar(now);
    left += card({
      title: '今日の授業', ic: 'clock', trail: `${day}曜日`,
      body: stateContent(S.campus, 'campus', snap => {
        if (!snap.timetable) return statusMsg('info', '時間割を読み取れていません。Campus Squareのページで確認してください。');
        const today = Timetable.classes(snap.timetable, day);
        return today.length ? today.map(c => classCell(c.period, c.text, day)).join('') : statusMsg('info', '今日の授業はありません。ゆっくり休んでね。');
      }) + `<div class="row">${btn('Campus Squareの時間割へ', 'openCampus', { url: S.config.campusSquare.timetable })}</div>`,
    });
  }

  if (S.prefs.showDeadlines) {
    if (S.moodle.state === 'loading' && todos(S).length === 0) {
      todo += card({ title: 'やること（まだできていないこと）', ic: 'checklist', body: statusMsg('loading', 'Moodleから読み込み中…') });
    } else {
      todo += todoCard(6, { thisWeek: true });
      if (S.moodle.state === 'failed') todo += statusMsg('error', 'Moodle：' + S.moodle.message, { retry: true, loginService: 'moodle' });
      if (S.moodle.state === 'notConfigured') todo += statusMsg('notConfigured', 'Moodle：' + S.moodle.message, { settings: true, loginService: 'moodle' });
    }
  }

  if (S.prefs.showNotices) {
    let body = '';
    const m = S.moodle.value;
    const activeNotices = m ? m.notices.filter(n => !SubmissionStatus.isDone(n.status)) : [];
    if (activeNotices.length) {
      body += `<div class="sub">Moodleの通知${m.unreadCount > 0 ? chip(`未読 ${m.unreadCount}`) : ''}</div>`;
      body += activeNotices.slice(0, 3).map(n => `<button class="plain" data-act="openMoodle" data-url="${esc(n.url ?? '')}" data-fallback="notifications">${noticeLine(n.subject, n.read)}</button>`).join('');
    }
    body += stateContent(S.campus, 'campus', snap => {
      const lines = snap.portlets.flatMap(p => p.lines);
      const important = lines.filter(Importance.is);
      const ct = snap.cancellations;
      const cancelRows = (ct?.rows ?? []).map(r => (ChangeList.is(ct) ? ChangeList.line(r) : r.filter(Boolean).join(' ')));
      if (!important.length && !cancelRows.length && !snap.portlets.length) return statusMsg('info', '新しいお知らせは見つかりませんでした。');
      let h = '<div class="sub">Campus Square</div>';
      h += [...cancelRows.slice(0, 3), ...important.slice(0, 5)].map(l => noticeLine(l)).join('');
      if (!important.length && !cancelRows.length) h += lines.slice(0, 4).map(l => noticeLine(l)).join('');
      return h + `<div class="row">${btn('Campus Squareのお知らせを見る', 'go', { s: 'campusSquare', mode: 'summary' })}</div>`;
    });
    right += card({ title: '大学からのお知らせ', ic: 'megaphone', body });
  }

  if (S.prefs.showMail && S.aiReady) {
    right += card({
      title: '大学メール', ic: 'mail', trail: S.mail.value ? `未読 ${S.mail.value.unreadCount}` : null,
      body: stateContent(S.mail, null, snap => {
        const school = snap.messages.filter(x => x.isFromSchool && (x.unread || ['action', 'classChange'].includes(x.ai?.category)));
        const h = school.length ? '<div class="sub">学校から届いていること</div>' + school.slice(0, 4).map(mailRow).join('')
          : statusMsg('info', '大学からの未読・要対応メールはありません。');
        return h + `<div class="row">${btn('メールをすべて見る', 'go', { s: 'mail' })}</div>`;
      }),
    });
  }
  if (S.prefs.showToday && !S.aiReady) right += aiInvite('今日のタスク・メールの整理');
  // 左の列に出すものが無いときは、「やること」を左へ移す（広い窓で左だけ空くのを防ぐ）
  html += left ? columns(left, todo + right) : columns(todo, right);
  if (S.lastUpdated) html += `<div class="small center">最終更新 ${Fmt.hm(S.lastUpdated)}</div>`;
  return html;
}

// MARK: - カレンダー

function calendarView() {
  const m = V.calMonth;
  const key = monthKey(m);
  const first = new Date(m.getFullYear(), m.getMonth(), 1);
  const count = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
  const cells = Array(first.getDay()).fill(null);
  for (let d = 1; d <= count; d++) cells.push(new Date(m.getFullYear(), m.getMonth(), d).getTime());
  while (cells.length % 7) cells.push(null);

  let grid = ['日', '月', '火', '水', '木', '金', '土'].map((d, i) => `<div class="wd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}">${d}</div>`).join('');
  for (const day of cells) {
    if (day == null) { grid += '<div></div>'; continue; }
    const list = calendarItems(S, day);
    const kinds = new Set(list.map(i => i.kind));
    const today = sameDay(day, Date.now()), sel = sameDay(day, V.calSelected);
    grid += `<button class="day${today ? ' today' : ''}${sel ? ' sel' : ''}" data-act="calSelect" data-t="${day}" aria-label="${Fmt.mdwLong(day)}、${list.length ? `${list.length}件` : '予定なし'}"${sel ? ' aria-current="date"' : ''}><span class="n">${new Date(day).getDate()}</span><span class="dots">`
      + (kinds.has('classSession') ? DOT('accent2') : '') + (kinds.has('moodleEvent') ? DOT('mint') : '')
      + (kinds.has('deadline') ? DOT('alert') : '') + (kinds.has('mail') ? DOT('blush') : '') + '</span></button>';
  }
  const loadingMonth = S.monthLoading.includes(key);
  const err = S.monthErrors[key];
  let html = pageTitle('カレンダー', '授業・課題・予定');
  const month = card({
    body: `<div class="cal-head">${btn(icon('left'), 'calShift', { n: -1 }, 'soft', ' title="前の月" aria-label="前の月"')}<div class="m"><b>${Fmt.ym(m)}</b>`
      + `${loadingMonth ? '<span class="tiny">Moodleの予定を読み込み中…</span>' : ''}</div>${btn('今日', 'calToday')}${btn(icon('right'), 'calShift', { n: 1 }, 'soft', ' title="次の月" aria-label="次の月"')}</div>`
      + `<div class="cal-grid">${grid}</div>`
      + `<div class="legend"><span>${DOT('accent2')}授業</span><span>${DOT('mint')}予定</span><span>${DOT('alert')}締切</span>${S.aiReady ? `<span>${DOT('blush')}メール</span>` : ''}</div>`
      + (err ? statusMsg('error', `Moodleの予定を読み込めませんでした：${err}`, { retry: true }) : '')
      + toggle('毎週の時間割をカレンダーに表示する（祝日・休暇は反映されません）', 'showTimetableInCalendar', { small: true }),
  });
  const items = calendarItems(S, V.calSelected);
  const detail = card({
    title: Fmt.mdwLong(V.calSelected), ic: 'timeline', trail: items.length ? `${items.length}件` : null,
    body: items.length ? items.map(calRow).join('') : statusMsg('info', '予定はありません。'),
  });
  return html + columns(month, detail);
}

function calRow(item) {
  const color = { classSession: 'accent2', moodleEvent: 'mint', deadline: 'alert', mail: 'blush' }[item.kind];
  const lbl = item.kind === 'classSession' ? (item.periodLabel ?? '授業') : item.allDay ? '終日' : Fmt.hm(item.start);
  const tags = (item.kind === 'deadline' ? chip('締切', 'alert') : '') + (item.kind === 'mail' ? chip('メールの期限') : '')
    + (item.title.includes('休講') ? chip('休講', 'alert') : '');
  const act = item.kind === 'mail' ? `data-act="openExternal" data-url="${esc(item.url ?? '')}"` : item.kind === 'classSession' ? `data-act="openCampus" data-url="${esc(S.config.campusSquare.timetable)}"`
      : `data-act="openMoodle" data-url="${esc(item.url ?? '')}"`;
  return `<button class="plain" ${act}><div class="calrow" style="--c:var(--${color})"><span class="lbl">${esc(lbl)}</span><span class="bar"></span>`
    + `<div class="body"><div class="ttl">${esc(item.title)}${tags}</div>${item.course ? `<div class="small">${esc(item.course)}</div>` : ''}`
    + `${item.location ? `<div class="small">${icon('pin')} ${esc(item.location)}</div>` : ''}</div></div></button>`;
}

// MARK: - Moodle

function moodleView() {
  const c = S.config;
  let html = pageTitle('Moodle', 'コース・課題・教材') + sampleBanner();
  let left = '', right = '';
  left += card({
    title: '課題・締切', ic: 'flag', trail: `過去7日〜${S.prefs.deadlineWindowDays}日後`,
    body: stateContent(S.moodle, 'moodle', snap => {
      const open = snap.deadlines.filter(d => !SubmissionStatus.isDone(d.status));
      const done = snap.deadlines.filter(d => SubmissionStatus.isDone(d.status));
      // コースのページで見つけた、締切の書かれていないフォーム。今の回のものは一覧に、前の回のものは折りたたむ
      const forms = snap.forms ?? [];
      const recent = forms.filter(f => f.recent && !SubmissionStatus.isDone(f.status));
      const older = forms.filter(f => !f.recent && !SubmissionStatus.isDone(f.status));
      const doneForms = forms.filter(f => SubmissionStatus.isDone(f.status));
      let h = open.length || recent.length ? open.map(deadlineRow).join('') + recent.map(formRow).join('')
        : statusMsg('info', '提出が必要な課題はありません。');
      if (older.length) h += fold('前の回などの、締切の書かれていないフォーム', `前の回などの、締切の書かれていないフォーム（${older.length}件）`, `${older.map(formRow).join('')}`);
      if (done.length || doneForms.length) h += fold('提出済み・回答済み', `提出済み・回答済み（${done.length + doneForms.length}件）`, `${done.map(deadlineRow).join('')}${doneForms.map(formRow).join('')}`);
      if (snap.formsLoading) h += '<div class="small">コースのページにある Google フォームなどを確認しています…</div>';
      return h + warnings(snap.warnings);
    }),
  });
  const snap = S.moodle.value;
  if (snap && snap.notices.length) {
    const row = n => `<button class="plain" data-act="openMoodle" data-url="${esc(n.url ?? '')}" data-fallback="notifications">`
      + `<div class="row" style="flex-wrap:nowrap;align-items:flex-start"><div style="flex:1">${noticeLine(n.subject, n.read)}</div><span class="small">${Fmt.md(n.time)}</span></div></button>`;
    // 提出済み・回答済みの課題についての通知（「提出期限 …」など）は、一覧から外して下にまとめる
    const active = snap.notices.filter(n => !SubmissionStatus.isDone(n.status));
    const done = snap.notices.filter(n => SubmissionStatus.isDone(n.status));
    left += card({
      title: '通知', ic: 'bell', trail: snap.unreadCount > 0 ? `未読 ${snap.unreadCount}` : null,
      body: (active.length ? active.slice(0, 10).map(row).join('') : statusMsg('info', '提出が必要な課題の通知はありません。'))
        + (done.length ? fold('提出済み・回答済みの課題の通知', `提出済み・回答済みの課題の通知（${done.length}件）`, `${done.map(row).join('')}`) : ''),
    });
  }
  // もう受けていないコースは「非表示」で一覧から外せる（下の「非表示にしたコース」から戻せる）
  const hiddenIDs = new Set(S.hiddenCourses ?? []);
  const courseRow = (co, hidden) => `<div class="courserow${hidden ? ' hidden' : ''}">`
    + `<button class="plain" data-act="openMoodle" data-url="${esc(co.url ?? '')}">`
    + `<div class="course"><div class="n"><span style="flex:1">${esc(co.fullName)}</span><span class="small">${icon('right')}</span></div>`
    + `${co.category ? `<div class="small">${esc(co.category)}</div>` : ''}`
    + `${!hidden && co.progress != null ? `<div class="row" style="flex-wrap:nowrap"><div class="softbar"><i style="width:${Math.min(100, Math.max(0, co.progress))}%"></i></div><span class="tiny">${Math.floor(co.progress)}%</span></div>` : ''}`
    + '</div></button>'
    + (hidden ? btn(icon('eye') + '戻す', 'showCourse', { id: co.id })
      : `<button class="hidebtn" data-act="hideCourse" data-id="${co.id}" title="このコースを一覧から外す（あとで戻せます）">${icon('eyeOff')}<span>非表示</span></button>`)
    + '</div>';
  right += card({
    title: 'コース（教材）', ic: 'books',
    body: stateContent(S.moodle, 'moodle', s => {
      if (!s.courses.length) return statusMsg('info', '受講中のコースはありません。');
      const shown = s.courses.filter(co => !hiddenIDs.has(co.id));
      const hidden = s.courses.filter(co => hiddenIDs.has(co.id));
      let h = shown.length ? shown.map(co => courseRow(co, false)).join('')
        : statusMsg('info', 'すべてのコースを非表示にしています。下の「非表示にしたコース」から戻せます。');
      if (hidden.length) h += fold('非表示にしたコース', `非表示にしたコース（${hidden.length}件）`, `${hidden.map(co => courseRow(co, true)).join('')}`);
      else h += '<div class="small">もう受けていないコースは、右の「非表示」で一覧から外せます（あとで戻せます）。</div>';
      return h;
    }),
  });
  const base = String(c.moodleBaseURL).replace(/\/+$/, '');
  right += card({
    title: 'Moodleのページ', ic: 'compass',
    body: linkRow('ダッシュボード', 'grid', 'openMoodle', { url: base + '/my/' })
      + linkRow('マイコース', 'books', 'openMoodle', { url: base + '/my/courses.php' })
      + linkRow('今後の予定（カレンダー）', 'calendar', 'openMoodle', { url: base + '/calendar/view.php?view=upcoming' })
      + linkRow('通知一覧', 'bell', 'openMoodle', { url: base + '/message/output/popup/notifications.php' }),
  });
  return html + columns(left, right);
}

// MARK: - Campus Square

function campusView() {
  const cs = S.config.campusSquare;
  let html = pageTitle('Campus Square', '時間割・休講・お知らせ') + sampleBanner();
  let left = '', right = '';
  left += card({
    title: '時間割', ic: 'table',
    body: stateContent(S.campus, 'campus', snap => {
      let h;
      if (snap.timetable) {
        const tt = snap.timetable;
        if (!tt.days.includes(V.campusDay)) V.campusDay = tt.days[0];
        h = `<div class="seg full">${tt.days.map(d => `<button class="${d === V.campusDay ? 'on' : ''}" data-act="campusDay" data-d="${esc(d)}">${esc(d)}</button>`).join('')}</div>`;
        const list = Timetable.classes(tt, V.campusDay);
        h += list.length ? list.map(x => classCell(x.period, x.text, V.campusDay)).join('') : statusMsg('info', `${V.campusDay}曜日の授業はありません。`);
      } else {
        h = statusMsg('info', '時間割の表を見つけられませんでした。「ブラウザ」で時間割のページを開き、右上の「…」から「このページを時間割に設定」を選んでください。');
      }
      return h + warnings(snap.warnings);
    }),
  });
  const t = S.campus.value?.cancellations;
  if (ChangeList.is(t) && t.rows.length) {
    // 一覧形式で読んだ休講・補講・教室変更：日付ごとの1回だけの変更だと分かるように書く
    const kindColor = k => (k === '休講' ? 'alert' : k === '補講' ? 'accent' : 'warn');
    left += card({
      title: '休講・補講・教室変更', ic: 'bubble', tinted: true,
      body: `<div class="small">${esc(ChangeList.note)}</div>`
        + t.rows.slice(0, 30).map(([date, period, code, course, kind, room]) => `<div class="tablerow${kind === '休講' ? ' important' : ''}">`
          + `<div class="row" style="flex-wrap:nowrap"><b style="flex:1">${esc(date)} ${esc(period)}</b>${chip(kind || '変更', kindColor(kind))}</div>`
          + `<div>${esc(ChangeList.course(course))}${code ? ` <span class="tiny">${esc(code)}</span>` : ''}</div>`
          + `<div class="small">${esc(ChangeList.detail(kind, room))}</div></div>`).join(''),
    });
  } else if (t && t.rows.length) {
    left += card({
      title: t.title || '休講・補講', ic: 'bubble', tinted: true,
      body: t.rows.slice(0, 30).map(row => `<div class="tablerow${Importance.is(row.join(' ')) ? ' important' : ''}">`
        + row.map((v, i) => (v ? `<div><span class="k">${esc(t.header[i] ?? '')}</span><span>${esc(v)}</span></div>` : '')).join('') + '</div>').join(''),
    });
  }
  for (const p of S.campus.value?.portlets ?? []) {
    const open = V.portletOpen.has(p.title);
    right += card({
      title: p.title, ic: 'megaphone', tinted: p.lines.some(Importance.is),
      body: p.lines.slice(0, open ? 40 : 6).map(l => noticeLine(l)).join('')
        + `<div class="row">${p.lines.length > 6 ? btn(open ? '閉じる' : `もっと見る（${p.lines.length}行）`, 'portlet', { t: p.title }) : ''}`
        + `${btn('ポータルで開く', 'openCampus', { url: cs.portal })}</div>`,
    });
  }
  const att = validURL(cs.attendance);
  right += card({
    title: 'Campus Squareのページ', ic: 'compass',
    body: linkRow('ポータル（トップ）', 'home', 'openCampus', { url: cs.portal })
      + linkRow('時間割・履修', 'table', 'openCampus', { url: cs.timetable })
      + linkRow('休講・補講・教室変更', 'bubble', 'openCampus', { url: cs.cancellations })
      + linkRow('成績', 'chart', 'openCampus', { url: cs.grades })
      + linkRow('シラバス', 'textbook', 'openCampus', { url: cs.syllabus })
      + linkRow('出席キーワード登録', 'check', 'openCampus', { url: cs.attendance }, att?.hostname),
  });
  return html + columns(left, right);
}

// MARK: - メール（AI を使えるときだけ）

function mailView() {
  let html = pageTitle('メール', '大学のGmailを AI が読んで整理') + sampleBanner();
  if (!S.aiReady) return html + aiInvite('メールの整理');
  const w = S.smartWork ?? {};
  if (w.running) html += statusMsg('loading', `AI がメールを読んでいます…（のこり ${w.pending}通）`);
  else if (w.error) html += statusMsg('error', `AI がメールを読めませんでした：${w.error}`, { retry: true });
  const guide = card({
    title: 'Gmailとの連携', ic: 'envBadge',
    body: statusMsg('notConfigured', S.mail.message ?? '')
      + '<div class="small">大学メールは Google Workspace（Gmail）です。Google公式のログイン（ブラウザ）で読み取り専用の許可を出すと、メールを取得し、AI が内容ごとに整理します。</div>'
      + `<div class="row">${btn('設定を開く', 'go', { s: 'settings', tab: 'ai' }, 'primary')}${btn('Gmailを開く', 'openExternal', { url: S.config.mail.webURL })}</div>`,
  });
  if (S.mail.state === 'notConfigured') return html + guide;
  html += stateContent(S.mail, null, snap => {
    const school = snap.messages.filter(m => m.isFromSchool);
    const counts = {};
    for (const m of snap.messages) if (m.ai?.category) counts[m.ai.category] = (counts[m.ai.category] ?? 0) + 1;
    const overdueN = snap.messages.filter(m => m.ai?.overdue).length;
    const stat = (v, l, c) => `<div style="--c:var(--${c ?? 'accent'})"><b>${v}</b><span class="small">${l}</span></div>`;
    const chipBtn = (c, l, n) => `<button class="${V.mailFilter === c ? 'on' : ''}" data-act="mailFilter" data-c="${c ?? ''}" style="--c:var(--${c === 'action' ? 'alert' : 'accent'})">${esc(l)} ${n}</button>`;
    let h = card({
      title: '学校から届いていること', ic: 'sparkles', trail: snap.email,
      body: `<div class="stats">${stat(school.length, '大学から')}${stat(school.filter(m => m.unread).length, 'うち未読')}`
        + `${stat(counts.action ?? 0, '要対応', counts.action ? 'alert' : null)}${stat(overdueN, '督促・未完了', overdueN ? 'alert' : null)}</div>`
        + `<div class="chips">${chipBtn(null, 'すべて', snap.messages.length)}${MailCategory.all.filter(c => counts[c]).map(c => chipBtn(c, MailCategory.label(c), counts[c])).join('')}</div>`,
    });
    const mailTodos = todos(S).filter(t => t.source === 'mail');
    h += card({
      title: 'メールで見つけたやること', ic: 'checklist', trail: `${mailTodos.length}件`,
      body: mailTodos.length ? mailTodos.map(t => todoRow(t)).join('') : statusMsg('info', 'メールで見つけたやることはありません。'),
    });
    const left = h;
    const items = snap.messages.filter(m => (!V.mailFilter || m.ai?.category === V.mailFilter) && (!V.schoolOnly || m.isFromSchool || m.ai?.category === 'moodle'));
    return columns(left, card({
      title: V.mailFilter ? MailCategory.label(V.mailFilter) : 'メール一覧', ic: V.mailFilter ? MailCategory.icon(V.mailFilter) : 'tray', trail: `${items.length}通`,
      body: toggle('大学・Moodleからのメールだけ', 'schoolOnly', { view: true })
        + (items.length ? items.slice(0, 80).map(mailRow).join('') : statusMsg('info', '該当するメールはありません。'))
        + `<div class="tiny">検索条件：${esc(S.config.mail.searchQuery)}</div>`,
    }));
  });
  return html;
}

// MARK: - 設定

function field(title, cfgKey, { isURL = true, placeholder } = {}) {
  const k = 'cfg:' + cfgKey;
  const value = k in V.inputs ? V.inputs[k] : cfgKey.split('.').reduce((o, x) => o?.[x], S.config) ?? '';
  let note = '';
  if (isURL) {
    const u = validURL(value);
    if (!u) note = '<div class="err">https:// で始まる正しいURLを入力してください</div>';
    else if (isPlaceholder(u)) note = '<div class="warnmsg">仮の値です。大学の公式URLに置き換えてください。</div>';
  }
  return `<div class="field"><label>${esc(title)}</label><input class="input" data-keep="${k}" data-config="${esc(cfgKey)}" value="${esc(value)}" `
    + `placeholder="${esc(placeholder ?? (isURL ? 'https://…' : ''))}" spellcheck="false" autocomplete="off">${note}</div>`;
}

function credentialEditor(service, title) {
  const saved = S.savedUsername[service];
  const u = `cred:${service}:u`, p = `cred:${service}:p`;
  return `<div style="display:flex;flex-direction:column;gap:8px"><div class="row"><span class="sub" style="flex:1">${esc(title)}</span>`
    + (saved ? chip(`保存済み：${saved}`, 'ok', 'checkSeal') + btn('削除', 'delCred', { s: service }) : chip('未保存', 'subtle')) + '</div>'
    + `<input class="input" data-keep="${u}" value="${esc(V.inputs[u] ?? '')}" placeholder="学籍番号（ユーザー名）" autocomplete="off" spellcheck="false">`
    + `<input class="input" type="password" data-keep="${p}" data-enter="saveCred" data-s="${service}" value="${esc(V.inputs[p] ?? '')}" placeholder="パスワード" autocomplete="off">`
    + `<div class="row">${btn('暗号化して保存', 'saveCred', { s: service }, 'primary', !(V.inputs[u] && V.inputs[p]) ? ' disabled' : '')}`
    + `${V.errors[service] ? `<span class="err">${esc(V.errors[service])}</span>` : ''}</div></div>`;
}

function settingsView() {
  const pr = S.prefs;
  let html = pageTitle('設定', 'ログイン・表示・AI・アプリ');
  const guide = card({
    title: '使い方の案内', ic: 'compass',
    body: `<div class="small">はじめて使うときの案内（押しながら使い方を覚えられます）を、もう一度見られます。新しい版が出たときは、増えた機能を紹介します。</div>`
      + toggle('新しい版で増えた機能を紹介する', 'showWhatsNew')
      + `<div class="row">${btn(icon('compass') + '使い方の案内をもう一度見る', 'tourStart', {}, 'primary')}</div>`,
  });
  const login = card({
    title: 'ログイン情報', ic: 'userKey', tour: 'login',
    body: credentialEditor('moodle', pr.sameCredentials ? 'Moodle / Campus Square 共通' : 'Moodle')
      + toggle('Campus Squareも同じID・パスワードを使う', 'sameCredentials')
      + (pr.sameCredentials ? '' : '<hr>' + credentialEditor('campus', 'Campus Square'))
      + `<div class="small">ID・パスワードはこのPCにだけ、Windowsのユーザーアカウントに結びついた暗号化（DPAPI）で保存されます。`
      + `使うのは、設定した大学の公式ログインページ（${esc(S.config.trustedDomain)}）の入力欄に入れるときだけです。</div>`
      + (S.encryptionAvailable ? '' : statusMsg('error', 'このPCでは暗号化した保存が使えないため、ID・パスワードを保存できません。')),
  });
  const behave = card({
    title: 'ログインの動き', ic: 'wand',
    body: toggle('自動でログインする', 'autoLogin') + toggle('大学のページに鈴テーマの配色を重ねる', 'themeOfficialPages')
      + `<div class="row">${btn('ログイン状態を消去（ログアウト）', 'clearSessions', {}, 'danger')}</div>`,
  });
  const urls = card({
    title: '大学・URL', ic: 'building',
    body: field('大学名', 'universityName', { isURL: false }) + field('大学のドメイン（自動入力・アプリ内表示を許可）', 'trustedDomain', { isURL: false })
      + field('Moodle', 'moodleBaseURL') + field('Campus Square ログイン', 'campusSquare.login') + field('Campus Square ポータル', 'campusSquare.portal')
      + field('時間割', 'campusSquare.timetable') + field('休講・補講', 'campusSquare.cancellations') + field('成績', 'campusSquare.grades')
      + field('シラバス', 'campusSquare.syllabus') + field('出席管理', 'campusSquare.attendance')
      + '<div class="small">開くページが違う場合は、Campus Squareの「ブラウザ」で正しいページを開き、右上の「…」から設定できます。</div>'
      + `<div class="row">${btn('URLを初期値に戻す', 'resetConfig')}</div>`,
  });
  const sel = (key, opts) => `<select class="input" data-pref-num="${key}">${opts.map(([v, l]) => `<option value="${v}" ${pr[key] === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const home = card({
    title: 'ホームに表示するもの', ic: 'grid',
    body: toggle('今日のタスク（AI）', 'showToday') + toggle('今日の授業', 'showTodayClasses') + toggle('出席登録', 'showAttendance') + toggle('課題・締切', 'showDeadlines') + toggle('お知らせ', 'showNotices') + toggle('大学メール（AI）', 'showMail')
      + `<div class="row"><span style="flex:1">締切の表示期間</span>${sel('deadlineWindowDays', [[7, '7日'], [14, '14日'], [30, '30日']])}</div>`,
  });
  const notify = card({
    title: '通知', ic: 'bell',
    body: toggle('締切の通知', 'notificationsEnabled')
      + `<div class="row"><span style="flex:1">通知のタイミング</span>${sel('notifyHoursBefore', [[1, '1時間前'], [3, '3時間前'], [12, '12時間前'], [24, '24時間前'], [48, '48時間前']])}</div>`
      + `<div class="small">通知はキャンパスハブを起動している間だけ届きます（Windowsの通知センターに出ます）。</div><div class="row">${btn('通知を試す', 'testNotification')}</div>`,
  });
  const other = card({ title: 'その他', ic: 'masks', body: toggle('起動の演出を出す', 'showIntro') + toggle('サンプルデータで表示を確認する', 'useSampleData') });
  const appInfo = card({
    title: 'アプリ', ic: 'sparkles',
    body: `<div class="row"><span style="flex:1">バージョン ${esc(S.appVersion ?? '')}</span>${btn(icon('refresh') + 'アップデートを確認', 'checkUpdate')}</div>`
      + '<div class="small">新しいバージョンが出ると自動でダウンロードし、画面の上に「再起動して更新」が出ます。押さずに終了しても、次に起動したときには更新されています。</div>',
  });
  html += `<div class="seg full">${SETTINGS_TABS.map(([k, t]) => `<button class="${V.settingsTab === k ? 'on' : ''}" data-act="settingsTab" data-k="${k}" aria-pressed="${V.settingsTab === k}">${t}</button>`).join('')}</div>`;
  switch (V.settingsTab) {
    case 'display': return html + home + notify + other;
    case 'ai': return html + aiCard() + gmailSettings();
    case 'app': return html + appInfo + urls + apiCard() + diagnosticsCard();
    default: return html + login + behave + guide;
  }
}

/** AI に聞く（main/assist.js・lisorizon-winX） */
function aiCard() {
  const pr = S.prefs, ai = S.ai;
  let body = toggle('AI に聞くを使う', 'aiEnabled')
    + '<div class="small">わからない問題を、この PC の中で動く AI（lisorizon-winX）に聞けます。画面の範囲を選ぶか、アプリ内ブラウザで開いているページを読みます。'
    + '使うには lisorizon-winX と、この PC のメモリで動く返答用のモデル（画像も読める Gemma 4 を最大 3 つ）のインストールが必要です（下のボタンか「AI に聞く」の窓から入れられます）。'
    + '聞くたびに、そのときの空きメモリで動くいちばん賢いモデルを選び、メモリが足りなければ軽いモデルで聞き直します。'
    + '問題や画面は PC の外に出ません。AI はまちがえることがあります。授業や試験で AI を使ってよいかは、先生の指示に従ってください。</div>';
  if (pr.aiEnabled && ai) {
    const w = ai.winx, t = ai.task;
    const tiers = ai.tiers ?? [], wanted = tiers.filter(x => x.wanted), missing = wanted.filter(x => !x.installed);
    const gb = ts => Math.round(ts.reduce((n, x) => n + x.gb, 0) * 10) / 10;
    let st;
    if (t && !t.error) {
      const what = t.kind === 'install' ? (t.phase === 'install' ? 'lisorizon-winX を入れています…' : `lisorizon-winX をダウンロードしています…（${t.percent ?? 0}%）`)
        : t.kind === 'pull' ? `モデル ${t.model ?? ''} をダウンロードしています…（${t.percent ?? 0}%）` : 'lisorizon-winX を起こしています…';
      st = statusMsg('loading', what);
    } else if (!w.checked) st = statusMsg('loading', 'lisorizon-winX を探しています…');
    else if (!w.installed) {
      st = `<div class="status notConfigured"><span class="ic">${icon('userKey')}</span><div><div class="msg">AI を使うには、lisorizon-winX（この PC の中で動く無料の AI）のインストールをお願いします。`
        + `ボタンを押すと、lisorizon-winX（約 15 MB）と、この PC のメモリで動くモデル ${wanted.map(x => esc(x.title)).join('・')}（合計 約 ${gb(wanted)} GB）を続けて入れます。メモリ 8 GB 以上の PC で動きます。</div>`
        + `<div class="row">${btn(icon('plus') + 'lisorizon-winX を入れて使えるようにする', 'aiSetupAll', {}, 'primary')}${btn('配布ページを開く', 'openExternal', { url: ai.releases })}</div></div></div>`;
    } else if (!w.running) {
      st = `<div class="status info"><span class="ic">${icon('leaf')}</span><div><div class="msg">lisorizon-winX は入っていますが、止まっています（聞くときに自動で起こします）。</div>`
        + `<div class="row">${btn('今すぐ起こす', 'aiStart')}${btn('lisorizon-winX を開く', 'aiOpenWinX')}</div></div></div>`;
    } else {
      st = `<div class="small">${icon('checkCircle')} lisorizon-winX ${esc(w.version ?? '')} が動いています。</div>`;
    }
    // 返答専用の 3 つのモデル
    if (w.installed) {
      st += '<div class="small" style="margin-top:6px"><b>返答に使うモデル</b>（聞くたびに空きメモリで切り替え）</div>' + tiers.map(x => {
        const state = x.installed ? chip(x.loaded ? '読み込み済み' : '入っている', 'ok', 'checkCircle')
          : x.wanted ? chip('まだ入れていない', 'warn') : chip('この PC のメモリでは使わない', 'subtle');
        return `<div class="row"><span style="flex:1">${esc(x.title)}<small class="tiny">（${esc(x.label)}・約 ${x.gb} GB）</small></span>${state}</div>`;
      }).join('');
      if (missing.length && w.running && !(t && !t.error)) st += `<div class="row">${btn(icon('plus') + `足りないモデルを入れる（約 ${gb(missing)} GB）`, 'aiPullModel', {}, 'primary')}</div>`;
    }
    if (t?.error) st += statusMsg('error', t.error);
    const sel = (key, opts) => `<select class="input" style="width:auto" data-pref-str="${key}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${pr[key] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    body += '<hr>' + st
      + `<div class="row"><span style="flex:1">はじめのモード</span>${sel('aiMode', [['answer', '答えだけ'], ['explain', '解き方（答えは隠す）']])}</div>`
      + toggle('よく考えてから答える（正しくなりやすいが、時間がかかる）', 'aiThink')
      + `<div class="small">${esc(ai.shortcut)} を押すと、どの画面からでも範囲を選んで聞けます。`
      + (ai.shortcutOK === false ? '<b style="color:var(--alert)">（ほかのアプリがこのキーを使っているため、登録できませんでした）</b>' : '') + '</div>'
      + `<div class="row">${btn(icon('sparkles') + 'AI に聞くを開く', 'aiOpen', {}, 'primary')}</div>`;
  }
  return card({ title: 'AI に聞く（lisorizon-winX）', ic: 'sparkles', body });
}

/** メール（Gmail）の連携。AI を使えるときだけ設定できる */
function gmailSettings() {
  if (!S.aiReady) {
    return card({ title: 'メール（Gmail）', ic: 'envBadge', body: '<div class="small">大学メールの整理・フォームの回答確認・今日のタスクは、AI（lisorizon-winX）を入れると使えます。上の「AI に聞く」から入れてください。</div>' });
  }
  const g = S.google ?? {};
  const st = g.signedIn ? chip('連携中', 'ok', 'checkSeal') : g.clientReady ? chip('ログイン待ち', 'warn') : chip('未設定', 'subtle');
  let body = `<div class="row"><span class="small" style="flex:1">状態</span>${st}</div>`;
  body += field('大学のメールアドレス（ログイン時の候補）', 'mail.address', { isURL: false });
  if (!g.clientReady || V.googleGuide) {
    body += '<div class="small">① Google Cloud で OAuth クライアント（種類：デスクトップアプリ）を作り、IDとシークレットを入れてください。作り方は README の「メール（Gmail）の連携手順」にあります。</div>'
      + `<input class="input" data-keep="g:id" value="${esc(V.inputs['g:id'] ?? '')}" placeholder="クライアントID（….apps.googleusercontent.com）" spellcheck="false" autocomplete="off">`
      + `<input class="input" type="password" data-keep="g:secret" value="${esc(V.inputs['g:secret'] ?? '')}" placeholder="クライアントシークレット" autocomplete="off">`
      + `<div class="row">${btn('保存', 'saveGoogle', {}, 'primary', !(V.inputs['g:id'] && V.inputs['g:secret']) ? ' disabled' : '')}`
      + `${btn('Google Cloud を開く', 'openExternal', { url: 'https://console.cloud.google.com/apis/credentials' })}${btn('作り方（README）', 'openExternal', { url: 'https://github.com/Lis-louis/shonanschool-status/blob/main/README.ja.md#メールgmailの連携手順' })}</div>`
      + (V.errors.google ? `<div class="err">${esc(V.errors.google)}</div>` : '');
  } else {
    body += `<div class="row" style="flex-wrap:nowrap"><span class="small">クライアントID</span><span class="tiny" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(S.config.mail.googleClientID)}</span>${btn('変更', 'googleGuide')}</div>`;
  }
  body += '<div class="row">' + (g.signedIn ? btn('連携を解除', 'signOutGoogle', {}, 'danger')
    : g.busy ? btn('<span class="spin"></span>ブラウザでログインしてください…', 'cancelGoogle', {}, 'primary') + btn('やめる', 'cancelGoogle')
      : btn('② Googleでログイン', 'signInGoogle', {}, 'primary', g.clientReady ? '' : ' disabled')) + '</div>';
  body += field('取得するメールの条件（Gmailの検索と同じ書き方）', 'mail.searchQuery', { isURL: false });
  body += '<div class="small">読み取り専用（gmail.readonly）です。大学・Moodle からのメールは、AI（lisorizon-winX）が本文を読んで「何のメールか・すること・期限」をまとめます。'
    + 'Google フォームの「回答のコピー」メールで、フォームの課題を「回答済み」にします。本文と AI の結果はこの PC のメモリの中だけで使い、保存しません。'
    + 'ログインはGoogleの公式ページ（既定のブラウザ）で行い、アプリはGoogleのパスワードを扱いません。</div>';
  return card({ title: 'メール（Gmail）', ic: 'envBadge', body });
}

/** 外のアプリ向けの API（main/api.js）。鍵は作ったときに一度だけ見せる */
function apiCard() {
  const pr = S.prefs, api = S.api ?? { tokens: [] };
  const state = api.error ? statusMsg('error', api.error)
    : api.running ? `<div class="small">動いています：${api.running.lan ? 'この PC と、同じ Wi-Fi の中の端末' : 'この PC の中だけ'}（http://${api.running.lan ? 'この PC のアドレス' : '127.0.0.1'}:${api.running.port}/v1/）</div>` : '';
  const day = t => (t ? new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'まだ');
  const tokens = api.tokens.map(t => `<div class="row"><span class="ic">${icon('key')}</span><span style="flex:1">${esc(t.name)}<small class="tiny"> 作った日 ${esc(day(t.created))}・最後に使った ${esc(day(t.lastUsed))}</small></span>`
    + `${btn('取り消す', 'revokeApi', { id: t.id, name: t.name }, 'danger')}</div>`).join('');
  const shown = V.apiShown ? `<div class="apikey"><div class="small"><b>「${esc(V.apiShown.name)}」の鍵</b>（この画面を離れると、もう見られません）</div>`
    + `<div class="apikey-token">${esc(V.apiShown.token)}</div><div class="row">${btn(icon('copy') + '写す', 'copyApi')}${btn('閉じる', 'hideApi')}</div></div>` : '';
  const periods = Object.keys(pr.periodTimes ?? {}).map(n => `<div class="row"><span style="width:44px">${esc(n)} 限</span>`
    + `<input class="input" style="width:140px" data-period="${esc(n)}" value="${esc(pr.periodTimes[n] ?? '')}" placeholder="09:00-10:30"></div>`).join('');
  return card({
    title: '外のアプリとつなぐ（API）', ic: 'globe',
    body: toggle('API を使う', 'apiEnabled') + toggle('同じ Wi-Fi の中のほかの端末からも使えるようにする', 'apiLAN', { disabled: !pr.apiEnabled })
      + `<div class="row"><span style="flex:1">ポート</span><input class="input" style="width:100px" type="number" min="1024" max="65535" data-pref-num="apiPort" value="${esc(pr.apiPort)}" ${pr.apiEnabled ? '' : 'disabled'}></div>`
      + state
      + '<div class="small">同じ PC（広げても同じ Wi-Fi の中）のアプリが、キャンパスハブの読んだ時間割・課題・休講・お知らせを読めるようにします。'
      + 'インターネットからは届きません。使うには下で作る「鍵」が要ります。ID・パスワードは渡しません。使い方は API.md にあります。</div><hr>'
      + '<div class="small"><b>鍵</b></div>' + tokens
      + `<div class="row"><input class="input" style="flex:1" data-keep="apiName" placeholder="つなぐアプリの名前（例：personal-suzu）" value="${esc(V.inputs.apiName ?? '')}">${btn('鍵を作る', 'issueApi')}</div>`
      + shown + '<hr><div class="small"><b>時限の時刻</b>（時間割に時刻が書かれていないとき、API で使います）</div>' + periods,
  });
}

function diagnosticsCard() {
  const list = S.diagnostics.slice(V.diagAll ? -200 : -25);
  return card({
    title: '接続の診断', ic: 'stethoscope', trail: `${S.diagnostics.length}件`,
    body: '<div class="small">うまく読み込めないときは、ここに「どこで止まったか」が出ます。ID・パスワードは記録しません。</div>'
      + (list.length ? '' : statusMsg('info', 'まだ記録はありません。「更新」を押してください。'))
      + list.map(e => `<div class="diag${e.ok ? '' : ' bad'}"><span class="${e.ok ? 'ok' : 'ng'}">${icon(e.ok ? 'check' : 'xOctagon')}</span>`
        + `<span class="tm">${Fmt.hms(e.time)}</span><span class="sv">${esc(e.service)}</span><span class="m">${esc(e.message)}</span></div>`).join('')
      + `<div class="row">${btn(V.diagAll ? '最近のものだけ' : 'すべて表示', 'diagAll')}${btn(icon('copy') + 'コピー', 'copyDiag')}${btn(icon('folder') + 'ログのフォルダ', 'openDiagFolder')}</div>`
      + `<div class="tiny">${esc(S.diagPath)}</div>`,
  });
}

// MARK: - アプリ内ブラウザ

function browserPane(service) {
  const b = S.browsers[service] ?? {};
  return '<div class="bpane"><div class="btool">'
    + `<button data-act="bnav" data-cmd="back" ${b.canGoBack ? '' : 'disabled'} title="戻る">${icon('left')}</button>`
    + `<button data-act="bnav" data-cmd="forward" ${b.canGoForward ? '' : 'disabled'} title="進む">${icon('right')}</button>`
    + `<button data-act="bnav" data-cmd="reload" title="再読み込み">${icon('refresh')}</button>`
    + `<button data-act="bnav" data-cmd="home" title="トップへ">${icon('home')}</button>`
    + `<div class="where"><b>${esc(b.title || label(service))}</b><small>${esc(b.host ?? '')}</small></div>`
    + `${b.isLoading ? '<span class="spin"></span>' : ''}`
    + (S.prefs.aiEnabled ? `<button data-act="aiAskPage" title="このページの問題を AI に聞く">${icon('sparkles')}</button>` : '')
    + `<button data-act="bnav" data-cmd="fill" title="保存したID・パスワードでログイン">${icon('key')}</button>`
    + `<button data-act="bmenu" title="その他">${icon('more')}</button></div>`
    + (b.message ? `<div class="bmsg">${icon('sparkles')}<span>${esc(b.message)}</span><button data-act="bnav" data-cmd="dismiss" title="閉じる" aria-label="知らせを閉じる">${icon('x')}</button></div>` : '')
    + '<div class="bview" id="bview"></div></div>';
}

// MARK: - 全体

function sidebar() {
  const badge = s => {
    if (s === 'moodle') { const n = (S.moodle.value?.deadlines ?? []).filter(d => ['overdue', 'urgent'].includes(urgency(d.due))).length; return n || null; }
    if (s === 'campusSquare') return S.campus.value?.cancellations?.rows?.length || null;
    if (s === 'mail') return S.aiReady ? todos(S).filter(t => t.source === 'mail').length || null : null;
    return null;
  };
  const compact = innerWidth < 720;
  return face(S.isRefreshing ? 'face_calm' : 'face_smile', compact ? 40 : 84)
    + `<div class="name"><b>キャンパスハブ</b><small>${esc(S.isRefreshing ? '読み込み中…' : S.config.universityName)}</small></div>`
    + '<div class="nav">' + SECTIONS.map(([s, t, ic]) => {
      const n = badge(s);
      return `<button class="${V.selection === s ? 'on' : ''}" data-act="go" data-s="${s}" title="${t}${n ? `（${n}件）` : ''}"${V.selection === s ? ' aria-current="page"' : ''}>${icon(ic)}<span class="label">${t}</span>${n ? `<span class="badge">${n}</span>` : ''}</button>`;
    }).join('')
    + (S.prefs.aiEnabled ? `<button data-act="aiOpen" title="AI に聞く（${esc(S.ai?.shortcut ?? '')}）">${icon('sparkles')}<span class="label">AI に聞く</span></button>` : '')
    + '</div>';
}

function modeSwitch(mode) {
  return `<div class="seg"><button class="${mode === 'summary' ? 'on' : ''}" data-act="mode" data-m="summary">${icon('stack')}まとめ</button>`
    + `<button class="${mode === 'browser' ? 'on' : ''}" data-act="mode" data-m="browser">${icon('globe')}ブラウザ</button></div>`;
}

let renderQueued = false;
function render() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; renderNow(); });
}

function renderNow() {
  if (!S) return;
  // 入力中の欄を覚えておき、描き直したあとに戻す
  const active = document.activeElement;
  const keep = active?.dataset?.keep;
  // キーボードで選んでいたボタンも、描き直したあとに選び直す
  const act = !keep && active?.dataset?.act ? JSON.stringify(active.dataset) : null;
  const selStart = keep ? active.selectionStart : null, selEnd = keep ? active.selectionEnd : null;

  document.getElementById('sidebar').innerHTML = sidebar();
  const svc = V.selection === 'moodle' ? 'moodle' : V.selection === 'campusSquare' ? 'campus' : null;
  const mode = svc === 'moodle' ? V.moodleMode : svc === 'campus' ? V.campusMode : null;
  const browsing = !!svc && mode === 'browser';
  document.getElementById('top').innerHTML = svc ? modeSwitch(mode) : '';
  const main = document.getElementById('main');
  main.classList.toggle('browsing', browsing);
  const content = document.getElementById('content');
  const browser = document.getElementById('browser');
  if (browsing) {
    browser.innerHTML = browserPane(svc);
  } else {
    browser.innerHTML = '';
    const views = { home: homeView, calendar: calendarView, moodle: moodleView, campusSquare: campusView, mail: mailView, settings: settingsView };
    content.innerHTML = views[V.selection]();
  }
  document.getElementById('update').innerHTML = updateBanner();
  const t = S.toast;
  document.getElementById('toast').innerHTML = t
    ? `<div class="t"><span class="ic">${icon('sparkles')}</span><span role="status">${esc(t.text)}</span>${t.undoID ? btn('元に戻す', 'toggleDone', { id: t.undoID }, 'soft') : ''}<button class="x" data-act="dismissToast" title="閉じる" aria-label="知らせを閉じる">${icon('x')}</button></div>` : '';

  if (keep) {
    const el = document.querySelector(`[data-keep="${CSS.escape(keep)}"]`);
    if (el) { el.focus(); try { el.setSelectionRange(selStart, selEnd); } catch {} }
  }
  if (act) [...document.querySelectorAll('[data-act]')].find(b => JSON.stringify(b.dataset) === act)?.focus({ preventScroll: true });
  placeBrowser(browsing ? svc : null);
  Tour.update();
}

let lastPlacement = '';
function placeBrowser(svc) {
  const el = svc && document.getElementById('bview');
  let bounds = null;
  if (el) { const r = el.getBoundingClientRect(); bounds = { x: r.left, y: r.top, width: r.width, height: r.height }; }
  const key = JSON.stringify([svc, bounds]);
  if (key === lastPlacement) return;
  lastPlacement = key;
  hub.act('browserPlace', svc, bounds);
}

let toastTimer = null;
function scheduleToastClear() {
  clearTimeout(toastTimer);
  if (S?.toast) { const id = S.toast.id; toastTimer = setTimeout(() => { if (S.toast?.id === id) hub.act('dismissToast'); }, S.toast.undoID ? 8000 : 5000); }
}

// MARK: - 操作

function navigate(s, mode) {
  V.selection = s;
  if (mode && s === 'moodle') V.moodleMode = mode;
  if (mode && s === 'campusSquare') V.campusMode = mode;
  document.getElementById('scroll').scrollTop = 0;
  if (s === 'calendar') loadCalMonth();
  render();
}

async function openInApp(service, url) {
  if (!url) return;
  // アプリ内で開けないもの（Google フォームなど）は既定のブラウザへ。関係のないページが出ている「ブラウザ」には切り替えない
  if (await hub.act('openInApp', service, url) === false) return;
  navigate(service === 'moodle' ? 'moodle' : 'campusSquare', 'browser');
}

function loadCalMonth() { hub.act('loadMonth', V.calMonth.getFullYear(), V.calMonth.getMonth() + 1); }

const actions = {
  refresh: () => hub.act('refresh'),
  go: d => { if (d.tab) V.settingsTab = d.tab; navigate(d.s, d.mode); },
  settingsTab: d => { V.settingsTab = d.k; document.getElementById('scroll').scrollTop = 0; render(); },
  mode: d => { if (V.selection === 'moodle') V.moodleMode = d.m; else V.campusMode = d.m; render(); },
  browserLogin: d => openInApp(d.s, d.s === 'moodle' ? String(S.config.moodleBaseURL).replace(/\/+$/, '') + '/my/courses.php' : S.config.campusSquare.portal),
  openMoodle: d => {
    const base = String(S.config.moodleBaseURL).replace(/\/+$/, '');
    openInApp('moodle', d.url || base + (d.fallback === 'notifications' ? '/message/output/popup/notifications.php' : '/calendar/view.php?view=upcoming'));
  },
  openCampus: d => openInApp('campus', d.url),
  openExternal: d => { if (d.url) hub.act('openExternal', d.url); },
  toggleDone: d => hub.act('toggleDone', d.id),
  checkAttendance: () => hub.act('checkAttendance'),
  tourStart: () => Tour.start('full'),
  openAttendance: d => {
    let args = null;
    try { args = JSON.parse(d.args); } catch {}
    hub.act('openAttendance', args);
    navigate('campusSquare', 'browser');
  },
  rejectAISubmit: d => hub.act('rejectAISubmit', d.url),
  hideCourse: d => hub.act('setCourseHidden', Number(d.id), true),
  showCourse: d => hub.act('setCourseHidden', Number(d.id), false),
  toggleMail: d => { if (V.mailOpen.has(d.id)) V.mailOpen.delete(d.id); else V.mailOpen.add(d.id); render(); },
  mailFilter: d => { V.mailFilter = d.c || null; render(); },
  saveGoogle: async () => {
    const err = await hub.act('saveGoogleClient', V.inputs['g:id'], V.inputs['g:secret']);
    V.errors.google = err;
    if (!err) { delete V.inputs['g:id']; delete V.inputs['g:secret']; V.googleGuide = false; }
    render();
  },
  googleGuide: () => { V.googleGuide = true; render(); },
  signInGoogle: () => hub.act('signInGoogle'),
  cancelGoogle: () => hub.act('cancelGoogle'),
  signOutGoogle: async () => {
    if (await hub.act('confirm', 'Gmail との連携を解除しますか？（もう一度読むには、Google でログインし直します）', '連携を解除')) hub.act('signOutGoogle');
  },
  remakeToday: () => hub.act('remakeToday'),
  aiAskTask: d => hub.act('aiAskTask', d.url),
  /** AI の案内から：「AI に聞く」をオンにして、lisorizon-winX とモデルを入れる */
  aiEnableSetup: async () => {
    if (!S.prefs.aiEnabled) await hub.act('setPref', 'aiEnabled', true);
    if (S.ai?.winx?.installed) {
      const ms = (S.ai?.tiers ?? []).filter(x => x.wanted && !x.installed);
      if (!ms.length) return hub.act('aiStart');
      return actions.aiPullModel();
    }
    return actions.aiSetupAll();
  },
  portlet: d => { if (V.portletOpen.has(d.t)) V.portletOpen.delete(d.t); else V.portletOpen.add(d.t); render(); },
  campusDay: d => { V.campusDay = d.d; render(); },
  calSelect: d => { V.calSelected = Number(d.t); render(); },
  calShift: d => {
    V.calMonth = new Date(V.calMonth.getFullYear(), V.calMonth.getMonth() + Number(d.n), 1);
    // 今月に戻ったら今日を、ほかの月なら 1 日を選ぶ
    V.calSelected = monthKey(V.calMonth) === monthKey(new Date()) ? startOfDay(Date.now()) : V.calMonth.getTime();
    loadCalMonth();
    render();
  },
  calToday: () => { const n = new Date(); V.calMonth = new Date(n.getFullYear(), n.getMonth(), 1); V.calSelected = startOfDay(n); loadCalMonth(); render(); },
  saveCred: async d => {
    const u = V.inputs[`cred:${d.s}:u`], p = V.inputs[`cred:${d.s}:p`];
    if (!u || !p) return;
    const err = await hub.act('saveCredentials', d.s, u, p);
    V.errors[d.s] = err;
    if (!err) { delete V.inputs[`cred:${d.s}:u`]; delete V.inputs[`cred:${d.s}:p`]; }
    render();
  },
  delCred: async d => {
    if (await hub.act('confirm', '保存したID・パスワードを削除しますか？（自動ログインができなくなります）', '削除する')) hub.act('deleteCredentials', d.s);
  },
  clearSessions: async () => {
    if (await hub.act('confirm', 'Moodle・Campus Squareのログイン状態を消去しますか？（保存したID・パスワードは残ります）', '消去する')) hub.act('clearSessions');
  },
  resetConfig: async () => {
    if (await hub.act('confirm', 'URLを初期値に戻しますか？', '初期値に戻す')) {
      for (const k of Object.keys(V.inputs)) if (k.startsWith('cfg:')) delete V.inputs[k];
      hub.act('resetConfig');
    }
  },
  testNotification: () => hub.act('testNotification'),
  diagAll: () => { V.diagAll = !V.diagAll; render(); },
  copyDiag: () => {
    hub.act('copyText', S.diagnostics.map(e => `${Fmt.hms(e.time)} [${e.service}] ${e.ok ? 'OK' : 'NG'} ${e.message}`).join('\n'));
    hub.act('toast', '診断ログをコピーしました');
  },
  openDiagFolder: () => hub.act('openDiagFolder'),
  checkUpdate: () => hub.act('checkUpdate'),
  installUpdate: () => hub.act('installUpdate'),
  hideUpdate: () => { V.updateHidden = S.update ? S.update.version + S.update.status : null; render(); },
  dismissToast: () => hub.act('dismissToast'),
  issueApi: async () => {
    const name = String(V.inputs.apiName ?? '').trim();
    const token = await hub.act('issueApiToken', name);
    V.apiShown = { name: name || '名前なし', token };
    delete V.inputs.apiName;
    render();
  },
  copyApi: () => { if (V.apiShown) { hub.act('copyText', V.apiShown.token); hub.act('toast', '鍵をコピーしました'); } },
  hideApi: () => { V.apiShown = null; render(); },
  revokeApi: async d => {
    if (await hub.act('confirm', `「${d.name}」の鍵を取り消しますか？このアプリはもう読めなくなります。`, '取り消す')) hub.act('revokeApiToken', d.id);
  },
  bnav: d => hub.act('browserNav', currentService(), d.cmd),
  aiOpen: () => hub.act('aiOpen'),
  aiAskPage: () => hub.act('aiAskPage'),
  aiInstall: async () => {
    if (await hub.act('confirm', 'lisorizon-winX（この PC の中で動く AI）を GitHub から取ってきて入れますか？（約 15 MB。自分のアカウントにだけ入り、管理者の権限は要りません）', '入れる')) hub.act('aiInstall');
  },
  aiSetupAll: async () => {
    const ws = (S.ai?.tiers ?? []).filter(x => x.wanted);
    const gb = Math.round(ws.reduce((n, x) => n + x.gb, 0) * 10) / 10;
    if (await hub.act('confirm', `lisorizon-winX（この PC の中で動く AI・約 15 MB）を GitHub から、モデル ${ws.map(x => x.title).join('・')}（合計 約 ${gb} GB）を Hugging Face から取ってきて入れますか？自分のアカウントにだけ入り、管理者の権限は要りません。`, '入れる')) hub.act('aiSetupAll');
  },
  aiStart: () => hub.act('aiStart'),
  aiPullModel: async () => {
    const ms = (S.ai?.tiers ?? []).filter(x => x.wanted && !x.installed);
    const gb = Math.round(ms.reduce((n, x) => n + x.gb, 0) * 10) / 10;
    if (await hub.act('confirm', `モデル ${ms.map(x => x.title).join('・')}（合計 約 ${gb} GB）を Hugging Face からダウンロードしますか？lisorizon-winX が取ってきます。`, 'ダウンロードする')) hub.act('aiPullModel');
  },
  aiOpenWinX: () => hub.act('aiOpenWinX'),
  bmenu: (_d, el) => { const r = el.getBoundingClientRect(); hub.act('browserMenu', currentService(), r.left, r.bottom); },
};

const currentService = () => (V.selection === 'moodle' ? 'moodle' : 'campus');

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  e.stopPropagation();
  const fn = actions[el.dataset.act];
  if (fn) fn(el.dataset, el);
});

// 折りたたみの開け閉めを覚える（toggle は親へ伝わらないので、捕まえる側で聞く）
document.addEventListener('toggle', e => {
  const k = e.target.dataset?.fold;
  if (k && e.target.isConnected) V.folds[e.target.open ? 'add' : 'delete'](k);
}, true);

const configTimers = {};
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.keep) V.inputs[el.dataset.keep] = el.value;
  if (el.dataset.config) {
    const k = el.dataset.config;
    clearTimeout(configTimers[k]);
    configTimers[k] = setTimeout(() => hub.act('setConfig', k, el.value), 300);
  }
  // 保存ボタンの押せる・押せないだけ更新する（描き直すと日本語入力が途切れるため）
  if (el.dataset.keep?.startsWith('cred:') || el.dataset.keep?.startsWith('g:')) {
    const svc = el.dataset.keep.split(':')[1];
    document.querySelectorAll('[data-act="saveCred"], [data-act="saveGoogle"]').forEach(b => {
      if (b.dataset.act === 'saveGoogle') b.disabled = !(V.inputs['g:id'] && V.inputs['g:secret']);
      else if (b.dataset.s === svc) b.disabled = !(V.inputs[`cred:${svc}:u`] && V.inputs[`cred:${svc}:p`]);
    });
  }
});

document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.pref) hub.act('setPref', el.dataset.pref, el.checked);
  if (el.dataset.prefNum) hub.act('setPref', el.dataset.prefNum, Number(el.value));
  if (el.dataset.prefStr) hub.act('setPref', el.dataset.prefStr, String(el.value));
  if (el.dataset.period) hub.act('setPeriodTime', el.dataset.period, el.value);
  if (el.dataset.view) { V[el.dataset.view] = el.checked; render(); }
  if (el.dataset.showdone) { V.showDone = el.checked; render(); }
  if (el.dataset.config) {
    // 入力が終わったら、保存された値で表示する
    const k = el.dataset.config;
    clearTimeout(configTimers[k]);
    hub.act('setConfig', k, el.value).then(() => { delete V.inputs['cfg:' + k]; });
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.dataset?.enter && !e.isComposing) actions[e.target.dataset.enter]?.(e.target.dataset, e.target);
});

// 日本語入力（変換中）は描き直さない
let composing = false;
document.addEventListener('compositionstart', () => { composing = true; });
document.addEventListener('compositionend', () => { composing = false; render(); });

window.addEventListener('resize', () => render());
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render());
new ResizeObserver(() => placeBrowser(document.getElementById('bview') ? currentService() : null)).observe(document.getElementById('browser'));

hub.onState(s => {
  const toastChanged = s.toast?.id !== S?.toast?.id;
  S = s;
  if (toastChanged) scheduleToastClear();
  if (!composing) render();
});
hub.onNavigate(s => { const [sec, mode] = String(s).split(':'); navigate(sec, mode); });

hub.init().then(r => {
  if (!r) return Intro.close();
  S = r.state;
  ART = r.artwork ?? {};
  document.documentElement.dataset.platform = r.platform;
  if (r.section) V.selection = r.section;
  render();
  Intro.play(ART.lisorizon_logo);
  Sky.start();
  // 使い方の案内：はじめての人は全体、もう使っている人は新しい版の機能だけ（renderer/tour.js）
  Tour.autoStart();
  // 1分ごとに「あと○時間」などを描き直す
  setInterval(() => { if (!composing) render(); }, 60000);
}).catch(e => { Intro.close(); throw e; });
