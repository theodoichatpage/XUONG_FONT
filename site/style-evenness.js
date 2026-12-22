// Cổng duyệt nét của một kiểu trong family (Thin…Black) so với kiểu gốc: những lỗi mắt thấy ngay mà phép kiểm bảng font không
// thấy. (22/12/2026: gói Sử Việt Kiêu Hùng có Thin mất gạch đ, thanh ngang t, hỏi của Ở mảnh như sợi tóc mà mọi phép kiểm vẫn đạt.)
// 1. Độ đều nét: nét thân dày/mảnh giữa các chữ không được chênh hơn bản gốc quá 15%.
// 2. Không mất nét: bộ phận nhận dạng (gạch Đ đ, thanh ngang t f, râu ơ ư, từng dấu) phải còn đủ mực.
import ClipperLib from 'clipper-lib';
import { acceptedRatio } from './stem-ratio.js';
import { flattenQualityPath } from './font-quality.js';
const S = 32, C = ClipperLib.Clipper, STEMS = [...'ABDEHIKLMNOPRTUabdeghiklmnopqrtuƠƯơư'];
const unite = paths => C.SimplifyPolygons(paths, ClipperLib.PolyFillType.pftNonZero);
const areaOf = paths => Math.abs(paths.reduce((sum, p) => sum + C.Area(p), 0)) / (S * S);
const boxOf = paths => { const q = paths.flat(); return { x0: Math.min(...q.map(p => p.X)) / S, x1: Math.max(...q.map(p => p.X)) / S, y0: Math.min(...q.map(p => p.Y)) / S, y1: Math.max(...q.map(p => p.Y)) / S }; };
function runs(paths, y) {
  const xs = [];
  for (const p of paths) p.forEach((a, i) => { const b = p[(i + 1) % p.length]; if (a.Y / S <= y !== b.Y / S <= y) xs.push((a.X + (y * S - a.Y) / (b.Y - a.Y) * (b.X - a.X)) / S); });
  xs.sort((a, b) => a - b); const out = []; for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > .5) out.push([xs[i], xs[i + 1]]); return out;
}
const median = list => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };
export function measureStyle(font) {
  const k = 1000 / font.unitsPerEm, cache = new Map();
  // Kiểu nghiêng: dựng thẳng lại theo góc nghiêng ghi trong file, kẻo khung chữ xiên làm gạch Đ đ tưởng như mất.
  const lean = Math.tan(-(font.tables.post?.italicAngle || 0) * Math.PI / 180);
  const upright = paths => lean ? paths.map(p => p.map(q => ({ X: Math.round(q.X - q.Y * lean), Y: q.Y }))) : paths;
  const shape = char => { if (!cache.has(char)) cache.set(char, font.charToGlyphIndex(char) ? unite(upright(flattenQualityPath(font.charToGlyph(char).path))) : []); return cache.get(char); };
  const stem = char => { const p = shape(char); if (!p.length) return 0; const b = boxOf(p), w = []; for (let i = 8; i <= 32; i++) for (const [a, c] of runs(p, b.y0 + (b.y1 - b.y0) * i / 40 + .37)) w.push((c - a) * k); return median(w); };
  const stems = STEMS.map(c => [c, stem(c)]).filter(([, v]) => v), values = stems.map(([, v]) => v).sort((a, b) => a - b), at = q => values[Math.round((values.length - 1) * q)];
  // Nét đứng H, chiều cao H và x: để kiểm đúng độ đậm và chữ không bị cao lên.
  const tall = char => { const p = shape(char); if (!p.length) return 0; const b = boxOf(p); return (b.y1 - b.y0) * k; };
  return { bar: stem('H'), cap: tall('H'), x: tall('x'), stems: new Map(stems), stem: median(values), spread: values.length ? at(.95) / at(.05) : 1, shape, k };
}
// Phần thêm của chữ có gạch/râu: lượng mực nằm ngoài khung chữ gốc (gạch thò ra bên trái Đ, râu ở góc trên phải).
function reach(m, char, base) {
  const a = m.shape(char), b = m.shape(base); if (!a.length || !b.length) return null;
  const f = boxOf(b), t = { X0: f.x0 * S, X1: f.x1 * S, Y0: -1e6, Y1: f.y1 * S }, frame = [[{ X: t.X0, Y: t.Y0 }, { X: t.X1, Y: t.Y0 }, { X: t.X1, Y: t.Y1 }, { X: t.X0, Y: t.Y1 }]];
  const c = new C(), out = new ClipperLib.Paths(); c.AddPaths(a, ClipperLib.PolyType.ptSubject, true); c.AddPaths(frame, ClipperLib.PolyType.ptClip, true);
  c.Execute(ClipperLib.ClipType.ctDifference, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return areaOf(out) * m.k * m.k;
}
const gap = paths => { const box = boxOf(paths), w = []; for (let i = 8; i <= 32; i++) { const r = runs(paths, box.y0 + (box.y1 - box.y0) * i / 40 + .37); for (let k = 1; k < r.length; k++) w.push(r[k][0] - r[k - 1][1]); } return median(w); };
// Bề dày chỗ dày nhất: co viền vào tới khi hình biến mất.
function thickest(paths) {
  let low = 0, high = 200;
  for (let i = 0; i < 8; i++) { const mid = (low + high) / 2, o = new ClipperLib.ClipperOffset(2, 4), out = new ClipperLib.Paths(); o.AddPaths(paths, ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon); o.Execute(out, -mid * S); if (out.length) low = mid; else high = mid; }
  return low + high;
}
const marksOf = (m, char) => { const paths = m.shape(char).filter(p => C.Orientation(p)); if (paths.length < 2) return []; const main = paths.reduce((x, y) => Math.abs(C.Area(x)) > Math.abs(C.Area(y)) ? x : y); return paths.filter(p => p !== main).map(p => Math.abs(C.Area(p)) / (S * S) * m.k * m.k).sort((x, y) => x - y); };
const accented = [...new Set([...'aăâeêioôơuưyAĂÂEÊIOÔƠUƯY'].flatMap(v => ['', '\u0300', '\u0301', '\u0309', '\u0303', '\u0323'].map(t => (v + t).normalize('NFC'))))].filter(c => c.normalize('NFD').length > 1);
// Ký tự thiếu bộ phận: ? ! i j phải có chấm rời, : ; = “ ” hai mảnh, % ba mảnh. (22/12/2026: ? của Sử Việt Kiêu Hùng không có chấm.)
export function missingParts(font) {
  return Object.entries({ '?': 2, '!': 2, i: 2, j: 2, ':': 2, ';': 2, '=': 2, '“': 2, '”': 2, '%': 3 }).filter(([char, least]) => {
    if (!font.charToGlyphIndex(char)) return false;
    const shape = unite(flattenQualityPath(font.charToGlyph(char).path)); if (!shape.length) return false;
    const sign = Math.sign(C.Area(shape.reduce((a, b) => Math.abs(C.Area(b)) > Math.abs(C.Area(a)) ? b : a)));
    return shape.filter(c => Math.sign(C.Area(c)) === sign && Math.abs(C.Area(c)) > .01 * areaOf(shape) * S * S).length < least;
  }).map(([char]) => char);
}
// Lỗ kim, khe hẹp nằm trong nét do dò ảnh: có sẵn trong file, in lớn mới thấy.
export function pinholes(font, chars) {
  const k = 1000 / font.unitsPerEm, found = [];
  for (const char of chars) {
    if (!font.charToGlyphIndex(char)) continue;
    const shape = unite(flattenQualityPath(font.charToGlyph(char).path)), ink = areaOf(shape); if (!shape.length) continue;
    const breadth = c => { let l = 0; c.forEach((a, i) => { const b = c[(i + 1) % c.length]; l += Math.hypot(a.X - b.X, a.Y - b.Y); }); return 2 * Math.abs(C.Area(c)) / (l || 1); };
    const largest = shape.reduce((a, b) => Math.abs(C.Area(b)) > Math.abs(C.Area(a)) ? b : a), sign = Math.sign(C.Area(largest)), stroke = breadth(largest);
    if (shape.some(c => Math.sign(C.Area(c)) !== sign && Math.abs(C.Area(c)) / (S * S) * k * k > 9 && Math.abs(C.Area(c)) / (S * S) < .03 * ink && breadth(c) < .25 * stroke)) found.push(char);
  }
  return found;
}
export function compareStyle(source, styled, weights) {
  const a = source.stems ? source : measureStyle(source), b = measureStyle(styled), problems = [], ratio = b.stem / a.stem;
  const uneven = b.spread / a.spread;
  // Đúng độ đậm: nét thân so với kiểu gốc phải nằm trong khoảng của tên kiểu. (22/12/2026: Bold sinh từ Segoe UI chỉ dày 1,49 lần
  // Regular, bản thật 1,93; mọi phép kiểm vẫn đạt.)
  const range = weights && a.bar && b.bar && weights.from !== weights.to ? acceptedRatio(a.bar, weights.from, weights.to, a.cap) : null, grown = b.bar / a.bar;
  if (range && (grown < range[0] || grown > range[1])) problems.push({ rule: 'weight', chars: 'H', message: 'Nét ' + (grown < range[0] ? 'mảnh' : 'đậm') + ' hơn mức của kiểu này: gấp ' + grown.toFixed(2) + ' lần bản gốc, cần ' + range.map(v => v.toFixed(2)).join('–') + '.' });
  const moved = [['H', b.cap / a.cap], ['x', b.x / a.x]].filter(([c, v]) => Math.abs(v - 1) > (c === 'x' ? .05 : .02));
  if (weights && moved.length) problems.push({ rule: 'height', chars: moved.map(([c]) => c).join(' '), message: 'Chữ cao hoặc thấp hơn bản gốc quá mức cho phép (H 2%, x 5%).' });
  // Kiểu đậm của nhà thiết kế cũng thu bớt nét E M N K cho khỏi bí (PP Frama Black lệch 1,29): từ 1,45 lần trở lên nới tới 1,3.
  const slack = ratio > 1.45 ? 1.3 : 1.15;
  // Từng chữ so với chính nó ở bản gốc: bắt cả trường hợp nét dày mỏng đổi chỗ giữa hai chữ (độ chênh chung vẫn như cũ).
  const drift = [...b.stems].filter(([c]) => a.stems.get(c)).map(([c, v]) => [c, v / b.stem / (a.stems.get(c) / a.stem)]).sort((x, y) => Math.abs(Math.log(y[1])) - Math.abs(Math.log(x[1])));
  const wild = drift.filter(([, r]) => Math.abs(Math.log(r)) > Math.log(slack > 1.2 ? 1.6 : 1.4));
  if (uneven <= slack && wild.length) problems.push({ rule: 'even', chars: wild.map(([c]) => c).join(' '), message: 'Nét của chữ này dày hoặc mảnh khác hẳn các chữ cùng kiểu.' });
  if (uneven > slack) {
    const off = drift.slice(0, 6);
    problems.push({ rule: 'even', chars: off.map(([c]) => c).join(' '), message: 'Nét không đều: chênh dày–mảnh giữa các chữ gấp ' + uneven.toFixed(2) + ' lần bản gốc.' });
  }
  // Mực của bộ phận phải còn ít nhất 40% phần mà tỷ lệ độ đậm cho phép.
  const least = .4 * Math.min(1, ratio), lost = [];
  for (const [char, base] of [['Đ', 'D'], ['đ', 'd'], ['Ơ', 'O'], ['ơ', 'o'], ['Ư', 'U'], ['ư', 'u']]) {
    const before = reach(a, char, base), after = reach(b, char, base);
    if (before > .03 * a.stem ** 2 && after != null && after < least * before) lost.push(char);
  }
  // Thanh ngang t f: đo phần tay thò ra khỏi thân. Nét mảnh hay đậm đi thì cả thanh ngắn, dài theo thân, tay thì không được cụt.
  for (const char of ['t', 'f']) { const bar = m => { const p = m.shape(char); if (!p.length) return 0; const box = boxOf(p); let best = 0; for (let i = 4; i < 38; i++) { const r = runs(p, box.y0 + (box.y1 - box.y0) * i / 40); if (r.length === 1) best = Math.max(best, (r[0][1] - r[0][0]) * m.k); } return best; }; const before = bar(a), after = bar(b); if (before > 1.4 * a.stem && after - (b.stems.get(char) || b.stem) < .5 * (before - (a.stems.get(char) || a.stem))) lost.push(char); }   // tay = bề rộng thanh trừ nét của chính chữ đó
  if (lost.length) problems.push({ rule: 'lost-part', chars: lost.join(' '), message: 'Gạch, thanh ngang hoặc râu mất nét so với bản gốc.' });
  // Dấu câu, ký hiệu: mỗi hàng cắt ngang phải đổi độ dày cùng cỡ với nét chữ. Dày vọt lên = cục vá ở đầu nét; mảnh hẳn = sợi tóc;
  // khác số lòng = lỗ kim nở to. (22/12/2026: / ( ) , ; % của Thin hỏng mà các phép đo chữ cái đều cho đạt.)
  if (ratio < .97) {
    const signs = [];
    for (const char of [...'/-–—%!?(),;:.”“’‘"\'#*+=[]₫$']) {
      let p = a.shape(char), q = b.shape(char); if (!p.length || !q.length) continue;
      // Gạch ngang (- – — =): bề dày nét là chiều cao, nên xoay lại rồi mới cắt.
      const turn = m => m.map(c => c.map(v => ({ X: v.Y, Y: v.X })).reverse());
      if ('-–—='.includes(char)) { p = turn(p); q = turn(q); }
      const pb = boxOf(p), qb = boxOf(q), pick = (m, box, i) => runs(m, box.y0 + (box.y1 - box.y0) * i / 40 + .37).map(([l, r]) => r - l), changes = [];
      for (let i = 1; i <= 39; i++) { const u = pick(p, pb, i), v = pick(q, qb, i); if (u.length && u.length === v.length) u.forEach((w, k) => changes.push(v[k] / w)); }
      if (changes.length < 5) continue;
      changes.sort((x, y) => x - y); const usual = changes[changes.length >> 1], top = changes.at(-2);
      // Chữ chỉ có một nét liền thì không hàng nào được dày vọt lên; # + % có chỗ nét cắt nhau nên nới hơn.
      const least = '(),;!/”“’‘'.includes(char) ? 1.5 : 2.4;
      // Lỗ trong nét (âm): lòng của % giữ nguyên hay rộng ra là đúng; lỗ kim (dưới 1,5% mực) thì không được to ra.
      const pin = m => { const ink = areaOf(m); return m.map(c => C.Area(c) / (S * S)).filter(v => v < 0 && -v < .03 * ink).reduce((sum, v) => sum - v, 0); };
      if (globalThis.process?.env?.DEBUG_SIGN) console.log(char, 'thường', usual.toFixed(2), 'cao', top.toFixed(2), 'lỗ', pin(p).toFixed(0), pin(q).toFixed(0));
      if (usual > ratio + .75 * (1 - ratio) || usual < .65 * ratio || top > Math.max(least > 2 ? 1.35 : .5, least * usual) || pin(q) > pin(p) + 8) signs.push(char);
    }
    if (signs.length) problems.push({ rule: 'sign', chars: signs.join(' '), message: 'Dấu câu, ký hiệu không đổi độ đậm cùng chữ, hoặc có cục, lỗ ở nét.' });
  }
  // Lòng chữ kiểu đậm: còn dưới 0,15 nét, và hẹp hơn bản gốc, là khép thành khe. (22/12/2026: SemiBold của chữ hẹp có u g o chỉ còn khe tóc.)
  if (ratio > 1.03) {
    const slits = [...'aeghnopqubdDOPQRU0689'].filter(char => { const p = a.shape(char), q = b.shape(char); if (!p.length || !q.length) return false; const before = gap(p) * a.k, after = gap(q) * b.k; return before && after < Math.min(.15 * b.stem, .9 * before); });
    if (slits.length) problems.push({ rule: 'slit', chars: slits.join(' '), message: 'Lòng chữ khép gần thành khe, in ra sẽ bít.' });
  }
  // Vón cục: chỗ dày nhất của chữ phải mảnh đi cùng nét (đo bằng hình tròn lớn nhất lọt trong nét). (22/12/2026: K của Thin có cục
  // mực giữa nét mà đo nét thân, chiều cao, dấu đều đạt.)
  if (ratio < .97) {
    const clots = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789ĐđƠơƯư'].filter(char => { const p = a.shape(char), q = b.shape(char); if (!p.length || !q.length) return false; const before = thickest(p) * a.k, after = thickest(q) * b.k; if (globalThis.process?.env?.DEBUG_CLOT) console.log(char, (after / before).toFixed(2), ratio.toFixed(2)); return after / before > ratio + .5 * (1 - ratio) && after > 1.5 * b.stem; });
    if (clots.length) problems.push({ rule: 'clot', chars: clots.join(' '), message: 'Có cục mực: chỗ dày nhất của chữ không mảnh đi cùng nét.' });
  }
  const faded = [];
  for (const char of accented) {
    const before = marksOf(a, char), after = marksOf(b, char);
    if (!before.length) continue;
    if (after.length < before.length || before.some((v, i) => after[after.length - before.length + i] < .3 * Math.min(1, ratio) * v)) faded.push(char);
  }
  // Dấu còn dày như bản gốc trong khi các dấu khác đã mảnh đi, hoặc đậm lên theo thân thay vì theo dấu (chấm nặng không tính: chấm đặc giữ cỡ riêng).
  const grew = accented.map(char => { const before = marksOf(a, char), after = marksOf(b, char); return before.length && before.length === after.length ? [char, Math.max(...after.map((v, i) => v / before[i]))] : null; }).filter(Boolean), usualGrowth = median(grew.map(([, v]) => v));
  const heavy = Math.abs(ratio - 1) > .03 ? grew.filter(([c, v]) => !c.normalize('NFD').includes('\u0323') && v > 1.35 * usualGrowth).map(([char]) => char) : [];
  if (heavy.length) problems.push({ rule: 'heavy-mark', chars: heavy.join(' '), message: 'Dấu dày hơn hẳn dấu của các chữ cùng kiểu.' });
  if (faded.length) problems.push({ rule: 'faded-mark', chars: faded.join(' '), message: 'Dấu bị tan hoặc dính thân so với bản gốc.' });
  return { problems, spread: b.spread, uneven, stem: b.stem, drift };
}
