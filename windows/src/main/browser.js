'use strict';
// アプリ内ブラウザ（公式サイトをそのまま表示）。
// - 大学のドメイン以外へのリンクは既定のブラウザで開く（Google のスライド・ドキュメント・ドライブはアプリ内。SafeURL.opensInApp）
// - 公式ログインページを開いたときだけ、保存済みのID・パスワードを自動入力する
// - 教材のダウンロード（ダウンロード フォルダ）・課題ファイルのアップロード（標準のファイル選択）に対応

const { WebContentsView, shell } = require('electron');
const { SafeURL, Urls } = require('./config');
const Scripts = require('./scripts');
const { appSession, runAutoLogin, ISOLATED_WORLD } = require('./web');
const { wrap } = require('./wrap');
const { upperCreds } = require('./attendance');
const { ReturnTarget } = require('./return-target');

const EXTERNAL_SCHEMES = ['http:', 'https:', 'mailto:'];

class BrowserController {
  /**
   * @param {'moodle'|'campus'} service  @param {import('./store').AppStore} store
   * @param {Electron.View} [parent]  表示先（ウィンドウの contentView）
   */
  constructor(service, store, parent) {
    this.service = service;
    this.store = store;
    this.parent = parent;
    this.hasLoaded = false;
    this.lastAutoSubmit = 0;
    this.message = null;
    this.bounds = null;
    this.visible = false;
    this.disposed = false;
    this.lastURL = '';
    this.returnURL = '';
    this.createView();
  }

  /**
   * 表示用の WebContentsView を作る。
   * キャンパススクエアの「閉じる」ボタン（window.close()）や表示プロセスのクラッシュで
   * 中身（webContents）が破棄されることがあるため、そのときは作り直して直前のページへ戻す。
   */
  createView() {
    this.view = new WebContentsView({
      webPreferences: { session: appSession(), sandbox: true, contextIsolation: true },
    });
    this.view.setBackgroundColor('#00000000');
    if (this.bounds) this.view.setBounds(this.bounds);
    this.view.setVisible(this.visible);
    this.parent?.addChildView(this.view);
    const wc = this.view.webContents;
    this.currentWC = wc;

    const sync = () => this.store.emit();
    const remember = () => { const u = wc.getURL(); if (/^https?:/i.test(u)) this.lastURL = u; };
    wc.on('did-start-loading', sync);
    wc.on('did-stop-loading', sync);
    wc.on('page-title-updated', sync);
    wc.on('did-navigate', () => { remember(); sync(); this.googleHint(wc.getURL()); });
    wc.on('did-navigate-in-page', () => { remember(); sync(); });
    wc.on('did-finish-load', () => {
      sync();
      this.applyTheme();
      this.resumeTarget().then(resumed => {
        if (resumed) return;
        this.tryAutoLogin();
        this.afterAttendance();
      });
    });
    wc.on('did-fail-load', (_e, code, desc, _url, isMain) => {
      sync();
      if (!isMain || code === -3) return; // 中止・ダウンロードへの切り替え
      this.setMessage(`ページを開けませんでした：${desc}`);
    });

    // 大学・Google のスライドなど以外のサイト・メールリンク等は既定のアプリで開く
    const inApp = url => SafeURL.opensInApp(url, this.store.config.trustedDomain, wc.getURL());
    const guard = (e, url, isMain) => {
      let u;
      try { u = new URL(url); } catch { return; }
      if (['about:', 'blob:', 'data:', 'javascript:'].includes(u.protocol)) return;
      if (isMain && !inApp(url)) {
        e.preventDefault();
        if (EXTERNAL_SCHEMES.includes(u.protocol)) {
          this.openOutside(url);
          // 最初に開いたページが外のサイトへ移ったときは、真っ白のままにせずトップを出す
          if (!this.lastURL) setImmediate(() => this.load(Urls.startURL(this.store.config, this.service)));
        }
      }
    };
    wc.on('will-navigate', e => guard(e, e.url, e.isMainFrame));
    wc.on('will-redirect', e => guard(e, e.url, e.isMainFrame));

    // target=_blank / window.open は同じ画面で開く（「閉じる」で戻れるよう、開く前のページを覚えておく）
    wc.setWindowOpenHandler(({ url }) => {
      if (inApp(url)) {
        this.returnURL = wc.getURL();
        wc.loadURL(url).catch(() => {});
      } else if (/^https?:/i.test(url)) this.openOutside(url);
      return { action: 'deny' };
    });

    // ページが window.close() した場合（キャンパススクエアの「閉じる」ボタンなど）
    wc.once('destroyed', () => setImmediate(() => this.recover('closed', wc)));
    // 表示プロセスが落ちた場合
    wc.on('render-process-gone', (_e, details) => {
      if (details?.reason === 'clean-exit') return;
      setImmediate(() => this.recover('crashed', wc));
    });
  }

  /** 中身が破棄された・落ちたときに作り直して、直前のページを開き直す */
  recover(reason, oldWC) {
    if (this.disposed || this.currentWC !== oldWC) return; // 終了中・作り直し済み
    const url = (reason === 'closed' && this.returnURL) || this.lastURL || Urls.startURL(this.store.config, this.service);
    this.returnURL = '';
    try { this.parent?.removeChildView(this.view); } catch {}
    try { if (!oldWC.isDestroyed()) oldWC.close(); } catch {}
    this.createView();
    if (this.hasLoaded) this.load(url);
    if (reason === 'crashed') this.setMessage('ページが応答しなくなったため、開き直しました。');
    else this.store.emit();
  }

  /** Google のログインを初めて開いたとき、大学のアカウントで入ること・開けないときの道を知らせる */
  googleHint(url) {
    if (this.googleHinted || SafeURL.host(url) !== 'accounts.google.com') return;
    this.googleHinted = true;
    this.setMessage('Google には大学のアカウントでログインしてください。うまくいかないときは右上の … から「既定のブラウザで開く」を選べます。');
  }

  /** 既定のブラウザに渡す。渡したこと・失敗したことを画面と診断ログに出す（押しても何も起きないように見えないよう） */
  openOutside(url) {
    let host = url;
    try { host = new URL(url).host || url; } catch {}
    const label = this.service === 'moodle' ? 'Moodle' : 'Campus Square';
    shell.openExternal(url).then(() => {
      this.setMessage(/^mailto:/i.test(url) ? 'メールのアプリで開きました。' : `${host} は既定のブラウザで開きました。`);
      this.store.diag?.(label, `既定のブラウザで開く: ${host}`, true);
    }, err => {
      this.setMessage(`${host} を既定のブラウザで開けませんでした。`);
      this.store.diag?.(label, `既定のブラウザで開けませんでした: ${host}（${err?.message || err}）`, false);
    });
  }

  /** アプリ終了時など、作り直しをやめる */
  dispose() { this.disposed = true; }

  /** 表示位置・表示/非表示（作り直したときも同じ状態に戻せるよう覚えておく） */
  place(bounds, visible) {
    if (bounds) { this.bounds = bounds; this.view.setBounds(bounds); }
    this.visible = !!visible;
    this.view.setVisible(this.visible);
  }

  /** 使える状態の webContents（破棄済みなら null） */
  get wc() {
    const wc = this.view?.webContents;
    return wc && !wc.isDestroyed() ? wc : null;
  }

  info() {
    const wc = this.wc;
    if (!wc) {
      return { canGoBack: false, canGoForward: false, isLoading: true, url: this.lastURL, host: '', title: '', message: this.message };
    }
    let host = '';
    try { host = new URL(wc.getURL()).host; } catch {}
    const h = wc.navigationHistory;
    return {
      canGoBack: !!h?.canGoBack(), canGoForward: !!h?.canGoForward(),
      isLoading: wc.isLoading(), url: wc.getURL(), host, title: wc.getTitle(), message: this.message,
    };
  }

  setMessage(m) {
    this.message = m;
    this.store.emit();
    if (m) setTimeout(() => { if (this.message === m) { this.message = null; this.store.emit(); } }, 6000);
  }

  load(url) {
    if (!url) return;
    this.hasLoaded = true;
    // 出席のサイトは afterAttendance が続きを行うので、開き直さない
    this.target = SafeURL.host(url) === Urls.loginHost(this.store.config, this.service) ? new ReturnTarget(url) : null;
    this.wc?.loadURL(url).catch(() => {});
  }

  loadIfNeeded() {
    if (!this.hasLoaded) this.load(Urls.startURL(this.store.config, this.service));
  }

  async applyTheme() {
    if (!this.store.prefs.themeOfficialPages) return;
    const wc = this.wc;
    if (!wc || !SafeURL.isTrusted(wc.getURL(), this.store.config.trustedDomain)) return;
    try { await wc.insertCSS(Scripts.themeCSS); } catch {}
  }

  /** 現在のページが設定した大学のログインページ（https・ホスト一致）なら、その入力欄定義と資格情報を返す */
  loginContext() {
    let u;
    try { u = new URL(this.wc.getURL()); } catch { return null; }
    const c = this.store.config;
    // 出席キーワード登録（ID・パスワードはキャンパススクエアと同じ。学籍番号は大文字で）
    if (this.service === 'campus' && u.protocol === 'https:' && u.hostname.toLowerCase() === this.attendanceHost()) {
      return { spec: c.campusLogin, creds: upperCreds(this.store.credentials('campus')) };
    }
    if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== Urls.loginHost(c, this.service)) return null;
    return { spec: Urls.loginSpec(c, this.service), creds: this.store.credentials(this.service) };
  }

  attendanceHost() {
    const u = SafeURL.https(this.store.config.campusSquare.attendance);
    return u ? SafeURL.host(u) : null;
  }

  /** 隔離された環境でページのスクリプトを動かす */
  async runIsolated(body, args = {}) {
    const wc = this.wc;
    if (!wc || wc.isDestroyed()) return null;
    try { return await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: wrap(body, args) }], true); } catch { return null; }
  }

  /**
   * 「出席を登録」から開いたとき：ログインのあとの授業一覧で、その授業を選ぶ。
   * 選んだ先（番号を入れる画面）の作りは、値を入れずに診断ログへ残す（アプリの中に番号のボタンを作るため）
   */
  async afterAttendance() {
    const p = this.pendingAttendance;
    if (!p) return;
    let host = null;
    try { host = new URL(this.wc.getURL()).hostname.toLowerCase(); } catch {}
    if (host !== this.attendanceHost()) return;
    if (Date.now() - p.at > 90e3) { this.pendingAttendance = null; return; }
    const log = (m, ok) => this.store.diag('出席', m, ok);
    if (p.stage === 'list') {
      let list = null;
      try { list = JSON.parse(await this.runIsolated(Scripts.attendanceList) ?? 'null'); } catch {}
      if (!list?.list) return; // まだログインページ（自動ログインのあとに、もう一度ここへ来る）
      const r = await this.runIsolated(Scripts.attendanceSelect, { args: p.args });
      if (r === 'selected') { p.stage = 'selected'; this.setMessage('授業を選びました。先生が示した番号を選んで登録してください。'); }
      else { this.pendingAttendance = null; this.setMessage('授業一覧からこの授業を選べませんでした。一覧から選んでください。'); }
      log(`授業を選ぶ: ${r}`, r === 'selected');
      return;
    }
    this.pendingAttendance = null;
    const shape = await this.runIsolated(Scripts.attendanceShape);
    log(`選んだ先のページの作り: ${shape}`, true);
  }

  /** 「ログイン情報を入力」ボタン用（押したときはボタンも押す） */
  async fillCredentialsNow() {
    const ctx = this.loginContext();
    if (!ctx) return this.setMessage('このページは自動入力の対象外です（設定した大学のログインページではありません）。');
    if (!ctx.creds) return this.setMessage('ID・パスワードが保存されていません。設定で保存してください。');
    const wc = this.wc;
    if (!wc) return;
    const r = await runAutoLogin(wc, ctx.spec, ctx.creds, { submit: true, checkOnly: false });
    this.setMessage(r === 'submitted' ? 'ログイン情報を入力しました。'
      : r === 'error' ? 'ログインページにエラーが表示されています。ID・パスワードを確認してください。'
        : 'このページにログイン欄が見つかりません。');
  }

  /** ログインを挟んでポータルのトップなどに出たときは、押したページを開き直す。開き直したら true */
  async resumeTarget() {
    const wc = this.wc, target = this.target;
    if (!wc || !target) return false;
    const page = wc.getURL(), title = wc.getTitle();
    const ctx = this.loginContext();
    const isLogin = !!ctx && await runAutoLogin(wc, ctx.spec, null, { submit: false, checkOnly: true }) === 'login';
    if (this.target !== target || wc.isDestroyed()) return false; // 待つあいだに別のページを開いた
    const url = target.step({ url: page, title, isLogin });
    // 押したページと違うものが開いたときに診断ログで分かるよう、キャンパススクエアのページの題だけを残す
    if (this.service === 'campus' && !isLogin && !url && target.isAt(page)) {
      const u = new URL(target.url); // 開いたあとの URL には番号が残らないので、押したほうの番号を書く
      this.store.diag?.('Campus Square', `開いたページ: ${u.searchParams.get('_flowId') ?? u.pathname}「${title.slice(0, 40)}」`, !title.includes('エラー'));
      if (!title.includes('認証エラー')) this.target = null;
    }
    if (!url) return false;
    this.setMessage('ログインしたので、選んだページを開きます…');
    this.store.diag?.(this.service === 'moodle' ? 'Moodle' : 'Campus Square', `ログインのあと、選んだページを開き直しました: ${new URL(url).pathname}`, true);
    wc.loadURL(url).catch(() => {});
    return true;
  }

  async tryAutoLogin() {
    if (!this.store.prefs.autoLogin) return;
    const ctx = this.loginContext();
    if (!ctx || !ctx.creds) return;
    const wc = this.wc;
    if (!wc) return;
    if (await runAutoLogin(wc, ctx.spec, null, { submit: false, checkOnly: true }) !== 'login') return;
    if (wc.isDestroyed()) return;
    // 同じ失敗を繰り返さないよう、自動でボタンを押すのは30秒に1回まで
    const canSubmit = Date.now() - this.lastAutoSubmit > 30000;
    const r = await runAutoLogin(wc, ctx.spec, ctx.creds, { submit: canSubmit, checkOnly: false });
    if (r === 'submitted') { this.lastAutoSubmit = Date.now(); this.setMessage('自動ログインしています…'); }
    if (r === 'error') this.setMessage('ログインに失敗したようです。ID・パスワードを確認してください。');
  }
}

module.exports = { BrowserController };
