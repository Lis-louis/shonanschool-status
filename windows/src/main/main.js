'use strict';
// キャンパスハブ（Windows版）の起動・ウィンドウ・画面とのやりとり。

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, Menu, ipcMain, shell, clipboard, dialog, nativeTheme } = require('electron');
const { AppStore } = require('./store');
const { BrowserController } = require('./browser');
const { Updater } = require('./updater');
const { Assist } = require('./assist');
const { appSession } = require('./web');
const { SafeURL, Urls } = require('./config');

const APP_ID = 'local.campushub.app';
const SECTIONS = ['home', 'calendar', 'moodle', 'campusSquare', 'mail', 'settings'];

app.setName('キャンパスハブ');
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const s = sectionFromArgs(argv);
    if (s) win.webContents.send('navigate', s);
  });
  app.whenReady().then(start);
}

let win = null;
let store = null;
let updater = null;
/** 画面上でブラウザを表示する場所（renderer が知らせる） */
let browserPlacement = null;
/** 最後に表示したアプリ内ブラウザ（「AI に聞く」の「このページから」で読む） */
let lastBrowserService = null;

function sectionFromArgs(argv) {
  const i = argv.indexOf('--section');
  return i >= 0 && SECTIONS.includes(argv[i + 1]) ? argv[i + 1] : null;
}

/** 鈴の画像（Mac版と同じファイル）。開発中はリポジトリの Sources から、配布版は resources から読む */
function artwork() {
  const dirs = [
    path.join(process.resourcesPath ?? '', 'Appearance'),
    path.join(__dirname, '..', '..', '..', 'Sources', 'CampusHub', 'Resources', 'Appearance'),
  ];
  const dir = dirs.find(d => fs.existsSync(path.join(d, 'face_smile.jpg')));
  const out = {};
  if (!dir) return out;
  for (const n of ['face_calm', 'face_laugh', 'face_smile', 'hero_day', 'hero_night']) {
    try { out[n] = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(dir, `${n}.jpg`)).toString('base64'); } catch {}
  }
  // 起動の演出のロゴ
  try { out.lisorizon_logo = 'data:image/png;base64,' + fs.readFileSync(path.join(dir, 'lisorizon_logo.png')).toString('base64'); } catch {}
  return out;
}

function setupDownloads() {
  appSession().on('will-download', (_e, item, wc) => {
    const owner = Object.values(store.browsers).find(b => b.wc === wc);
    if (!owner) { item.cancel(); return; } // 裏の読み取り用ウィンドウではダウンロードしない
    const dir = app.getPath('downloads');
    const safe = path.basename(item.getFilename() || '') || 'download';
    const ext = path.extname(safe), base = ext ? safe.slice(0, -ext.length) : safe;
    let dest = path.join(dir, safe);
    for (let n = 1; fs.existsSync(dest); n++) dest = path.join(dir, `${base} (${n})${ext}`);
    item.setSavePath(dest);
    owner.setMessage(`ダウンロード中：${path.basename(dest)}`);
    item.once('done', (_ev, state) => {
      if (state === 'completed') {
        owner.setMessage(`ダウンロードしました：${path.basename(dest)}`);
        shell.showItemInFolder(dest);
      } else if (state !== 'cancelled') {
        owner.setMessage('ダウンロードに失敗しました');
      }
    });
  });
}

function placeBrowsers() {
  for (const [k, b] of Object.entries(store.browsers)) {
    const show = browserPlacement && browserPlacement.service === k;
    if (show) {
      const r = browserPlacement.bounds;
      b.place({ x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)) }, true);
      b.loadIfNeeded();
    } else {
      b.place(null, false);
    }
  }
}

function buildMenu() {
  const template = [
    {
      label: 'ファイル',
      submenu: [
        { label: '更新', accelerator: 'CmdOrCtrl+R', click: () => store.refresh() },
        { label: 'アプリのアップデートを確認', click: () => updater.check(true) },
        { type: 'separator' },
        { label: '診断ログのフォルダを開く', click: () => shell.showItemInFolder(require('./store').DiagFile.path) },
        { type: 'separator' },
        { role: 'quit', label: '終了' },
      ],
    },
    {
      label: '編集',
      submenu: [
        { role: 'undo', label: '元に戻す' }, { role: 'redo', label: 'やり直す' }, { type: 'separator' },
        { role: 'cut', label: '切り取り' }, { role: 'copy', label: 'コピー' }, { role: 'paste', label: '貼り付け' },
        { role: 'selectAll', label: 'すべて選択' },
      ],
    },
    {
      label: '表示',
      submenu: [
        ...SECTIONS.map((s, i) => ({
          label: ['ホーム', 'カレンダー', 'Moodle', 'Campus Square', 'メール', '設定'][i],
          accelerator: `CmdOrCtrl+${i + 1}`,
          click: () => win?.webContents.send('navigate', s),
        })),
        { type: 'separator' },
        { role: 'resetZoom', label: '実際のサイズ' }, { role: 'zoomIn', label: '拡大' }, { role: 'zoomOut', label: '縮小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全画面表示' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools', label: '開発者ツール' }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const dark = nativeTheme.shouldUseDarkColors;
  win = new BrowserWindow({
    width: 1000, height: 820, minWidth: 420, minHeight: 560,
    title: 'キャンパスハブ',
    backgroundColor: store.prefs.showIntro ? '#000000' : dark ? '#0F1530' : '#F6F8FF',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());

  for (const s of ['moodle', 'campus']) {
    store.browsers[s] = new BrowserController(s, store, win.contentView);
  }

  // 画面そのものは外のページへ移らない（リンクは既定のブラウザで開く）
  win.webContents.on('will-navigate', e => {
    e.preventDefault();
    if (/^https?:|^mailto:/i.test(e.url)) shell.openExternal(e.url);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:|^mailto:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), { query: { intro: store.prefs.showIntro ? '1' : '0' } });
  // 裏の読み取り用ウィンドウが残っていても、メインのウィンドウを閉じたら終了する
  win.on('close', () => { for (const b of Object.values(store.browsers)) b.dispose(); });
  win.on('closed', () => { win = null; app.quit(); });
}

function registerIPC() {
  const fromApp = e => win && e.sender === win.webContents;
  const art = artwork();

  ipcMain.handle('init', e => {
    if (!fromApp(e)) return null;
    return { state: store.snapshot(), artwork: art, section: sectionFromArgs(process.argv), platform: process.platform };
  });

  const actions = {
    refresh: () => store.refresh(),
    setConfig: (k, v) => store.setConfig(k, v),
    setPref: (k, v) => store.setPref(k, v),
    resetConfig: () => store.resetConfig(),
    saveCredentials: (s, u, p) => store.saveCredentials(s === 'campus' ? 'campus' : 'moodle', u, p),
    deleteCredentials: s => store.deleteCredentials(s === 'campus' ? 'campus' : 'moodle'),
    clearSessions: () => store.clearSessions(),
    // メール（Gmail）・今日のタスク（main/smart.js。AI を使えるときだけ）
    saveGoogleClient: (i, s) => store.smart.saveClient(i, s),
    signInGoogle: () => store.smart.signIn(),
    cancelGoogle: () => store.smart.cancel(),
    signOutGoogle: () => store.smart.signOut(),
    reloadMail: () => store.smart.loadMail(),
    remakeToday: () => store.smart.makeToday(true),
    aiAskTask: url => askTask(String(url ?? '')),
    toggleDone: id => store.toggleDone(String(id)),
    // 出席キーワード登録（main/attendance.js）
    checkAttendance: () => store.attendance.check(),
    openAttendance: args => store.attendance.open(args),
    setCourseHidden: (id, hidden) => store.setCourseHidden(Number(id), !!hidden),
    rejectAISubmit: url => store.rejectAISubmit(String(url ?? '')),
    loadMonth: (y, m) => store.loadMonth(Number(y), Number(m)),
    dismissToast: () => store.setToast(null),
    testNotification: () => store.testNotification(),
    issueApiToken: name => store.issueApiToken(String(name ?? '')),
    revokeApiToken: id => store.revokeApiToken(String(id ?? '')),
    setPeriodTime: (n, v) => store.setPeriodTime(Number(n), String(v ?? '')),
    copyText: t => { clipboard.writeText(String(t ?? '')); },
    toast: t => store.setToast(String(t ?? '')),
    checkUpdate: () => updater.check(true),
    installUpdate: () => updater.install(),
    openDiagFolder: () => shell.showItemInFolder(require('./store').DiagFile.path),
    /** 既定のブラウザで開く（https / mailto だけ） */
    openExternal: url => {
      const u = String(url ?? '');
      if (SafeURL.https(u) || /^mailto:/i.test(u)) shell.openExternal(u);
    },
    /** アプリ内ブラウザで開く（大学のドメインと Google のスライドなど。SafeURL.opensInApp） */
    openInApp: (service, url) => {
      const b = store.browsers[service === 'campus' ? 'campus' : 'moodle'];
      const u = SafeURL.https(url);
      if (b && u && SafeURL.opensInApp(u, store.config.trustedDomain)) { b.load(u); return true; }
      if (u) {
        const host = SafeURL.host(u), label = service === 'campus' ? 'Campus Square' : 'Moodle';
        shell.openExternal(u).then(
          () => { store.setToast(`${host} は既定のブラウザで開きました。`); store.diag(label, `既定のブラウザで開く: ${host}`, true); },
          () => { store.setToast(`${host} を既定のブラウザで開けませんでした。`); store.diag(label, `既定のブラウザで開けませんでした: ${host}`, false); });
      } else store.setToast('このページの URL が正しくありません。設定を確認してください。');
      return false;
    },
    browserPlace: (service, bounds) => {
      browserPlacement = service && bounds ? { service, bounds } : null;
      if (browserPlacement && store.browsers[service]) lastBrowserService = service;
      placeBrowsers();
    },
    browserNav: (service, cmd) => {
      const b = store.browsers[service];
      if (!b) return;
      const h = b.wc?.navigationHistory;
      if (cmd === 'back' && h?.canGoBack()) h.goBack();
      if (cmd === 'forward' && h?.canGoForward()) h.goForward();
      if (cmd === 'reload') b.wc?.reload();
      if (cmd === 'home') b.load(Urls.startURL(store.config, service));
      if (cmd === 'fill') b.fillCredentialsNow();
      if (cmd === 'dismiss') b.setMessage(null);
    },
    browserMenu: (service, x, y) => {
      const b = store.browsers[service];
      if (!b || !win || !b.wc) return;
      const url = b.wc.getURL();
      const items = [];
      if (service === 'campus' && SafeURL.https(url)) {
        items.push(
          { label: 'このページを「時間割」に設定', click: () => store.setCampusPage('timetable', url) },
          { label: 'このページを「休講・補講」に設定', click: () => store.setCampusPage('cancellations', url) },
          { label: 'このページを「成績」に設定', click: () => store.setCampusPage('grades', url) },
          { type: 'separator' },
        );
      }
      items.push(
        { label: '既定のブラウザで開く', enabled: !!SafeURL.https(url), click: () => shell.openExternal(url) },
        { label: 'URLをコピー', click: () => clipboard.writeText(url) },
      );
      Menu.buildFromTemplate(items).popup({ window: win, x: Math.round(x), y: Math.round(y) });
    },
    // AI に聞く（main/assist.js）
    aiOpen: () => { store.assist.open(); },
    aiAskPage: () => store.assist.askPage(),
    aiAskScreen: () => store.assist.askScreen(),
    aiInstall: () => store.assist.install(),
    aiSetupAll: () => store.assist.setupAll(),
    aiStart: () => store.assist.start(),
    aiPullModel: () => store.assist.pullModel(),
    aiOpenWinX: () => store.assist.openWinX(),
    aiRefresh: () => store.assist.refresh(),
    confirm: async (message, ok) => {
      const r = await dialog.showMessageBox(win, { type: 'question', message: String(message), buttons: [String(ok || 'OK'), 'キャンセル'], defaultId: 1, cancelId: 1 });
      return r.response === 0;
    },
  };

  ipcMain.handle('action', async (e, name, ...args) => {
    if (!fromApp(e) || !Object.hasOwn(actions, name)) return null;
    return actions[name](...args);
  });

  store.onChange(s => { if (win && !win.isDestroyed()) win.webContents.send('state', s); });
}

/**
 * 「AI で取りかかり方を見る」：課題のページをアプリ内ブラウザで開き、読み終わったら AI に聞く（解き方ではなく、進め方を聞く）
 */
async function askTask(url) {
  const u = SafeURL.https(url);
  const b = store.browsers.moodle;
  if (!u || !b || !SafeURL.isTrusted(u, store.config.trustedDomain) || !store.smart.ready) return;
  b.load(u);
  lastBrowserService = 'moodle';
  win?.webContents.send('navigate', 'moodle:browser');
  // 読み込みが終わるのを待つ（最大 20 秒）
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 500));
    const wc = b.wc;
    if (wc && !wc.isDestroyed() && !wc.isLoading() && wc.getURL() !== 'about:blank') break;
  }
  store.assist.askPage(TASK_QUESTION);
}

const TASK_QUESTION = 'この課題の取りかかり方を教えてください。答えそのものは書かずに、(1) 何を出せばよいか、(2) 進める手順（3〜6 個）、(3) かかりそうな時間の目安、(4) 気をつけること、の順に短く書いてください。';

function start() {
  store = new AppStore();
  updater = new Updater(store);
  store.assist = new Assist(store, {
    mainWindow: () => win,
    currentBrowser: () => store.browsers[browserPlacement?.service ?? lastBrowserService] ?? null,
  });
  setupDownloads();
  buildMenu();
  registerIPC();
  createWindow();
  nativeTheme.on('updated', () => {
    win?.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#0F1530' : '#F6F8FF');
  });
  store.refresh();
  store.applyApi();
  store.assist.apply();
  updater.start();
}

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => store?.assist?.dispose());
// 終えるときも、キャンパスハブが読み込ませたモデルを降ろす（lisorizon-winX は動き続けるので、載せたままにしない）。待つのは 3 秒まで
let modelsReleased = false;
app.on('before-quit', e => {
  const keeper = require('./winx').keeper;
  // 更新を入れるために終えるときは待たない（インストーラーがすぐ動き始めるため）
  if (modelsReleased || !keeper.ours.size || store?.update?.status === 'ready') return;
  e.preventDefault();
  modelsReleased = true;
  keeper.users.clear();
  Promise.race([keeper.release(), new Promise(r => setTimeout(r, 3000))]).finally(() => app.quit());
});

// ほかのウィンドウ（裏の読み取り用など）を勝手に開かせない
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-attach-webview', ev => ev.preventDefault());
});
