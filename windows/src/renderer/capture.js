'use strict';
/* global assist */
// 画面の範囲を選ぶ（撮った画面を全面に出し、ドラッグで囲んだ範囲をメインプロセスに返す。位置は画面の点＝DIP）。

const shot = document.getElementById('shot');
const sel = document.getElementById('sel');
let start = null;

assist.act('captureImage').then(src => {
  if (!src) return assist.act('captureDone', null);
  shot.src = src;
  sel.style.backgroundImage = `url("${src}")`;
  sel.style.backgroundSize = `${innerWidth}px ${innerHeight}px`;
});

function rect(e) {
  const x = Math.min(start.x, e.clientX), y = Math.min(start.y, e.clientY);
  return { x, y, width: Math.abs(e.clientX - start.x), height: Math.abs(e.clientY - start.y) };
}

addEventListener('mousedown', e => {
  if (e.button !== 0) return assist.act('captureDone', null);
  start = { x: e.clientX, y: e.clientY };
  document.body.classList.add('dragging');
  document.getElementById('hint').style.display = 'none';
});

addEventListener('mousemove', e => {
  if (!start) return;
  const r = rect(e);
  Object.assign(sel.style, { display: 'block', left: r.x + 'px', top: r.y + 'px', width: r.width + 'px', height: r.height + 'px',
    backgroundPosition: `${-r.x - 2}px ${-r.y - 2}px` });
});

addEventListener('mouseup', e => {
  if (!start) return;
  const r = rect(e);
  start = null;
  assist.act('captureDone', r.width >= 8 && r.height >= 8 ? r : null);
});

addEventListener('keydown', e => { if (e.key === 'Escape') assist.act('captureDone', null); });
addEventListener('contextmenu', e => { e.preventDefault(); assist.act('captureDone', null); });
