'use strict';
/* global Intro, introUnit */
// 全画面の背景（Mac版 Intro/HomeSky.swift と同じ数・色・計算）。起動の演出と同じ星と花びらに、光の粒ときらめきを足す。
// コマ数は画面の更新速度に合わせる。起動の演出中・ほかのアプリを使っているあいだは描かない。「アニメーション効果」を切っているときは動かさない。

/** きらめきの強さ（0〜1）。5〜9 秒ごとに、その中の一部の時間だけ光る */
function skyGlint(i, time, still = false) {
  if (still) return 0.5;
  const x = time / (5 + 4 * introUnit(i, 34)) + introUnit(i, 35);
  const s = Math.sin((x - Math.floor(x)) * 2 * Math.PI);
  return s > 0 ? s * s * s : 0;
}

const Sky = (() => {
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fract = x => x - Math.floor(x);
  let drawnKey = null;

  function draw(canvas) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, devicePixelRatio || 1), c = canvas.getContext('2d');
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const dark = matchMedia('(prefers-color-scheme: dark)').matches, stop = still();
    const t = stop ? 0 : Date.now() / 1000 % 100000;
    const star = dark ? [204, 227, 255] : [143, 168, 240];
    const rgba = a => `rgba(${star.join(',')},${a})`;
    Intro.stars(c, w, h, t, dark ? 0.9 : 0.7, stop, 170, rgba(1));
    // 光の粒（ゆっくり昇る）
    for (let i = 0; i < 24; i++) {
      const a = introUnit(i, 1), b = introUnit(i, 2), cc = introUnit(i, 3), d = introUnit(i, 4);
      const p = fract(t / (22 + 16 * a) + b);
      const tw = 0.5 + 0.5 * Math.sin(t * (0.8 + cc) + a * 6.28);
      const r = (2 + 4 * d) * 1.5;
      const x = fract(cc + 0.02 * Math.sin(t * (0.3 + 0.3 * cc) + d * 6.28)) * w, y = (1.05 - 1.1 * p) * h;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(1)); g.addColorStop(1, rgba(0));
      c.globalAlpha = (0.25 + 0.55 * tw) * Math.min(1, Math.min(p, 1 - p) * 8) * (dark ? 0.8 : 0.6);
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    }
    // 十字のきらめき
    c.save();
    c.fillStyle = c.shadowColor = dark ? '#fff' : rgba(1); c.shadowBlur = 8 * dpr;
    for (let i = 0; i < 22; i++) {
      const g = skyGlint(i, t, stop);
      if (g <= 0.01) continue;
      const x = introUnit(i, 31) * w, y = introUnit(i, 32) * h;
      const r = (5 + 6 * introUnit(i, 33)) * (0.5 + 0.5 * g), k = r * 0.1;
      c.globalAlpha = g * 0.9;
      c.beginPath(); c.moveTo(x, y - r);
      for (const [dx, dy] of [[k, -k], [r, 0], [k, k], [0, r], [-k, k], [-r, 0], [-k, -k]]) c.lineTo(x + dx, y + dy);
      c.closePath(); c.fill();
    }
    c.restore();
    Intro.petals(c, w, h, t, dark ? 0.8 : 0.7, 34, dark ? 'rgb(184,214,255)' : 'rgb(140,189,250)');
    c.globalAlpha = 1;
  }

  function tick() {
    requestAnimationFrame(tick);
    const canvas = document.getElementById('sky');
    if (!canvas) return;
    const key = `${innerWidth}x${innerHeight}:${matchMedia('(prefers-color-scheme: dark)').matches}`;
    const frozen = still() || !document.hasFocus() || !!document.getElementById('intro');
    if (frozen && drawnKey === key) return; // 止めているあいだは描き直さない（大きさ・昼夜が変わったときだけ描く）
    drawnKey = key;
    draw(canvas);
  }
  return { start: () => requestAnimationFrame(tick) };
})();

if (typeof module !== 'undefined') module.exports = { skyGlint };
