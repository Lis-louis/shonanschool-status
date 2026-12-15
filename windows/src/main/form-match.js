'use strict';
// フォームの課題と、Google フォームの控えメールの照合（Mac 版 FormMatch.swift・FormCheck.swift と同じ決まり）。
// 同じフォームを毎週使う授業があるので、フォームの ID と日付の両方で決める。決めきれないものは合わせない（「要確認」のまま）
const DAY = 86400e3;

/** /forms/d/e/<ID>/… の ID（読めなければ null） */
const formID = url => String(url ?? '').match(/^https:\/\/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/e\/([A-Za-z0-9_-]+)(?:\/|$)/)?.[1] ?? null;

/** 本文の中の、回答したフォームの ID。2 種類以上あれば決めない */
function formIDInText(text) {
  const ids = new Set([...String(text ?? '').matchAll(/https:\/\/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/e\/([A-Za-z0-9_-]+)\/view(?:form|score)/g)].map(m => m[1]));
  return ids.size === 1 ? [...ids][0] : null;
}

/** 「フォームにご記入いただきありがとうございます: 第11回課題」→「第11回課題」 */
const receiptTitle = subject => String(subject ?? '').trim().replace(/^[^:：]{4,60}[:：]\s*/, '');

/** 控えを受け付ける期間 [始め, 終わり)。授業日も締切も無ければ null */
function window(i) {
  if (i.opens != null && i.due != null) return i.opens < i.due + DAY ? [i.opens, i.due + DAY] : null;
  if (i.opens != null) return [i.opens, i.opens + 7 * DAY];
  // 授業日が分からないときは、前の回の控えを拾わないように締切の 7 日前から
  if (i.due != null) return [i.due - 7 * DAY, i.due + DAY];
  return null;
}

const norm = s => [/\([^)]*\)/g, /【[^】]*】/g, /\[[^\]]*\]/g].reduce((t, p) => t.replace(p, ' '), String(s ?? '').normalize('NFKC').toLowerCase()).replace(/\s+/g, '');
const numbers = s => (s.match(/[0-9]+/g) ?? []).map(Number).join(',');

/** 題名での照合：名前がそのまま入っていて、回の番号か日付があり、それが同じ */
function sameTitle(a, b) {
  const x = norm(a), y = norm(b);
  if ([...x].length < 3 || [...y].length < 3 || !(x.includes(y) || y.includes(x))) return false;
  return numbers(x) !== '' && numbers(x) === numbers(y);
}

/** items: [{ id, title, formID, opens, due }]・receipts: [{ formID, title, date }] → Map（項目の id → 使った控え） */
function match(items, receipts) {
  const out = new Map();
  for (const r of [...receipts].sort((a, b) => a.date - b.date)) {
    // もう控えの付いた回は候補から外す（先週の回の締切の 1 日後までと、今週の授業日が重なるため）
    const hits = items.filter(i => {
      if (out.has(i.id)) return false;
      const byID = !!(i.formID && r.formID);
      if (byID ? i.formID !== r.formID : !sameTitle(i.title, r.title)) return false;
      const w = window(i);
      if (w) return r.date >= w[0] && r.date < w[1];
      return byID && items.filter(x => x.formID === i.formID).length === 1 && receipts.filter(x => x.formID === r.formID).length === 1;
    });
    if (hits.length === 1) out.set(hits[0].id, r);
  }
  return out;
}

// MARK: - 手で付けた「完了」（番号だけで覚えると、先生が同じ活動を次の回に使い回したとき残るので、題名と締切も覚える）

const isForm = id => String(id).startsWith('f-');

/** 題名か締切の変わったフォームの「完了」を外す。今の一覧に無いもの・フォーム以外はそのまま */
function keepDone(marks, items) {
  return new Map([...marks].filter(([id, m]) => {
    const now = items.get(id);
    return !isForm(id) || !now || (now.title === m.title && (now.due ?? null) === (m.due ?? null));
  }));
}

/** 前の版の「完了」（番号だけ）を引き継ぐ。今の一覧にあって控えの無いフォームは、一度だけ一覧に戻して確かめてもらう */
function migrateDone(ids, items, receipted) {
  // 控えで確かめられない人（控えを読む設定をしていない など）の「完了」は、そのまま残す
  const canCheck = receipted.size > 0;
  const out = new Map();
  for (const id of ids) {
    if (canCheck && isForm(id) && items.has(id) && !receipted.has(id)) continue;
    out.set(id, items.get(id) ?? { title: '', due: null });
  }
  return out;
}

/** 同じ活動でも、題名か締切が変わっていれば別の回。前の回の記録は使わない */
const findRecord = (records, d) => records.findLast(r => r.itemID === d.id && r.title === d.title && (r.due ?? null) === (d.due ?? null)) ?? null;

/** 一覧の id → { title, due } */
const infoOf = snap => new Map([...(snap?.deadlines ?? []), ...(snap?.forms ?? [])].map(d => [d.id, { title: d.title, due: d.due ?? null }]));

/** フォームの URL → ID。短い URL（forms.gle）は転送先だけを見る（フォームのページは開かない） */
async function resolve(url, fetcher = fetch) {
  const id = formID(url);
  if (id) return id;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.hostname !== 'forms.gle') return null;
    const r = await fetcher(u.href, { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(15000) });
    return formID(r.headers.get('location'));
  } catch { return null; }
}

module.exports = { formID, formIDInText, receiptTitle, match, keepDone, migrateDone, findRecord, infoOf, resolve };
