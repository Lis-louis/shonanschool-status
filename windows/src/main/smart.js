'use strict';
// AI（lisorizon-winX）を使う人向けの機能：大学メール（Gmail）の整理・フォームの控えメールでの回答確認・今日のタスク。
// - どれも AI を使えるとき（設定の「AI に聞く」がオンで、lisorizon-winX と返答用のモデルが入っている）だけ動く。
//   AI が無い人には出さない（言葉で仕分けるなどの代わりも出さない。利用者が決めた：2026-12-10）
// - Gmail は、使う人が Google Cloud で作ったクライアントで、読み取り専用（gmail.readonly）
// - メールの本文と AI の結果はメモリの中だけ（ファイルに残さない）。AI に送る先は 127.0.0.1 の lisorizon-winX だけ
// - AI は裏で 1 つずつ。いちばん軽いモデルで、考える時間なし（AI に聞くの窓で聞いているあいだは待つ）
// Mac 版 Store/Smart.swift と同じ動き。

const { GoogleAuth, GoogleAuthError, GmailClient } = require('./google');
const { GoogleSecrets } = require('./secrets');
const { plainText } = require('./parsers');
const WinX = require('./winx');
const MailAI = require('./mail-ai');
const { todos, TodayPlan } = require('../renderer/logic');

const loading = () => ({ state: 'loading' });
const loaded = value => ({ state: 'loaded', value });
const notConfigured = message => ({ state: 'notConfigured', message });
const failed = message => ({ state: 'failed', message });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MAX_MAILS = 40; // 取るメールの数
const MAX_AI_MAILS = 25; // AI に読ませるメールの数（新しい順）
const MAX_SUBMIT_CHECKS = 12; // AI に提出状況を確かめてもらう課題の数（1 回の読み込みで）
const DAY = 86400e3;

/** "山田 太郎 <taro@example.jp>" → ["山田 太郎", "taro@example.jp"] */
function parseFrom(raw) {
  const lt = raw.lastIndexOf('<'), gt = raw.lastIndexOf('>');
  if (lt >= 0 && gt > lt) {
    const addr = raw.slice(lt + 1, gt);
    const name = raw.slice(0, lt).trim().replace(/^"+|"+$/g, '');
    return [name || addr, addr];
  }
  const t = raw.trim();
  return [t, t];
}

/** Gmail API の応答を画面用のメールにする（分類は AI が付ける） */
function convertGmail(m, trustedDomain) {
  const headers = m.payload?.headers ?? [];
  const h = n => headers.find(x => x.name.toLowerCase() === n.toLowerCase())?.value ?? '';
  const [name, address] = parseFrom(h('From'));
  const domain = String(trustedDomain || '').toLowerCase();
  const senderDomain = address.toLowerCase().split('@').pop() ?? '';
  return {
    id: m.id, threadId: m.threadId, subject: h('Subject') || '（件名なし）', from: name, fromAddress: address,
    date: Number(m.internalDate ?? 0), snippet: plainText(m.snippet ?? ''), unread: (m.labelIds ?? []).includes('UNREAD'),
    isFromSchool: !!domain && (senderDomain === domain || senderDomain.endsWith('.' + domain)),
  };
}

class Smart {
  /** @param {import('./store').AppStore} store */
  constructor(store) {
    this.store = store;
    this.google = new GoogleAuth();
    this.googleBusy = false;
    this.refreshSecrets();
    this.mail = notConfigured('');
    /** AI の結果（メールの id → { category, summary, todo, due, overdue }）と本文。メモリの中だけ */
    this.ai = new Map();
    this.bodies = new Map();
    /** 裏で AI に頼んでいることの様子 */
    this.work = { running: false, pending: 0, error: null };
    this.receipts = null; // [{ text, date }]（フォームの控えメール）
    /** 今日のタスクのひとこと：{ key, summary, tips, loading, error } */
    this.today = { key: '', summary: '', tips: {}, loading: false, error: null };
    this.todayTimer = null;
    this.chain = Promise.resolve();
    this.queued = 0;
    /** 提出の確認の結果（URL＋ページの文 → 根拠の文か null）。メモリの中だけ */
    this.submitAI = new Map();
    WinX.keeper.onLog = (m, ok) => store.diag('AI', m, ok);
  }

  // MARK: - 使えるか

  /** AI を使えるか（「AI に聞く」がオンで、lisorizon-winX と返答用のモデルが入っている） */
  get ready() {
    const w = this.store.assist?.winx;
    return !!this.store.prefs.aiEnabled && !!w?.installed && WinX.tierPlan(w).some(t => t.installed);
  }

  /** AI を使えるようになった（lisorizon-winX とモデルを入れた・設定でオンにした）ら、メールと今日のタスクを読む */
  readyChanged() {
    const r = this.ready;
    if (r === this.lastReady) return;
    this.lastReady = r;
    // 起動直後は、lisorizon-winX の様子が分かる前に読み込みが始まる。分かった時点でまだ読んでいなければ読む
    if (r && this.mail.state !== 'loaded' && this.mail.state !== 'loading') this.loadMail();
    if (r) this.scheduleToday(0);
    if (r && this.store.moodle.state === 'loaded') this.checkSubmissions(this.store.moodle.value, this.store.pageTexts);
    this.store.emit();
  }

  refreshSecrets() {
    this.hasRefreshToken = GoogleSecrets.read('refreshToken') != null;
    this.hasClientSecret = GoogleSecrets.read('clientSecret') != null;
  }

  get googleSignedIn() { return this.hasRefreshToken; }
  get googleClientReady() { return !!this.store.config.mail.googleClientID && this.hasClientSecret; }

  snapshot() {
    return {
      mail: this.mailView(), aiReady: this.ready,
      google: { signedIn: this.googleSignedIn, clientReady: this.googleClientReady, busy: this.googleBusy },
      smartWork: this.work, today: this.today,
    };
  }

  /** 画面に渡すメール（本文は渡さない。AI の結果を付ける） */
  mailView() {
    if (this.mail.state !== 'loaded') return this.mail;
    const v = this.mail.value;
    return loaded({ ...v, messages: v.messages.map(m => ({ ...m, ai: this.ai.get(m.id) ?? (MailAI.needsAI(m) ? null : { category: 'other', summary: '', todo: '', due: null, overdue: false }) })) });
  }

  // MARK: - Google

  saveClient(id, secret) {
    const i = String(id ?? '').trim(), s = String(secret ?? '').trim();
    if (!i.endsWith('.apps.googleusercontent.com')) return 'クライアントIDは「….apps.googleusercontent.com」の形です。';
    if (!s) return 'クライアントシークレットを入力してください。';
    // 以前の版の Google の情報を消す処理が、これから保存するものを消さないように
    this.store.mailDataRemoved = true;
    if (!GoogleSecrets.save('clientSecret', s)) return 'このPCでは暗号化した保存が使えません。';
    this.refreshSecrets();
    this.store.config.mail.googleClientID = i;
    this.store.save();
    this.store.setToast('Googleのクライアント情報を保存しました');
    return null;
  }

  async signIn() {
    if (this.googleBusy) return;
    this.googleBusy = true;
    this.store.emit();
    try {
      this.store.diag('メール', 'ブラウザでGoogleのログインを開きました');
      await this.google.signIn(this.store.config.mail.googleClientID, this.store.config.mail.address);
      this.refreshSecrets();
      this.store.diag('メール', 'Googleとの連携が完了しました');
      this.store.setToast('Googleと連携しました');
      await this.loadMail();
    } catch (e) {
      this.store.diag('メール', `Googleのログインに失敗: ${e.message}`, false);
      this.store.setToast(e.message);
    } finally {
      this.googleBusy = false;
      this.store.emit();
    }
  }

  cancel() { this.google.cancel(); }

  signOut() {
    this.google.signOut();
    this.refreshSecrets();
    this.ai.clear();
    this.bodies.clear();
    this.receipts = null;
    this.mail = notConfigured('Googleとの連携を解除しました。');
    this.store.setToast('Googleとの連携を解除しました');
  }

  // MARK: - 読み込み（store.refresh から）

  /** メールを読み、AI に整理を頼む（裏で）。AI を使えないときは何もしない */
  async loadMail() {
    if (!this.ready) { this.mail = notConfigured(''); return; }
    if (this.store.prefs.useSampleData) {
      const s = require('./sample').mail(this.store.config.trustedDomain);
      for (const m of s.messages) this.ai.set(m.id, m.ai);
      this.mail = loaded({ ...s, messages: s.messages.map(({ ai, ...m }) => m) });
      this.store.emit();
      return;
    }
    if (!this.googleSignedIn) {
      this.mail = notConfigured(this.googleClientReady
        ? 'Googleと連携していません。設定 → メール →「Googleでログイン」を押してください。'
        : 'メールを読み込むには、設定 → メール でGoogleとの連携を設定してください。');
      this.store.emit();
      return;
    }
    this.mail = loading();
    this.store.emit();
    try {
      const token = await this.google.validAccessToken(this.store.config.mail.googleClientID);
      const client = new GmailClient(token);
      const r = await client.fetch(this.store.config.mail.searchQuery, MAX_MAILS);
      const messages = r.messages.map(m => convertGmail(m, this.store.config.trustedDomain)).sort((a, b) => b.date - a.date);
      // 消えたメールの結果は捨てる
      const ids = new Set(messages.map(m => m.id));
      for (const k of [...this.ai.keys()]) if (!ids.has(k)) this.ai.delete(k);
      for (const k of [...this.bodies.keys()]) if (!ids.has(k)) this.bodies.delete(k);
      // AI に読ませるメールの本文（まだ読んでいないものだけ）
      const targets = messages.filter(m => MailAI.needsAI(m) && !this.ai.has(m.id)).slice(0, MAX_AI_MAILS);
      for (const m of targets) {
        if (this.bodies.has(m.id)) continue;
        try { this.bodies.set(m.id, await client.body(m.id)); } catch { this.bodies.set(m.id, ''); }
      }
      this.mail = loaded({ email: r.email, messages, unreadCount: r.unread });
      this.store.diag('メール', `${messages.length}通を取得（未読 ${r.unread}・AI が読むもの ${targets.length}通）`);
      try { this.receipts = await client.formReceipts(); } catch (e) { this.receipts = null; this.store.diag('メール', `フォームの控えメールを読めませんでした: ${e.message}`, false); }
      this.store.emit();
      this.classify();
      // コースのページのフォームを先に読み終えていたら、ここで照合する
      const snap = this.store.moodle.value;
      if (snap && !snap.formsLoading) this.matchReceipts(snap);
    } catch (e) {
      if (e instanceof GoogleAuthError && e.kind === 'notSignedIn') { this.refreshSecrets(); this.mail = notConfigured(e.message); }
      else { this.store.diag('メール', e.message, false); this.mail = failed(e.message); }
      this.store.emit();
    }
  }

  // MARK: - AI に頼む（裏で 1 つずつ）

  /** 頼みごとを順に並べる（同時に 2 つ頼まない）。並んでいるものが無くなったら、少し待ってモデルを降ろす */
  enqueue(fn) {
    if (this.queued++ === 0) WinX.keeper.begin('background');
    const done = () => { if (--this.queued === 0) WinX.keeper.end('background', WinX.RELEASE_AFTER_BACKGROUND_MS); };
    const run = this.chain.then(fn, fn).finally(done);
    this.chain = run.catch(() => {});
    return run;
  }

  /** AI に聞いて、答えの文をまるごと返す。いちばん軽いモデル・考える時間なし */
  async ask(messages, maxTokens = 1200) {
    // AI に聞くの窓で聞いているあいだは待つ（学生の質問を先に）
    for (let i = 0; i < 600 && this.store.assist?.busy; i++) await sleep(1000);
    if (!(await WinX.status())) {
      if (!WinX.exePath() || !(await WinX.start(60000))) throw new Error('lisorizon-winX を起こせませんでした');
      await this.store.assist?.refresh();
    }
    const order = WinX.modelOrder(this.store.assist?.winx ?? {});
    const model = order.at(-1);
    if (!model) throw new Error('返答に使うモデルがありません');
    let text = '';
    await WinX.keeper.use(model);
    await WinX.chat({ model, messages, think: false, maxTokens }, { signal: AbortSignal.timeout(180000), onDelta: d => { text += d.content; } });
    return text;
  }

  setWork(w) { this.work = { ...this.work, ...w }; this.store.emit(); }

  /** まだ AI が読んでいない大学・Moodle のメールを、3 通ずつ読ませる */
  classify() {
    return this.enqueue(async () => {
      if (!this.ready || this.mail.state !== 'loaded') return;
      const todo = () => this.mail.value.messages.filter(m => MailAI.needsAI(m) && !this.ai.has(m.id) && this.bodies.has(m.id));
      let left = todo();
      if (!left.length) return;
      this.setWork({ running: true, pending: left.length, error: null });
      let ok = 0, ng = 0;
      while (left.length && this.ready) {
        const batch = left.slice(0, MailAI.BATCH).map(m => ({ ...m, body: this.bodies.get(m.id) }));
        try {
          const res = MailAI.parseMailAnswer(await this.ask(MailAI.mailMessages(batch)), batch);
          for (const r of res) this.ai.set(r.id, r.ai);
          ok += res.length;
          // 読めなかったメールは、次の読み込みまで「読めなかった」として置いておく（何度も頼まない）
          for (const m of batch) if (!this.ai.has(m.id)) { this.ai.set(m.id, { category: null, summary: '', todo: '', due: null, overdue: false, failed: true }); ng++; }
        } catch (e) {
          this.store.diag('AI', `メールの整理に失敗: ${e.message}`, false);
          this.setWork({ running: false, error: e.message });
          return;
        }
        left = todo();
        this.setWork({ pending: left.length });
      }
      this.store.diag('AI', `メールを整理しました（${ok}通${ng ? `・読めなかった ${ng}通` : ''}）`);
      this.setWork({ running: false, pending: 0 });
      this.scheduleToday();
    });
  }

  /**
   * フォームの課題を、控えメールで「回答済み」にする。名前がそのまま入っているものはすぐに、
   * 残りは AI に照らし合わせてもらう（store.scanCourseForms のあとに呼ぶ）
   */
  matchReceipts(snap) {
    return this.enqueue(async () => {
      if (!this.ready || !this.receipts?.length || !snap) return;
      const forms = [...snap.deadlines, ...(snap.forms ?? [])].filter(d => d.status === 'form');
      if (!forms.length) return;
      let byName = 0, byAI = 0;
      for (const d of forms) if (MailAI.hasReceipt(d, this.receipts)) { d.status = 'formReceipt'; byName++; }
      const rest = forms.filter(d => d.status === 'form').slice(0, 20);
      if (rest.length) {
        try {
          const receipts = this.receipts.slice(0, 30);
          const hit = MailAI.parseReceiptAnswer(await this.ask(MailAI.receiptMessages(rest, receipts), 600), rest, receipts);
          for (const i of hit) { rest[i].status = 'formReceipt'; byAI++; }
        } catch (e) {
          this.store.diag('AI', `フォームの控えメールの照合に失敗: ${e.message}`, false);
        }
      }
      // 同じ課題の通知も回答済みにする
      const byURL = new Map(snap.deadlines.filter(d => d.url).map(d => [d.url, d.status]));
      for (const n of snap.notices ?? []) if (n.url && byURL.get(n.url) === 'formReceipt') n.status = 'formReceipt';
      this.store.diag('メール', `フォームの控えメール ${this.receipts.length}通と照合：${forms.length}件のうち ${byName + byAI}件が回答済み（名前で ${byName}件・AI で ${byAI}件）`);
      this.store.updateNotifications();
      this.store.emit();
      this.scheduleToday();
    });
  }

  // MARK: - 提出の確認（AI でも）

  /**
   * プログラムで「未提出」「判定できない」になった今週の課題を、AI にページの文を読ませて確かめる。
   * AI が「提出済み」と言い、その根拠の文がページに本当にあるときだけ submittedAI にする（未提出にはしない）。
   * 同じページの文は 2 度聞かない。学生が「取り消す」を押した課題は聞かない
   * @param {Map<string, string>} pages  ページの URL → 提出状況の部分の文（store.checkSubmissions）
   */
  checkSubmissions(snap, pages) {
    return this.enqueue(async () => {
      if (!this.ready || !snap || !pages?.size) return;
      const now = Date.now();
      const rejected = this.store.aiSubmitRejected ?? new Set();
      const cands = snap.deadlines.filter(d => d.url && pages.has(d.url) && ['notSubmitted', 'unknown'].includes(d.status) && !rejected.has(d.url)
        && d.due > now - 14 * DAY && d.due < now + 8 * DAY).slice(0, MAX_SUBMIT_CHECKS);
      if (!cands.length) return;
      const key = d => d.url + '\n' + pages.get(d.url);
      const mark = (d, evidence) => { d.aiPrev = d.status; d.status = 'submittedAI'; d.aiEvidence = evidence; };
      const ask = [];
      for (const d of cands) {
        if (!this.submitAI.has(key(d))) ask.push(d);
        else if (this.submitAI.get(key(d))) mark(d, this.submitAI.get(key(d)));
      }
      let failed = null;
      for (let i = 0; i < ask.length && this.ready; i += MailAI.SUBMIT_BATCH) {
        const batch = ask.slice(i, i + MailAI.SUBMIT_BATCH);
        const list = batch.map(d => ({ title: d.title, course: d.course, text: pages.get(d.url) }));
        try {
          const res = MailAI.parseSubmitAnswer(await this.ask(MailAI.submitMessages(list), 500), list);
          batch.forEach((d, j) => { this.submitAI.set(key(d), res[j]); if (res[j]) mark(d, res[j]); });
        } catch (e) { failed = e.message; break; }
      }
      const marked = cands.filter(d => d.status === 'submittedAI');
      // 同じ課題の通知も
      const byURL = new Map(marked.map(d => [d.url, d]));
      for (const n of snap.notices ?? []) if (n.url && byURL.has(n.url) && ['notSubmitted', 'unknown'].includes(n.status)) { n.aiPrev = n.status; n.status = 'submittedAI'; }
      for (const d of marked) this.store.diag('AI', `提出済みと判断：${d.title}（根拠「${d.aiEvidence}」）`, true);
      this.store.diag('AI', `提出状況を AI でも確認：${cands.length}件のうち ${marked.length}件が提出済み${failed ? `（途中で失敗: ${failed}）` : ''}`, !failed);
      if (marked.length) {
        this.store.updateNotifications();
        this.store.emit();
        this.scheduleToday();
      }
    });
  }

  // MARK: - 今日のタスク

  /** 今日のタスク（順番はアプリが決める。画面と同じ計算） */
  todayItems(now = Date.now()) {
    const s = this.store;
    const S = { moodle: s.moodle, campus: s.campus, doneIDs: [...s.doneIDs], config: s.config, prefs: s.prefs, mail: this.mailView(), aiReady: this.ready, monthItems: {} };
    return TodayPlan.pick(todos(S, false, now, { thisWeek: true }), now);
  }

  /** 組み合わせが変わったら、少し待ってからひとことを作り直す */
  scheduleToday(delay = 3000) {
    clearTimeout(this.todayTimer);
    this.todayTimer = setTimeout(() => this.makeToday(), delay);
  }

  makeToday(force = false) {
    return this.enqueue(async () => {
      if (!this.ready || this.store.moodle.state !== 'loaded') return;
      const now = Date.now();
      const items = this.todayItems(now);
      const key = TodayPlan.key(items, now);
      if (!force && key === this.today.key && !this.today.error) return;
      if (!items.length) { this.today = { key, summary: '', tips: {}, loading: false, error: null }; this.store.emit(); return; }
      this.today = { ...this.today, loading: true, error: null };
      this.store.emit();
      try {
        const slots = TodayPlan.slots(this.store.campus.value?.timetable, this.store.prefs.periodTimes, now);
        const r = MailAI.parseTodayAnswer(await this.ask(MailAI.todayMessages(items, slots, now), 800), items);
        if (!r) throw new Error('AI の答えを読めませんでした');
        this.today = { key, summary: r.summary, tips: r.tips, loading: false, error: null };
      } catch (e) {
        this.store.diag('AI', `今日のタスクのひとことを作れませんでした: ${e.message}`, false);
        this.today = { key, summary: '', tips: {}, loading: false, error: e.message };
      }
      this.store.emit();
    });
  }
}

module.exports = { Smart, parseFrom, convertGmail, MAX_MAILS, MAX_AI_MAILS };
