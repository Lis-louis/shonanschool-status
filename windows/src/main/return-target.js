'use strict';
// ログインが切れているときに押したリンクへ、ログインのあとで戻るための覚え書き（Mac 版 Web/ReturnTarget.swift と同じ）。
// キャンパススクエアは、未ログインで各ページを直接開くと「認証エラー」→ ポータルのログイン画面に移し、
// ログイン後はポータルのトップに出る（押したページには戻らない。2026-12-14 確認）。

const LOGIN_WITHIN = 60e3; // 押してからこの時間のうちにログイン画面が出たら、そのリンクのためのログインとみなす
const EXPIRES = 300e3; // 手で入力する人のために待つ時間

class ReturnTarget {
  constructor(url, at = Date.now()) {
    this.url = url;
    this.at = at;
    this.sawLogin = false;
    this.done = false;
  }

  /** 目的のページに着いているか（ポータルのトップはクエリの有無を区別しない） */
  isAt(page) {
    let a, b;
    try { a = new URL(this.url); b = new URL(page); } catch { return false; }
    const path = u => u.pathname.replace(/\/+$/, '');
    if (a.host !== b.host || path(a) !== path(b)) return false;
    if (a.pathname.endsWith('/portal.do')) return true;
    // キャンパススクエアは、開けると URL を _flowExecutionKey だけの形に書き換える（2026-12-14 確認）
    if (a.pathname.endsWith('/campussquare.do') && !b.searchParams.has('_flowId') && b.searchParams.has('_flowExecutionKey')) return true;
    return [...a.searchParams].every(([k, v]) => b.searchParams.get(k) === v);
  }

  /** ページを読み終わるたびに呼ぶ。開き直すページがあればその URL を返す（一度だけ） */
  step({ url, title = '', isLogin, now = Date.now() }) {
    if (this.done) return null;
    if (now - this.at > (this.sawLogin ? EXPIRES : LOGIN_WITHIN)) { this.done = true; return null; }
    if (isLogin) { this.sawLogin = true; return null; }
    if (title.includes('認証エラー')) return null; // このあとログイン画面に移る
    if (this.isAt(url)) { this.done = true; return null; }
    if (!this.sawLogin) return null;
    this.done = true;
    let same = false;
    try { same = new URL(url).host === new URL(this.url).host; } catch {}
    return same ? this.url : null;
  }
}

module.exports = { ReturnTarget };
