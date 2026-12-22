// Kerning chống dính: hai chữ đứng cạnh nhau chồng nét lên nhau (chân E đè lên chân T trong "VIỆT", "TẾT") thì giãn riêng cặp đó.
// Mức chạm cho phép lấy từ chính font: khoảng H–H (chữ hoa) và n–n (chữ thường). Font chữ viết nối nét thì không áp dụng.
// Chỉ giãn, không siết, không đổi hình chữ hay độ rộng. (22/12/2026, Sử Việt Kiêu Hùng: Ế–T chồng 48 đơn vị, H–H chạm 2.)
import outline from '../scripts/lib/outline-metrics.cjs';
const STEP = 4, UP = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZĐ'], LOW = [...'abcdefghijklmnopqrstuvwxyzđ'], DIGIT = [...'0123456789'];
const accented = root => ['', '\u0302', '\u0306', '\u031b'].flatMap(a => ['', '\u0300', '\u0301', '\u0309', '\u0303', '\u0323'].map(t => (root + a + t).normalize('NFC'))).filter(c => [...c].length === 1);
// Nhớ biên ngang theo hình chữ: sửa một chữ thì lần xuất sau chỉ đo lại chữ đó.
const known = new Map();
function edges(glyph) {
  if (known.has(glyph.d)) return known.get(glyph.d);
  if (known.size > 3000) known.clear();
  const rows = new Map(); known.set(glyph.d, rows);
  const contours = outline.flatten(glyph.d); if (!contours.length) return rows;
  // Quét từng cạnh một lượt, ghi mép trái và phải của mỗi hàng.
  for (const contour of contours) contour.forEach((p, i) => {
    const q = contour[(i + 1) % contour.length], [px, py] = Array.isArray(p) ? p : [p.x, p.y], [qx, qy] = Array.isArray(q) ? q : [q.x, q.y];
    if (py === qy) return;
    for (let k = Math.ceil((Math.min(py, qy) - .37) / STEP); k * STEP + .37 <= Math.max(py, qy); k++) { const x = px + (k * STEP + .37 - py) / (qy - py) * (qx - px), row = rows.get(k); if (!row) rows.set(k, [x, x]); else { if (x < row[0]) row[0] = x; if (x > row[1]) row[1] = x; } }
  });
  return rows;
}
// Khoảng hở ngang nhỏ nhất, xét cả hàng ngay trên và dưới (nét chéo sát nhau). Dạng mảng số để so hàng chục nghìn cặp cho nhanh.
const LOW_ROW = -150, ROWS = 500, packed = new WeakMap();
function packedOf(rows) {
  if (packed.has(rows)) return packed.get(rows);
  const right = new Float64Array(ROWS).fill(-1e6), left = new Float64Array(ROWS).fill(1e6);
  let from = ROWS, to = 0;
  for (const [k, [a, b]] of rows) { const i = k - LOW_ROW; if (i < 1 || i >= ROWS - 1) continue; right[i] = b; from = Math.min(from, i); to = Math.max(to, i); for (const n of [i - 1, i, i + 1]) left[n] = Math.min(left[n], a); }
  const value = { right, left, from, to }; packed.set(rows, value); return value;
}
function gapOf(first, advance, second) {
  const a = packedOf(first), b = packedOf(second); let gap = Infinity;
  for (let i = a.from; i <= a.to; i++) { const g = advance + b.left[i] - a.right[i]; if (g < gap) gap = g; }
  return gap > 1e5 ? Infinity : gap;
}
export function collisionKerning(glyphs, existing = []) {
  const byChar = new Map(glyphs.filter(g => g.d).map(g => [g.char, g])), cache = new Map(), get = c => { if (!cache.has(c)) cache.set(c, edges(byChar.get(c))); return cache.get(c); };
  const own = c => byChar.has(c) ? gapOf(get(c), byChar.get(c).advance, get(c)) : null, upper = own('H') ?? own('I'), lower = own('n') ?? own('i');
  if (upper == null && lower == null) return [];
  const current = new Map(existing.map(([l, r, v]) => [l + r, v])), group = list => list.flatMap(accented).filter(c => byChar.has(c)), U = [...new Set(group(UP))], L = [...new Set(group(LOW))], D = DIGIT.filter(c => byChar.has(c)), pairs = [];
  let tested = 0, touching = 0;
  // Đầu râu ơ ư phải tách khỏi chữ kế (ữn, ời gặp trong mọi câu): hở ít nhất 1/4 nét của chính font, kể cả khi font cho chân chữ chạm nhẹ.
  const horned = c => c.normalize('NFD').includes('\u031b'), stemOf = c => { const rows = byChar.has(c) ? [...get(c)].sort((a, b) => a[0] - b[0]) : []; const row = rows[rows.length >> 1]?.[1]; return row ? row[1] - row[0] : 0; }, clear = Math.round(.25 * (stemOf('l') || stemOf('I')));
  const run = (first, second, reference) => {
    if (!Number.isFinite(reference)) return;
    // Font vốn cho chạm nhẹ thì giữ đúng mức đó; font thường thì cặp hở dưới 0 mới tính là dính.
    const least = Math.min(reference, 0) - 2;
    for (const a of first) for (const b of second) {
      const gap = gapOf(get(a), byChar.get(a).advance, get(b)) + (current.get(a + b) || 0); tested++;
      if (gap < least - 4) touching++;
      const need = horned(a) ? Math.max(least, clear) : least;
      if (gap < need - (horned(a) ? 2 : 4)) pairs.push([a, b, (current.get(a + b) || 0) + Math.round(need - gap + 2)]);
    }
  };
  if (upper != null) run(U, U, upper); if (lower != null) { run(L, L, lower); run(U, L, Math.max(lower, upper ?? lower)); } run(D, D, Math.max(own('0') ?? 0, 0));
  // Chữ viết nối nét: phần lớn các cặp chạm nhau là chủ ý.
  if (touching > .4 * tested || (lower ?? 0) < -25 || (upper ?? 0) < -25) return [];
  return pairs;
}
export function mergeKerning(existing, extra) { const map = new Map(existing.map(p => [p[0] + '\u0000' + p[1], p])); for (const p of extra) map.set(p[0] + '\u0000' + p[1], p); return [...map.values()]; }
