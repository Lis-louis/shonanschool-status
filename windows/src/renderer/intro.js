'use strict';
// 起動の演出（Mac版 Sources/CampusHub/Intro と同じ時刻・計算。もとは鈴 AI）。
// 夜空 → 星 → 光の筋 → 光の輪とロゴ → 花びら → 言葉 → 光が包んで、そのままアプリへ。クリックか Esc で飛ばせる。

const IntroTimeline = {
  standard: { sky: 0, stars: 0.2, beam: 0.35, rings: 0.85, logo: 1.0, petals: 1.1, words: 2.0, tagline: 3.1, bloom: 3.75, bloomLength: 0.55, reveal: 4.3, revealLength: 0.5 },
  /** 「アニメーション効果」を切っているとき：短く、光で包まない */
  reduced: { sky: 0, stars: 0, beam: 0, rings: 0, logo: 0.1, petals: 99, words: 0.1, tagline: 0.1, bloom: 99, bloomLength: 0, reveal: 1.1, revealLength: 0.45 },
  total: t => t.reveal + t.revealLength,
  flashes: t => t.bloomLength > 0 && t.bloom < t.reveal,
  ramp(t, start, length) {
    if (!(length > 0)) return t >= start ? 1 : 0;
    const x = Math.min(1, Math.max(0, (t - start) / length));
    return x * x * (3 - 2 * x);
  },
};

/** 0〜1 のばらつき（番号と種から決まる。Mac版の Drift.unit と同じ値） */
const introUnits = new Map();
function introUnit(index, salt) {
  const key = index * 1000 + salt;
  if (introUnits.has(key)) return introUnits.get(key);
  const M = (1n << 64n) - 1n;
  let x = ((BigInt(index) * 73856093n ^ BigInt(salt) * 19349663n) + 0x9E3779B97F4A7C15n) & M;
  x = ((x ^ (x >> 30n)) * 0xBF58476D1CE4E5B9n) & M;
  x = ((x ^ (x >> 27n)) * 0x94D049BB133111EBn) & M;
  x ^= x >> 31n;
  const v = Number(x % 1000000n) / 1e6;
  introUnits.set(key, v);
  return v;
}

const Intro = (() => {
  const TAU = Math.PI * 2;
  const GLOW = a => `rgba(107,168,255,${a})`, PALE = a => `rgba(204,227,255,${a})`;
  const LINES = [[...'誰かの正解より、'], [...'自分の正解を。']];
  const TAG = 'その人らしい可能性のために';
  const SERIF = '"Yu Mincho", "游明朝", "Hiragino Mincho ProN", "MS PMincho", serif';
  const fract = x => x - Math.floor(x);

  function petalPath(c, s) {
    c.beginPath();
    c.moveTo(0, s * 0.85);
    c.bezierCurveTo(-s * 0.75, s * 0.35, -s * 0.7, -s * 0.75, -s * 0.12, -s * 0.9);
    c.quadraticCurveTo(0, -s * 0.72, s * 0.12, -s * 0.9);
    c.bezierCurveTo(s * 0.7, -s * 0.75, s * 0.75, s * 0.35, 0, s * 0.85);
    c.closePath();
  }
  function dot(c, x, y, r) { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }

  function stars(c, w, h, time, alpha, still, count = 110, color = PALE(1)) {
    c.fillStyle = color;
    for (let i = 0; i < count; i++) {
      const cc = introUnit(i, 3), d = introUnit(i, 4);
      const tw = 0.5 + 0.5 * Math.sin(time * (0.6 + 1.4 * cc) + d * 6.28);
      c.globalAlpha = alpha * (still ? 0.6 : 0.2 + 0.8 * tw);
      dot(c, introUnit(i, 1) * w, introUnit(i, 2) * h, 0.8 + 1.8 * d * d);
    }
    c.globalAlpha = 1;
  }

  function petals(c, w, h, time, alpha, count = 16, color = 'rgb(153,196,255)') {
    if (alpha <= 0) return;
    for (let i = 0; i < count; i++) {
      const a = introUnit(i, 1), b = introUnit(i, 2), cc = introUnit(i, 3), d = introUnit(i, 4);
      const progress = fract(time / (14 + 12 * b) + cc);
      const swing = Math.sin(time * (0.7 + 0.5 * d) + a * 6.28);
      const sway = 0.06 * swing + 0.02 * Math.sin(time * (1.9 + d) + b * 6.28);
      const flip = Math.cos(time * (1.2 + 1.3 * cc) + d * 6.28), s = 9 + 11 * d;
      c.save();
      c.globalAlpha = alpha * (0.45 + 0.45 * cc) * (flip < 0 ? 0.7 : 1);
      c.translate(fract(a + sway + 0.08 * progress) * w, (-0.05 + 1.1 * progress) * h);
      c.rotate(a * 6.28 + 0.9 * swing + time * (0.15 + 0.25 * b));
      c.scale(Math.max(0.12, Math.abs(flip)), 1);
      c.fillStyle = color; petalPath(c, s); c.fill();
      c.fillStyle = 'rgba(255,255,255,.35)'; c.beginPath(); c.ellipse(0, 0, s * 0.05, s * 0.55, 0, 0, TAU); c.fill();
      c.restore();
    }
  }

  function words(c, t, tl, side, cx, cy) {
    const R = IntroTimeline.ramp, size = Math.max(22, side * 0.04), tagSize = Math.max(13, side * 0.019);
    const lineH = size * 1.25, tagH = tagSize * 1.25;
    let y = cy - (lineH * 2 + size * 1.4 + tagH) / 2 + lineH / 2;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    LINES.forEach((chars, n) => {
      const from = n === 0 ? tl.words : tl.words + LINES[0].length * 0.065 + 0.1;
      const step = size * 1.22, x0 = cx - (chars.length - 1) * step / 2;
      c.font = `300 ${size}px ${SERIF}`;
      chars.forEach((ch, i) => {
        const at = from + i * 0.065, p = R(t, at, 0.45);
        if (p <= 0) return;
        c.save();
        c.globalAlpha = p * 0.95;
        c.fillStyle = '#fff';
        if (p < 1) c.filter = `blur(${3 * (1 - p)}px)`;
        c.shadowColor = GLOW(0.9 * p * (1 - R(t, at + 0.3, 0.6))); c.shadowBlur = 20;
        c.fillText(ch, x0 + i * step, y + 8 * (1 - p));
        c.restore();
      });
      y += lineH + size * 0.55;
    });
    const tag = R(t, tl.tagline, 0.6);
    if (tag <= 0) return;
    y += size * 0.3 - lineH / 2 + tagH / 2;
    c.save();
    c.font = `300 ${tagSize}px ${SERIF}`;
    const step = tagSize + 4, chars = [...TAG], tw = chars.length * step;
    c.fillStyle = PALE(0.85); c.globalAlpha = tag;
    chars.forEach((ch, i) => c.fillText(ch, cx - tw / 2 + step * (i + 0.5), y));
    c.globalAlpha = 1; c.fillStyle = PALE(0.5);
    c.fillRect(cx - tw / 2 - 14 - 50 * tag, y, 50 * tag, 1);
    c.fillRect(cx + tw / 2 + 14, y, 50 * tag, 1);
    c.restore();
  }

  function scene(c, w, h, t, tl, logo, still) {
    const R = (s, l) => IntroTimeline.ramp(t, s, l);
    const side = Math.min(w, h), big = Math.max(w, h), cx = w / 2, cy = h * 0.36;
    const wall = Date.now() / 1000 % 100000;
    let g;
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    g = c.createRadialGradient(cx, cy, 0, cx, cy, big * 0.85);
    g.addColorStop(0, 'rgb(15,26,69)'); g.addColorStop(1, 'rgb(3,5,18)');
    c.globalAlpha = R(tl.sky, 0.9); c.fillStyle = g; c.fillRect(0, 0, w, h); c.globalAlpha = 1;
    stars(c, w, h, wall, R(tl.stars, 1.1), still);
    g = c.createRadialGradient(cx, h, 0, cx, h, h * 0.5);
    g.addColorStop(0, GLOW(0.35)); g.addColorStop(1, GLOW(0));
    c.globalAlpha = R(tl.logo, 1.2); c.fillStyle = g; c.fillRect(0, 0, w, h); c.globalAlpha = 1;
    // 光の筋
    const bh = cy * R(tl.beam, 0.8);
    if (bh > 0) {
      c.save();
      g = c.createLinearGradient(0, 0, 0, bh);
      g.addColorStop(0, PALE(0)); g.addColorStop(0.5, PALE(0.75)); g.addColorStop(1, GLOW(0));
      c.globalAlpha = 1 - 0.5 * R(tl.words, 1); c.shadowColor = GLOW(1); c.shadowBlur = 16;
      c.fillStyle = g; c.fillRect(cx - 1, 0, 2, bh);
      c.restore();
    }
    // 光の輪
    const draw = R(tl.rings, 1.1), draw2 = R(tl.rings + 0.25, 1.1);
    c.save();
    c.translate(cx, cy); c.shadowColor = GLOW(0.7); c.shadowBlur = 12;
    if (draw > 0) {
      c.save();
      c.rotate((-14 + 4 * Math.sin(t / 1.6)) * Math.PI / 180);
      g = c.createConicGradient(t * 30 * Math.PI / 180, 0, 0);
      g.addColorStop(0, PALE(0.1)); g.addColorStop(1 / 3, PALE(0.85)); g.addColorStop(2 / 3, GLOW(0.2)); g.addColorStop(1, PALE(0.1));
      c.strokeStyle = g; c.lineWidth = 1.3;
      c.beginPath(); c.ellipse(0, 0, side * 0.33, side * 0.135, 0, 0, TAU * draw); c.stroke();
      c.restore();
    }
    if (draw2 > 0) {
      c.rotate((-90 - t * 12) * Math.PI / 180);
      c.strokeStyle = PALE(0.35); c.lineWidth = 1;
      c.beginPath(); c.arc(0, 0, side * 0.25, 0, TAU * draw2); c.stroke();
    }
    c.restore();
    // 光の粒が弾ける
    const bp = R(tl.logo + 0.15, 1.1);
    if (bp > 0 && bp < 1) {
      c.fillStyle = PALE(1); c.globalAlpha = (1 - bp) * 0.95;
      for (let i = 0; i < 28; i++) {
        const a = introUnit(i, 11) * TAU, d = 0.5 + 0.5 * introUnit(i, 12), dist = side * 0.42 * d * (1 - (1 - bp) ** 3);
        dot(c, cx + Math.cos(a) * dist, cy + Math.sin(a) * dist * 0.6, 1.5 + 2.5 * introUnit(i, 13));
      }
      c.globalAlpha = 1;
    }
    // ロゴ
    const la = R(tl.logo, 0.9);
    if (la > 0) {
      const lw = Math.min(side * 0.82, h * 0.72) * (0.9 + 0.1 * R(tl.logo, 1.2)), lh = lw * logo.naturalHeight / logo.naturalWidth;
      const blur = 12 * (1 - R(tl.logo, 1.0));
      c.save();
      c.globalAlpha = la;
      if (blur > 0.05) c.filter = `blur(${blur}px)`;
      c.shadowColor = GLOW(0.55 + 0.3 * Math.sin(t * 2.4)); c.shadowBlur = 52;
      c.imageSmoothingQuality = 'high';
      c.drawImage(logo, cx - lw / 2, cy - lh / 2, lw, lh);
      c.restore();
    }
    // 花びらの渦
    const appear = R(tl.petals, 0.6), scatter = R(tl.words + 0.6, 1.4);
    if (appear > 0 && scatter < 1) {
      for (let i = 0; i < 18; i++) {
        const a = introUnit(i, 21), b = introUnit(i, 22), d = introUnit(i, 23);
        const ang = a * TAU + (t - tl.petals) * (0.9 + 0.6 * b);
        const rad = side * (0.16 + 0.16 * b) * (0.6 + 0.4 * appear) * (1 + 1.6 * scatter);
        c.save();
        c.globalAlpha = appear * (1 - scatter) * (0.55 + 0.4 * d);
        c.shadowColor = GLOW(0.8); c.shadowBlur = 12;
        c.translate(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad * 0.42 + scatter * side * 0.25 * d);
        c.rotate(ang + Math.PI / 2 + Math.sin(t * 3 + a * 6) * 0.6);
        c.scale(Math.max(0.15, Math.abs(Math.cos(t * (1.6 + d) + b * 6))), 1);
        c.fillStyle = `rgb(${Math.round(255 * (0.62 + 0.2 * d))},204,255)`;
        petalPath(c, 8 + 8 * d); c.fill();
        c.restore();
      }
    }
    petals(c, w, h, wall, R(tl.petals + 0.8, 1.2) * 0.9);
    words(c, t, tl, side, cx, cy + Math.min(side * 0.36, h * 0.3));
    // 光が包む
    if (IntroTimeline.flashes(tl) && t >= tl.bloom) {
      const rad = big * (0.05 + 1.2 * R(tl.bloom, tl.bloomLength));
      g = c.createRadialGradient(cx, cy, 0, cx, cy, rad);
      g.addColorStop(0, '#fff'); g.addColorStop(1 / 3, '#fff'); g.addColorStop(2 / 3, PALE(0.9)); g.addColorStop(1, PALE(0));
      c.globalAlpha = R(tl.bloom, tl.bloomLength * 0.3); c.fillStyle = g; c.fillRect(0, 0, w, h);
      c.globalAlpha = R(tl.bloom + tl.bloomLength * 0.6, tl.bloomLength * 0.4); c.fillStyle = '#fff'; c.fillRect(0, 0, w, h);
      c.globalAlpha = 1;
    }
  }

  /** el（#intro）を外して、下の画面を操作できるようにする */
  function close() {
    document.getElementById('intro')?.remove();
    document.getElementById('app').inert = false;
  }

  /** 画面を作る前に黒い幕を出しておく（main.js が ?intro=1 を付けたときだけ） */
  function prepare() {
    const el = document.getElementById('intro');
    if (!el) return;
    if (new URLSearchParams(location.search).get('intro') !== '1') { el.remove(); return; }
    el.hidden = false;
    document.getElementById('app').inert = true;
  }

  async function play(src) {
    const el = document.getElementById('intro');
    if (!el) return;
    try {
      if (!src) return close();
      const logo = new Image();
      logo.src = src;
      await logo.decode();
      const canvas = el.querySelector('canvas'), c = canvas.getContext('2d');
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const tl = still ? IntroTimeline.reduced : IntroTimeline.standard;
      let start = null, skippedAt = null, now = 0;
      const skip = () => { if (skippedAt == null && start != null) skippedAt = now; };
      const onKey = e => { if (e.key === 'Escape') skip(); };
      el.addEventListener('click', skip);
      window.addEventListener('keydown', onKey);
      const end = () => { window.removeEventListener('keydown', onKey); close(); };
      const frame = ms => {
        try {
          start ??= ms;
          now = (ms - start) / 1000;
          const from = skippedAt ?? tl.reveal;
          if (now >= from + tl.revealLength) return end();
          const dpr = Math.min(2, devicePixelRatio || 1), w = innerWidth, h = innerHeight;
          const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
          if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
          c.setTransform(dpr, 0, 0, dpr, 0, 0);
          scene(c, w, h, now, tl, logo, still);
          el.style.background = 'none';
          el.style.opacity = 1 - IntroTimeline.ramp(now, from, tl.revealLength);
          // 光が引きはじめた・飛ばしたら、下の画面を操作できるようにする
          if (now >= from) { el.style.pointerEvents = 'none'; document.getElementById('app').inert = false; }
          requestAnimationFrame(frame);
        } catch (e) { console.error(e); end(); }
      };
      requestAnimationFrame(frame);
    } catch (e) { console.error(e); close(); } // 演出が出せなくても、アプリは必ず使えるようにする
  }

  return { prepare, play, close, stars, petals };
})();

if (typeof module !== 'undefined') module.exports = { IntroTimeline, introUnit };
else Intro.prepare();
