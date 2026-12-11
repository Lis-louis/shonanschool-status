'use strict';
// 「AI に聞く」：画面の範囲を選ぶか、アプリ内ブラウザのページを読んで、lisorizon-winX（この PC の中の AI）に聞く。
// - 設定の「AI に聞く」をオンにしたときだけ動く（既定はオフ）
// - 小さな窓（renderer/ai.html）を、ほかのアプリの上にも出せる。Ctrl+Shift+Space で、どの画面からでも範囲を選んで聞ける
// - 送る先は 127.0.0.1 の lisorizon-winX だけ。やりとりは保存しない（窓を閉じても残るが、アプリを終了すると消える）

const path = require('node:path');
const { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, nativeImage, net, screen, shell } = require('electron');
const WinX = require('./winx');
const Prompts = require('./assist-prompts');
const Tools = require('./assist-tools');
const OCR = require('./ocr');

const SHORTCUT = 'Control+Shift+Space';
const SHORTCUT_LABEL = 'Ctrl+Shift+Space';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** アプリ内ブラウザのページから、問題を読むための文を取り出す（選んだ部分があれば、それだけ） */
const PAGE_SCRIPT = `(() => {
  const sel = String(getSelection() || '').trim();
  const root = document.querySelector('#region-main, [role=main], main') || document.body;
  // 選んだ選択肢・入れた答えは innerText に出ないので、印を付けて写す
  const marks = [];
  for (const el of root.querySelectorAll('input[type=radio]:checked, input[type=checkbox]:checked')) {
    const l = el.labels?.[0]?.innerText?.trim() || el.closest('label, div')?.innerText?.trim();
    if (l) marks.push('［選択中］' + l.slice(0, 200));
  }
  const crumbs = [...document.querySelectorAll('.breadcrumb li, nav ol.breadcrumb li')].map(li => li.innerText.trim()).filter(Boolean).slice(0, 8);
  const heading = (document.querySelector('.page-header-headings h1, #page-header h1, h1') || {}).innerText || '';
  const text = sel || ((root.innerText || '') + (marks.length ? '\\n\\n' + marks.join('\\n') : ''));
  return { selected: !!sel, text: text.slice(0, 40000), title: document.title, heading: heading.trim(), crumbs };
})()`;

class Assist {
  /**
   * @param {import('./store').AppStore} store
   * @param {{ mainWindow: () => Electron.BrowserWindow|null, currentBrowser: () => any }} hooks
   */
  constructor(store, hooks) {
    this.store = store;
    this.hooks = hooks;
    this.win = null;
    this.overlay = null;
    this.capture = null; // { image, resolve }
    /** lisorizon-winX の様子 */
    this.winx = { installed: !!WinX.exePath(), running: false, version: null, models: [], download: null, protection: null, checked: false };
    /** 入れる・起こす・モデルを取る：null | { kind, phase, percent, error } */
    this.task = null;
    /** やりとり：[{ role:'user', text, image, thumb, page }, { role:'assistant', content, reasoning, error, done }] */
    this.history = [];
    this.busy = false;
    this.abort = null;
    this.course = ''; // 空なら自動（ページから探す）、'-' なら指定なし
    this.shortcutOK = null;
    this.pollTimer = null;
    this.lastWinxKey = '';
    this.registerIPC();
  }

  get enabled() { return !!this.store.prefs.aiEnabled; }

  // MARK: - 状態

  /** メインの窓（設定）に渡す */
  snapshot() {
    return {
      winx: this.winx, task: this.task, shortcut: SHORTCUT_LABEL, shortcutOK: this.shortcutOK,
      tiers: WinX.tierPlan(this.winx), releases: WinX.RELEASES_PAGE, open: !!this.win && !this.win.isDestroyed() && this.win.isVisible(),
    };
  }

  /** AI の窓に渡す */
  aiSnapshot() {
    const p = this.store.prefs;
    const courses = (this.store.moodle.value?.courses ?? []).filter(c => !this.store.hiddenCourses.has(c.id)).map(c => ({ id: c.id, fullName: c.fullName }));
    return {
      ...this.snapshot(), enabled: this.enabled, mode: Prompts.normMode(p.aiMode), think: !!p.aiThink, pinned: !!p.aiPinned,
      model: WinX.modelOrder(this.winx)[0] ?? null, courses, course: this.course,
      history: this.history.map(h => (h.role === 'user'
        ? { role: 'user', text: h.text, thumb: h.thumb ?? null, page: h.page ? { title: h.page.title, host: h.page.host, chars: h.page.text.length, selected: !!h.page.selected } : null, course: h.course ?? null }
        : { role: 'assistant', content: h.content, reasoning: h.reasoning.length, error: h.error ?? null, done: !!h.done, mode: h.mode, model: h.model ?? null, note: h.note ?? null, calcs: h.calcs ?? [], status: h.status ?? null })),
      busy: this.busy, followUps: Prompts.FOLLOW_UPS,
    };
  }

  emit() {
    this.store.emit();
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send('assist-state', this.aiSnapshot());
  }

  // MARK: - 設定が変わったとき

  apply() {
    if (this.enabled) {
      if (this.shortcutOK === null || this.shortcutOK === false) {
        try { this.shortcutOK = globalShortcut.register(SHORTCUT, () => this.askScreen()); } catch { this.shortcutOK = false; }
      }
      this.startPolling();
    } else {
      if (this.shortcutOK) globalShortcut.unregister(SHORTCUT);
      this.shortcutOK = null;
      this.stopPolling();
      this.cancel();
      if (this.win && !this.win.isDestroyed()) this.win.close();
    }
    this.refresh();
  }

  startPolling() {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => this.refresh(), 4000);
  }

  stopPolling() { clearInterval(this.pollTimer); this.pollTimer = null; }

  async refresh() {
    const st = this.enabled ? await WinX.status() : null;
    // 止まっているときは、フォルダから入っているモデルを調べる
    const models = (st?.models ?? (this.enabled ? WinX.modelsOnDisk() : [])).map(m => ({ id: String(m.id), size_gb: m.size_gb ?? null, fits: m.fits !== false, state: m.state ?? 'not_loaded', vision: !!m.vision }));
    this.winx = {
      installed: !!WinX.exePath() || !!st, running: !!st, version: st?.version ?? null, models, recent: st?.recent ?? null,
      download: st?.download ?? null, protection: st?.protection?.state ?? null, checked: true,
    };
    const key = JSON.stringify(this.winx);
    if (key !== this.lastWinxKey) { this.lastWinxKey = key; this.emit(); }
    this.store.smart?.readyChanged();
  }

  // MARK: - lisorizon-winX を入れる・起こす・モデルを取る

  setTask(t) { this.task = t; this.emit(); }

  /**
   * 「AI を使えるようにする」：足りないものを順に入れる（lisorizon-winX → この PC のメモリで動く返答専用のモデル）。
   * 利用者が押したときだけ動く（オンにしただけでは、何も取ってこない）
   */
  async setupAll() {
    if (!this.enabled || (this.task && !this.task.error)) return;
    if (!WinX.exePath() && !(await WinX.status())) {
      await this.install();
      if (this.task?.error || !this.enabled) return;
    }
    let st = await WinX.status();
    if (!st && (await WinX.start())) st = await WinX.status();
    if (!st) { this.setTask({ kind: 'start', error: 'lisorizon-winX を起こせませんでした。lisorizon-winX を開いて、設定の「API」で「ほかのアプリから使う」をオンにしてください' }); return; }
    if (this.enabled) await this.pullModel();
  }

  async install() {
    if (this.task && !this.task.error) return;
    this.setTask({ kind: 'install', phase: 'download', percent: 0 });
    try {
      const version = await WinX.install(p => this.setTask({ kind: 'install', ...p }), (u, o) => net.fetch(u, o));
      this.store.diag('AI', `lisorizon-winX ${version} を入れました`);
      // 窓を出さずに入れても、デスクトップとスタート メニューから開けるように
      const made = WinX.ensureShortcuts(WinX.exePath(), { desktop: app.getPath('desktop'), writeLink: (f, o) => shell.writeShortcutLink(f, 'create', o) });
      if (made.length) this.store.diag('AI', `lisorizon-winX のショートカットを作りました（${made.length}件）`);
      this.store.setToast('lisorizon-winX を入れました。デスクトップとスタート メニューからも開けます');
      this.setTask({ kind: 'start', phase: 'start' });
      if (!(await WinX.start())) throw new Error('lisorizon-winX を起こせませんでした');
      this.setTask(null);
    } catch (e) {
      this.store.diag('AI', `lisorizon-winX を入れられませんでした: ${e.message}`, false);
      this.setTask({ kind: 'install', error: e.message });
    }
    this.refresh();
  }

  async start() {
    if (this.task && !this.task.error) return;
    this.setTask({ kind: 'start', phase: 'start' });
    const ok = await WinX.start();
    this.setTask(ok ? null : { kind: 'start', error: 'lisorizon-winX が API を始めませんでした。lisorizon-winX を開いて、設定の「API」で「ほかのアプリから使う」をオンにしてください' });
    this.refresh();
  }

  /**
   * 返答専用のモデルのうち、この PC のメモリで動くのに入っていないものを、軽い順に取る（lisorizon-winX が Hugging Face から取る）。
   * 軽いものが入れば、残りを取っているあいだも聞ける
   */
  async pullModel() {
    if (this.task && !this.task.error) return;
    const missing = WinX.tiersFor().filter(t => !this.winx.models.some(m => m.id === t.id));
    if (this.winx.running && !missing.length) return;
    this.setTask({ kind: 'pull', phase: 'download', percent: 0, model: missing[0]?.title ?? '' });
    let cur = null;
    try {
      if (!(await WinX.start())) throw new Error('lisorizon-winX を起こせませんでした');
      await this.refresh();
      const todo = WinX.tiersFor().filter(t => !this.winx.models.some(m => m.id === t.id));
      for (const [i, t] of todo.entries()) {
        cur = t;
        const step = todo.length > 1 ? `（${i + 1}/${todo.length}）` : '';
        this.setTask({ kind: 'pull', phase: 'download', percent: 0, model: t.title + step });
        await WinX.pull(t.repo);
        let seen = false;
        for (;;) {
          await sleep(1500);
          const st = await WinX.status();
          const d = st?.download;
          if (d?.error) throw new Error(d.error);
          if (d) { seen = true; this.setTask({ kind: 'pull', phase: 'download', percent: Math.floor((d.progress ?? 0) * 100), model: t.title + step }); }
          if ((!d || d.done) && (seen || st?.models?.some(m => m.id === t.id))) break;
          if (!st) throw new Error('lisorizon-winX が止まりました');
        }
        this.store.diag('AI', `モデル ${t.title} を入れました`);
        await this.refresh();
      }
      this.setTask(null);
    } catch (e) {
      const msg = e.status === 401 || e.status === 403
        ? 'lisorizon-winX がモデルの取得を断りました（鍵が必要な設定です）。lisorizon-winX を開いて、左下の「モデル」から Gemma 4 E2B などをダウンロードしてください'
        : `${cur ? `${cur.title} を入れられませんでした：` : ''}${e.message}`;
      this.store.diag('AI', `モデルを入れられませんでした: ${msg}`, false);
      this.setTask({ kind: 'pull', error: msg });
    }
    this.refresh();
  }

  openWinX() {
    if (!WinX.openApp()) shell.openExternal(WinX.RELEASES_PAGE);
  }

  // MARK: - 窓

  open() {
    if (!this.enabled) return null;
    if (this.win && !this.win.isDestroyed()) {
      if (this.win.isMinimized()) this.win.restore();
      this.win.show();
      this.win.focus();
      return this.win;
    }
    const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(460, wa.width), height = Math.min(720, wa.height - 40);
    this.win = new BrowserWindow({
      x: wa.x + wa.width - width - 20, y: wa.y + 20, width, height, minWidth: 340, minHeight: 420,
      title: 'AI に聞く — キャンパスハブ', autoHideMenuBar: true, alwaysOnTop: !!this.store.prefs.aiPinned, show: false,
      backgroundColor: require('electron').nativeTheme.shouldUseDarkColors ? '#0F1530' : '#F6F8FF',
      icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
      webPreferences: { preload: path.join(__dirname, '..', 'preload-ai.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    this.win.setMenu(null);
    this.win.webContents.on('will-navigate', e => e.preventDefault());
    this.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.win.once('ready-to-show', () => this.win?.show());
    // 窓を閉じたら、聞いている途中でなければすぐモデルを降ろす
    this.win.on('closed', () => { this.win = null; if (!this.busy) WinX.keeper.end('window', 0); this.store.emit(); });
    this.win.loadFile(path.join(__dirname, '..', 'renderer', 'ai.html'));
    this.refresh();
    return this.win;
  }

  setPinned(on) {
    this.store.setPref('aiPinned', !!on);
    if (this.win && !this.win.isDestroyed()) this.win.setAlwaysOnTop(!!on);
    this.emit();
  }

  // MARK: - 画面の範囲を選ぶ

  /** 画面を撮って、範囲を選んでもらう。選んだ部分の画像（data: URL）と小さな見本を返す。やめたら null */
  async captureRegion() {
    if (this.overlay) return null;
    const point = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(point);
    const aiVisible = this.win && !this.win.isDestroyed() && this.win.isVisible();
    if (aiVisible) this.win.hide();
    await sleep(aiVisible ? 250 : 60);
    let shot;
    try {
      const sf = display.scaleFactor || 1;
      const size = { width: Math.round(display.bounds.width * sf), height: Math.round(display.bounds.height * sf) };
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
      shot = (sources.find(s => s.display_id === String(display.id)) ?? sources[0])?.thumbnail;
    } catch (e) {
      this.store.diag('AI', `画面を撮れませんでした: ${e.message}`, false);
    }
    if (!shot || shot.isEmpty()) {
      if (aiVisible) this.win.show();
      return null;
    }

    const rect = await new Promise(resolve => {
      const b = display.bounds;
      this.overlay = new BrowserWindow({
        x: b.x, y: b.y, width: b.width, height: b.height, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
        fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, show: false, enableLargerThanScreen: true, hasShadow: false, backgroundColor: '#000000',
        webPreferences: { preload: path.join(__dirname, '..', 'preload-ai.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
      });
      this.overlay.setAlwaysOnTop(true, 'screen-saver');
      this.overlay.setMenu(null);
      this.capture = { image: shot.toDataURL(), resolve };
      this.overlay.once('ready-to-show', () => { this.overlay?.setBounds(b); this.overlay?.show(); this.overlay?.focus(); });
      this.overlay.on('blur', () => this.finishCapture(null));
      this.overlay.on('closed', () => { this.overlay = null; this.finishCapture(null); });
      this.overlay.loadFile(path.join(__dirname, '..', 'renderer', 'capture.html'));
    });

    if (!rect) {
      if (aiVisible) this.win?.show();
      return null;
    }
    const { width: iw, height: ih } = shot.getSize();
    const kx = iw / display.bounds.width, ky = ih / display.bounds.height;
    const crop = {
      x: Math.max(0, Math.round(rect.x * kx)), y: Math.max(0, Math.round(rect.y * ky)),
      width: Math.round(rect.width * kx), height: Math.round(rect.height * ky),
    };
    crop.width = Math.min(crop.width, iw - crop.x);
    crop.height = Math.min(crop.height, ih - crop.y);
    let img = shot.crop(crop);
    // 大きすぎる画像は縮める（AI が読む細かさは変わらず、速くなる）
    const { width: w, height: h } = img.getSize();
    const long = Math.max(w, h);
    if (long > 1600) img = img.resize(w >= h ? { width: 1600, quality: 'best' } : { height: 1600, quality: 'best' });
    const image = 'data:image/jpeg;base64,' + img.toJPEG(88).toString('base64');
    const thumb = img.resize(w >= h ? { width: 360 } : { height: 240 }).toDataURL();
    return { image, thumb };
  }

  finishCapture(rect) {
    const c = this.capture;
    if (!c) return;
    this.capture = null;
    const ov = this.overlay;
    this.overlay = null;
    if (ov && !ov.isDestroyed()) ov.destroy();
    const ok = rect && rect.width >= 8 && rect.height >= 8;
    c.resolve(ok ? rect : null);
  }

  // MARK: - 聞く

  /** 画面の範囲を選んで聞く（Ctrl+Shift+Space・窓の「画面から」） */
  async askScreen(text = '') {
    if (!this.enabled || this.busy || this.overlay) return;
    // まだ lisorizon-winX が入っていなければ、範囲を選ばせずに、入れてもらう案内を出す
    if (!WinX.exePath() && !(await WinX.status())) { this.open(); return; }
    const shot = await this.captureRegion();
    this.open();
    if (!shot) return;
    this.send({ text, image: shot.image, thumb: shot.thumb });
  }

  /** アプリ内ブラウザで開いているページを読んで聞く */
  async askPage(text = '') {
    if (!this.enabled || this.busy) return;
    this.open();
    const b = this.hooks.currentBrowser();
    const wc = b?.wc;
    if (!wc || !/^https:/i.test(wc.getURL())) {
      return this.fail(text, 'キャンパスハブで Moodle か Campus Square の「ブラウザ」を開いて、問題のページを表示してから押してください。ほかのアプリ（Chrome の Google フォームなど）は「画面から」で聞けます。');
    }
    let page;
    try {
      page = await wc.executeJavaScript(PAGE_SCRIPT, true);
    } catch (e) {
      return this.fail(text, `ページを読めませんでした：${e.message}`);
    }
    let host = '';
    try { host = new URL(wc.getURL()).host; } catch {}
    const turn = { text, page: { title: String(page?.title ?? ''), host, text: String(page?.text ?? ''), selected: !!page?.selected } };
    // 文がほとんど無いページ（画像だけの問題など）は、見えている部分を画像で送る
    if (turn.page.text.trim().length < 200) {
      try {
        const img = await wc.capturePage();
        if (!img.isEmpty()) {
          turn.image = 'data:image/jpeg;base64,' + img.toJPEG(88).toString('base64');
          turn.thumb = img.resize({ width: 360 }).toDataURL();
        }
      } catch {}
    }
    if (!this.course) {
      const courses = this.store.moodle.value?.courses ?? [];
      turn.course = Prompts.guessCourse(page, courses);
    }
    this.send(turn);
  }

  /** 送る前に失敗したことを、やりとりの中に出す */
  fail(text, message) {
    this.history.push({ role: 'user', text: String(text ?? '') }, { role: 'assistant', content: '', reasoning: '', error: message, done: true, mode: this.store.prefs.aiMode });
    this.emit();
  }

  /** 学生の質問を足して、AI に聞く */
  async send(turn) {
    if (!this.enabled || this.busy) return;
    const text = String(turn.text ?? '').trim().slice(0, 4000);
    if (!text && !turn.image && !turn.page) return;
    const mode = Prompts.normMode(this.store.prefs.aiMode);
    const user = { role: 'user', text, image: turn.image ?? null, thumb: turn.thumb ?? null, page: turn.page ?? null, course: null, ocr: null };
    // 授業：選んだもの → このページから見つけたもの → それまでの質問で使ったもの
    user.course = this.course === '-' ? null : this.course || turn.course || [...this.history].reverse().find(h => h.course)?.course || null;
    const answer = { role: 'assistant', content: '', reasoning: '', error: null, done: false, mode };
    this.history.push(user, answer);
    this.busy = true;
    this.abort = new AbortController();
    WinX.keeper.begin('window');
    this.emit();

    let last = 0;
    try {
      if (!(await WinX.status())) {
        if (!WinX.exePath()) throw new Error('lisorizon-winX が入っていません。この窓の上の「lisorizon-winX を入れて使えるようにする」から入れてください');
        if (!(await WinX.start())) throw new Error('lisorizon-winX を起こせませんでした。lisorizon-winX を開いて、設定の「API」で「ほかのアプリから使う」をオンにしてください');
        await this.refresh();
      }
      // 今の空きメモリで動くいちばん賢いモデルから。メモリが足りずに断られた・降ろされたら、1 つ軽いモデルで聞き直す
      const order = WinX.modelOrder(this.winx);
      if (!order.length) throw new Error('返答に使うモデルがありません。この窓の上の「モデルを入れる」から入れてください');
      // 画面の切り抜きは、OCR で読んだ文も添える（小さいモデルが細かい文字を読みまちがえないように。読めなければ画像だけ）
      if (user.image && user.ocr == null) {
        answer.status = '画面の文字を読んでいます…';
        this.emit();
        user.ocr = await OCR.recognizeDataURL(user.image).catch(() => '');
        answer.status = null;
      }
      const base = Prompts.buildMessages(this.history.slice(0, -1), { mode, course: user.course, tools: true });
      for (const [i, model] of order.entries()) {
        answer.model = WinX.tierTitle(model);
        answer.content = '';
        answer.reasoning = '';
        answer.calcs = [];
        this.emit();
        try {
          // 計算はアプリの道具で行う（AI は式を立てるだけ）。道具を呼んだら、計算の結果を返して続きを書いてもらう
          let finish = null;
          await WinX.keeper.use(model);
          await Tools.loop(base.slice(), async messages => {
            answer.content = '';
            const toolCalls = [];
            finish = await WinX.chat({ model, messages, think: !!this.store.prefs.aiThink, tools: Tools.TOOLS }, {
              signal: this.abort.signal,
              toolCalls,
              onDelta: d => {
                answer.content += d.content;
                answer.reasoning += d.reasoning;
                if (Date.now() - last > 80) { last = Date.now(); this.emit(); }
              },
            });
            return { content: answer.content, toolCalls };
          }, c => { answer.calcs.push(c.result); this.emit(); });
          // 答えが空：途中で降ろされたなら軽いモデルで聞き直す（考えるのに字数を使い切ったなら、聞き直さずに伝える）
          if (!answer.content.trim()) throw WinX.emptyAnswer(finish);
          break;
        } catch (e) {
          const next = order[i + 1];
          if (this.abort.signal.aborted || !next || !WinX.isMemoryError(e)) throw e;
          answer.note = WinX.retryNote(e.code, WinX.tierTitle(next));
          this.store.diag('AI', `${answer.model} が使えませんでした（${e.code ?? e.message}）。${WinX.tierTitle(next)} で聞き直します`, false);
          await this.refresh();
        }
      }
    } catch (e) {
      if (this.abort?.signal.aborted) answer.error = answer.content ? null : '止めました';
      else {
        const vision = turn.image && /image|vision|mmproj|画像/i.test(e.message);
        answer.error = vision
          ? `${answer.model ?? 'このモデル'} で画像を読めませんでした。lisorizon-winX のモデルの「…」で、画像も読む形にしてください`
          : e.cause?.code === 'ECONNREFUSED' ? 'lisorizon-winX とつながりませんでした。lisorizon-winX が動いているか確かめてください' : e.message;
      }
    } finally {
      answer.done = true;
      this.busy = false;
      this.abort = null;
      // 続けて聞くことが多いので少し待ってから降ろす。窓がもう閉じていればすぐ
      WinX.keeper.end('window', this.win && !this.win.isDestroyed() ? WinX.RELEASE_AFTER_WINDOW_MS : 0);
      this.emit();
      this.refresh();
    }
  }

  cancel() { this.abort?.abort(); }

  reset() {
    this.cancel();
    this.history = [];
    this.emit();
  }

  // MARK: - 窓とのやりとり

  registerIPC() {
    const fromAI = e => this.win && !this.win.isDestroyed() && e.sender === this.win.webContents;
    const fromOverlay = e => this.overlay && !this.overlay.isDestroyed() && e.sender === this.overlay.webContents;
    const actions = {
      init: () => this.aiSnapshot(),
      send: text => this.send({ text: String(text ?? '') }),
      askScreen: text => this.askScreen(String(text ?? '')),
      askPage: text => this.askPage(String(text ?? '')),
      cancel: () => this.cancel(),
      reset: () => this.reset(),
      setMode: m => { if (Prompts.MODES.includes(m)) this.store.setPref('aiMode', m); this.emit(); },
      setThink: on => { this.store.setPref('aiThink', !!on); this.emit(); },
      setCourse: c => { this.course = String(c ?? '').slice(0, 200); this.emit(); },
      setPinned: on => this.setPinned(on),
      install: () => this.install(),
      setupAll: () => this.setupAll(),
      start: () => this.start(),
      pullModel: () => this.pullModel(),
      openWinX: () => this.openWinX(),
      copyText: t => require('electron').clipboard.writeText(String(t ?? '')),
      openSettings: () => {
        const w = this.hooks.mainWindow();
        if (!w) return;
        if (w.isMinimized()) w.restore();
        w.show(); w.focus();
        w.webContents.send('navigate', 'settings');
      },
    };
    ipcMain.handle('assist', async (e, name, ...args) => {
      if (fromOverlay(e)) {
        if (name === 'captureImage') return this.capture?.image ?? null;
        if (name === 'captureDone') {
          const r = args[0];
          const ok = r && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(r[k]));
          return this.finishCapture(ok ? { x: r.x, y: r.y, width: r.width, height: r.height } : null);
        }
        return null;
      }
      if (!fromAI(e) || !Object.hasOwn(actions, name)) return null;
      return actions[name](...args);
    });
  }

  dispose() {
    this.stopPolling();
    this.cancel();
    try { globalShortcut.unregisterAll(); } catch {}
  }
}

module.exports = { Assist, SHORTCUT_LABEL };
