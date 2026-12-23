'use strict';
/* global S, V, navigate, render */
// 使い方の案内（押しながら覚えるツアー）。Mac 版 Sources/CampusHub/Views/Tour.swift と同じ手順・同じ文。
// - はじめて使う人（tourSeenVersion が空）：全体の案内（FULL）
// - もう使っている人：前に見た版より新しい版の「新しい機能」（WHATS_NEW）だけを紹介する（設定 showWhatsNew でオフにできる）
// - どちらも「スキップ」で終われる。終わったら（飛ばしても）今の版を tourSeenVersion に入れ、同じ版では二度と出さない
// - 「〜を押してみてください」の手順は、実際に押すと次へ進む（光っているところだけ押せる）

const TourPlan = (() => {
  /**
   * 手順。target：光らせる場所（無ければ画面の真ん中に出す）、section／mode：その画面へ移る、
   * until：利用者がこの操作をしたら次へ（ボタンの「次へ」は出さない）、gap：アプリ内ブラウザを下げて吹き出しの場所を作る
   * 文の {shortcut} は「AI に聞く」の近道（Windows は Ctrl+Shift+Space、Mac は ⌃⇧Space）
   */
  const STEPS = {
    welcome: { title: 'キャンパスハブへようこそ', text: 'Moodle と Campus Square をひとつにまとめたアプリです。1 分ほどで、実際に押しながら使い方を見ていきましょう。いつでも「スキップ」で終われます。' },
    login: { target: 'nav:settings', until: 'section:settings', title: 'まずはログイン情報', text: '学籍番号とパスワードを保存すると、Moodle と Campus Square に自動でログインします。「設定」を押してみてください。' },
    loginForm: { target: 'login', section: 'settings', title: 'ここに入れて保存', text: '学籍番号とパスワードを入れて「暗号化して保存」を押します。パスワードはこのパソコンの中にだけ、暗号化して保存されます（あとからでも大丈夫です）。' },
    home: { target: 'nav:home', until: 'section:home', title: 'ホーム', text: 'ホームには、今日の授業・やること・お知らせがまとまります。「ホーム」を押してみてください。' },
    moodle: { target: 'nav:moodle', until: 'section:moodle', title: 'Moodle もここで', text: 'Moodle の課題・締切・コースも見られます。「Moodle」を押してみてください。' },
    moodleBrowser: { target: 'mode:browser', section: 'moodle', until: 'mode:browser', title: 'Moodle をそのまま開く', text: '「ブラウザ」を押すと、Moodle の画面をアプリの中でそのまま使えます。ログインは自動です。押してみてください。' },
    moodleInside: { target: 'browser', section: 'moodle', mode: 'browser', gap: true, title: 'ここが Moodle です', text: '課題の提出や教材のダウンロードも、いつもの Moodle と同じようにできます。上の「まとめ」を押すと一覧に戻ります。' },
    campus: { target: 'nav:campusSquare', until: 'section:campusSquare', title: 'Campus Square', text: '時間割・休講・成績・出席キーワード登録はこちらです。「Campus Square」を押してみてください。' },
    attendance: { target: 'attendance', section: 'home', title: '出席登録', text: '授業の時間になると、出席を申告したかどうかをホームに出します。「出席を登録」を押すと、ログインと授業の選択までアプリが行うので、あとは先生が示した番号を選ぶだけです。' },
    ai: { target: 'ai', ai: true, title: 'AI に聞く', text: 'わからない問題は「AI に聞く」へ。{shortcut} で、どの画面からでも範囲を選んで聞けます（このパソコンの中の AI を使います）。' },
    done: { title: '準備完了', text: 'これで使い始められます。この案内は「設定」の「使い方の案内をもう一度見る」から、いつでも見られます。' },
    news: { title: '新しい機能のお知らせ', text: 'バージョン {version} で増えたものを紹介します：{features}。' },
    guide: { title: '使い方の案内', text: '使い方の案内を入れました。はじめての人には、最初に全体を案内します。「設定」の「使い方の案内をもう一度見る」から、いつでも全体を見られます。' },
    todayPlan: { target: 'today', section: 'home', ai: true, title: '今日の優先タスク', text: 'AI を使っている人のホームに、今日やるとよい課題を急ぐ順に 5 件まで、順位と優先度（最優先・高・中・低）つきで出します。順番はアプリが締切から決めています。' },
    aiCheck: { ai: true, title: '提出の確認に AI も', text: '提出したのに「未提出」と出ることがあったので、AI にも課題のページを読んで確かめてもらうようにしました。AI が提出済みと判断したものは「提出済み（AI が確認）」になり、まちがっていたら Moodle の「提出済み・回答済み」から戻せます。' },
    memory: { ai: true, title: 'AI のメモリを控えめに', text: 'AI のモデルは使うときだけ読み込み、使い終わったら降ろすようにしました。ほかのアプリと一緒に使っても重くならないよう、モデルが使うメモリはパソコンの半分までにしています。' },
    math: { ai: true, title: '数学の問題も正確に', text: 'AI に聞くで、微分・積分・極限・方程式・行列の計算をアプリが正確に行うようにしました。答えは分数や √ で書けるときはその形でも出します。「解き方」では、使う公式や途中の式を省かずに説明します。' },
    formCheck: { title: 'フォームの提出を確認', text: 'Google フォームの課題を、届いた「回答のコピー」のメールと照らし合わせて「回答済み」にします。Mac 版は「設定」の「Google フォームの提出確認」をオンにすると「メール」から、Windows 版は Gmail をつなぐと確かめます。控えが見つからないフォームは、締切を過ぎても 14 日間は一覧に残ります。' },
    draft: { title: '下書きのままの課題', text: 'ファイルを上げただけで「課題を提出する」を押していない課題は、「下書きのまま（未提出）」と出すようにしました。' },
    newsDone: { title: '紹介は以上です', text: '新しい版が出るたびに、増えた機能をここで紹介します（「設定」でオフにもできます）。' },
  };

  /** はじめての人の案内 */
  const FULL = ['welcome', 'login', 'loginForm', 'home', 'moodle', 'moodleBrowser', 'moodleInside', 'campus', 'attendance', 'ai', 'done'];

  /** 版ごとの新しい機能（新しい版を足すときは、ここに足す。手順は STEPS に） */
  const WHATS_NEW = [
    { version: '0.12.0', steps: ['attendance', 'guide'] },
    { version: '0.13.0', steps: ['draft', 'todayPlan', 'aiCheck', 'memory'] },
    { version: '0.14.0', steps: ['math'] },
    { version: '0.15.0', steps: ['formCheck'] },
  ];

  /** 「0.12.0」の大小（数字の並びで比べる。読めない部分は 0） */
  function compare(a, b) {
    const x = String(a ?? '').split('.').map(n => parseInt(n, 10) || 0), y = String(b ?? '').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] ?? 0) - (y[i] ?? 0);
      if (d) return d < 0 ? -1 : 1;
    }
    return 0;
  }

  /**
   * 何を案内するか。seen：前に見た版（はじめての人は ''）。
   * 戻り値：null（出さない）／{ kind: 'full' | 'news', steps, version, features }
   */
  function plan(seen, current, showWhatsNew = true) {
    if (!seen) return { kind: 'full', steps: FULL.slice(), version: current, features: [] };
    if (!showWhatsNew) return null;
    const vs = WHATS_NEW.filter(v => compare(v.version, seen) > 0 && compare(v.version, current) <= 0);
    if (!vs.length) return null;
    const steps = [...new Set(vs.flatMap(v => v.steps))];
    const version = vs[vs.length - 1].version;
    return { kind: 'news', steps: ['news', ...steps, 'newsDone'], version, features: steps.map(s => STEPS[s].title) };
  }

  /** 文の {…} を埋める */
  const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

  /** 今まで使っていた人（設定はあるが、案内の版の記録が無い）は、案内を入れる前の版を見たことにする */
  const BEFORE_TOUR = '0.11.0';

  return { STEPS, FULL, WHATS_NEW, compare, plan, fill, BEFORE_TOUR };
})();

// MARK: - 画面（Windows 版だけ。DOM が無いところ＝試験では使わない）

const Tour = (() => {
  let cur = null; // { kind, steps, i, version, features }
  let started = false;

  const el = () => document.getElementById('tour');

  /** 光らせる場所 */
  function targetEl(t) {
    if (!t) return null;
    if (t.startsWith('nav:')) return document.querySelector(`#sidebar [data-act="go"][data-s="${t.slice(4)}"]`);
    if (t === 'mode:browser') return document.querySelector('#top .seg [data-m="browser"]');
    if (t === 'browser') return document.getElementById('bview');
    if (t === 'ai') return document.querySelector('#sidebar [data-act="aiOpen"]');
    return document.querySelector(`[data-tour="${t}"]`);
  }

  /** until の操作をしたか */
  function reached(u) {
    if (!u) return false;
    if (u.startsWith('section:')) return V.selection === u.slice(8);
    if (u === 'mode:browser') return (V.selection === 'moodle' ? V.moodleMode : V.campusMode) === 'browser';
    return false;
  }

  function finish() {
    cur = null;
    document.body.classList.remove('tour-gap');
    el()?.remove();
    if (S?.appVersion) hub.act('setPref', 'tourSeenVersion', S.appVersion);
    render();
  }

  function go(i) {
    if (!cur) return;
    // 使えない手順（AI に聞くがオフ）は飛ばす
    while (i < cur.steps.length && TourPlan.STEPS[cur.steps[i]].ai && !S.prefs.aiEnabled) i++;
    if (i >= cur.steps.length) return finish();
    cur.i = Math.max(0, i);
    const st = TourPlan.STEPS[cur.steps[cur.i]];
    // section はその手順の前提の画面（until の手順でも、押す場所が見えるように先に移る）
    if (st.target === 'login') V.settingsTab = 'login';
    if (st.section && V.selection !== st.section) navigate(st.section, st.mode);
    else if (st.mode && (st.section === 'moodle' ? V.moodleMode : V.campusMode) !== st.mode) navigate(st.section, st.mode);
    render();
  }

  function start(kind) {
    if (!S) return;
    const p = kind === 'full' ? TourPlan.plan('', S.appVersion) : TourPlan.plan(S.prefs.tourSeenVersion, S.appVersion, S.prefs.showWhatsNew);
    if (!p) { if (S.prefs.tourSeenVersion !== S.appVersion) hub.act('setPref', 'tourSeenVersion', S.appVersion); return; }
    cur = { ...p, i: 0 };
    if (p.kind === 'full' && V.selection !== 'home') navigate('home');
    go(0);
  }

  /** 起動の演出が終わったら、出すものがあれば出す（起動につき一度） */
  function autoStart() {
    if (started) return;
    started = true;
    const wait = () => {
      if (document.getElementById('intro')) return setTimeout(wait, 300);
      setTimeout(() => start('auto'), 400);
    };
    wait();
  }

  /** 吹き出しの位置（光らせた場所の右、入らなければ下・上。画面の中に収める） */
  function place(bubble, r) {
    const W = innerWidth, H = innerHeight, bw = bubble.offsetWidth, bh = bubble.offsetHeight, m = 14;
    let x, y;
    if (!r) { x = (W - bw) / 2; y = (H - bh) / 2; }
    else if (r.right + m + bw <= W && r.width < W / 2) { x = r.right + m; y = r.top + r.height / 2 - bh / 2; }
    else if (r.bottom + m + bh <= H) { x = r.left + r.width / 2 - bw / 2; y = r.bottom + m; }
    else { x = r.left + r.width / 2 - bw / 2; y = r.top - m - bh; }
    bubble.style.left = `${Math.round(Math.min(Math.max(x, 10), W - bw - 10))}px`;
    bubble.style.top = `${Math.round(Math.min(Math.max(y, 10), H - bh - 10))}px`;
  }

  /** 画面を描いたあとに呼ぶ（app.js の render の最後） */
  function update() {
    if (!cur) return;
    const id = cur.steps[cur.i], st = TourPlan.STEPS[id];
    if (st.until && reached(st.until)) return go(cur.i + 1);
    // アプリ内ブラウザ（画面の上に重なる）を下げて、吹き出しの場所を作る
    const gap = !!st.gap && V.selection === st.section;
    if (document.body.classList.contains('tour-gap') !== gap) { document.body.classList.toggle('tour-gap', gap); render(); return; }

    let root = el();
    if (!root) {
      root = document.createElement('div');
      root.id = 'tour';
      root.addEventListener('click', e => {
        const a = e.target.closest('[data-tour-act]')?.dataset.tourAct;
        if (a === 'next') go(cur.i + 1);
        else if (a === 'back') {
          // 「押してみてください」の手順は、戻るとすぐ先へ進んでしまうので飛ばして戻る
          let j = cur.i - 1;
          while (j > 0 && TourPlan.STEPS[cur.steps[j]].until) j--;
          if (TourPlan.STEPS[cur.steps[cur.i]].mode) navigate(V.selection, 'summary');
          go(j);
        }
        else if (a === 'skip') finish();
      });
      document.body.appendChild(root);
    }
    const t = targetEl(st.target);
    const r0 = t?.getBoundingClientRect();
    const r = r0 && r0.width > 0 && r0.height > 0 ? { left: r0.left - 6, top: r0.top - 6, right: r0.right + 6, bottom: r0.bottom + 6, width: r0.width + 12, height: r0.height + 12 } : null;
    const vars = { shortcut: S.ai?.shortcut || 'Ctrl+Shift+Space', version: cur.version, features: cur.features.join('・') };
    const n = cur.steps.length;
    // 光らせた場所のまわりを暗くする（4 枚。真ん中は押せる）
    const dims = r
      ? [[0, 0, innerWidth, r.top], [0, r.bottom, innerWidth, innerHeight - r.bottom], [0, r.top, r.left, r.height], [r.right, r.top, innerWidth - r.right, r.height]]
      : [[0, 0, innerWidth, innerHeight]];
    root.innerHTML = dims.map(([x, y, w, h]) => `<div class="tdim" style="left:${x}px;top:${y}px;width:${Math.max(0, w)}px;height:${Math.max(0, h)}px"></div>`).join('')
      + (r ? `<div class="tring" style="left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px"></div>` : '')
      + `<div class="tbubble" role="dialog" aria-label="${esc(st.title)}"><div class="tstep">${cur.kind === 'news' ? '新しい機能' : '使い方の案内'}　${cur.i + 1} / ${n}</div>`
      + `<h3>${esc(st.title)}</h3><p>${esc(TourPlan.fill(st.text, vars))}</p>`
      + (st.until ? `<div class="thint">${icon('sparkle')}光っているところを押すと、次へ進みます</div>` : '')
      + '<div class="trow">'
      + `<button class="btn soft" data-tour-act="skip">${cur.i === n - 1 ? '閉じる' : 'スキップ'}</button><span style="flex:1"></span>`
      + (cur.i > 0 ? `<button class="btn soft" data-tour-act="back">戻る</button>` : '')
      + `<button class="btn ${st.until ? 'soft' : 'primary'}" data-tour-act="next">${cur.i === n - 1 ? '始める' : st.until ? 'とばす' : '次へ'}</button>`
      + '</div></div>';
    place(root.querySelector('.tbubble'), r);
  }

  return { start, autoStart, update, get active() { return !!cur; } };
})();

if (typeof module !== 'undefined') module.exports = { TourPlan };
