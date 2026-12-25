// Dựng & và @ từ chính nét của font (quy tắc và số đo: skill, references/complex-symbols.md). Mẫu đã duyệt: Sử Việt Kiêu
// Hùng 2.120. Mọi số đều đo từ font đang làm (O, 8, H, S, a); không lấy hình hay số đo của font khác.
// & là dáng cổ điển một nét bút bắt chéo (KHÔNG mượn khung số 8: đọc nhầm thành 8); @ là vành một nét bút ôm chữ a của font.
// Font không đủ điều kiện hoặc hình dựng ra không qua phép tự kiểm thì trả về lý do, không trả hình xấu.
import ClipperLib from 'clipper-lib';
import svgpath from 'svgpath';
import { toPolygons } from './borrow-glyphs.js';
import { smoothEdge } from './curve-fit.js';
import { measureSlant } from './vietnamese.js';

const S = 16, C = ClipperLib.Clipper, PT = ClipperLib.PolyType, CT = ClipperLib.ClipType, NZ = ClipperLib.PolyFillType.pftNonZero;
const run = (type, a, b = []) => { const c = new C(), out = new ClipperLib.Paths(); c.AddPaths(a, PT.ptSubject, true); if (b.length) c.AddPaths(b, PT.ptClip, true); c.Execute(type, out, NZ, NZ); return C.CleanPolygons(out, 1).filter(p => p.length > 2); };
const union = (...sets) => run(CT.ctUnion, sets.flat()), minus = (a, b) => run(CT.ctDifference, a, b);
const poly = pts => { const p = pts.map(([x, y]) => ({ X: Math.round(x * S), Y: Math.round(y * S) })); return C.Area(p) < 0 ? p.reverse() : p; };
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
const box = polys => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const p of polys) for (const q of p) { x0 = Math.min(x0, q.X); x1 = Math.max(x1, q.X); y0 = Math.min(y0, q.Y); y1 = Math.max(y1, q.Y); } return { x0: x0 / S, y0: y0 / S, x1: x1 / S, y1: y1 / S, w: (x1 - x0) / S, h: (y1 - y0) / S }; };
// Các đoạn mực trên một lát cắt: axis 0 là lát ngang ở độ cao v, axis 1 là lát dọc ở hoành độ v.
export function inkRuns(polys, v, axis = 0) {
  const u = axis ? 'Y' : 'X', w = axis ? 'X' : 'Y', at = (v + .013) * S, xs = [];
  for (const p of polys) for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; if ((a[w] <= at) !== (b[w] <= at)) xs.push((a[u] + (at - a[w]) / (b[w] - a[w]) * (b[u] - a[u])) / S); }
  xs.sort((a, b) => a - b); const out = []; for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]); return out;
}
const len = r => r[1] - r[0];
// Nở (dương) hoặc co (âm) một nhóm viền, đơn vị font.
function grown(polys, by) {
  const flip = polys.length === 1 && C.Area(polys[0]) < 0, off = new ClipperLib.ClipperOffset(3, .25 * S), out = new ClipperLib.Paths();
  off.AddPaths(flip ? [[...polys[0]].reverse()] : polys, ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon); off.Execute(out, by * S); return [...out];
}
// Các lòng nằm trong một viền ngoài duy nhất; có mảnh rời thì trả null.
function holesOf(polys) {
  if (!polys?.length) return null;
  const [outer, ...rest] = [...polys].sort((a, b) => Math.abs(C.Area(b)) - Math.abs(C.Area(a))), sign = Math.sign(C.Area(outer));
  return rest.every(p => Math.sign(C.Area(p)) !== sign && C.PointInPolygon(p[0], outer) !== 0) ? rest : null;
}

/* ---- nét bút đổi độ dày: đoạn cong bậc ba, nửa bề dày ở hai đầu ---- */
const bez = (c, t) => { const u = 1 - t; return [0, 1].map(i => u ** 3 * c[0][i] + 3 * u * u * t * c[1][i] + 3 * u * t * t * c[2][i] + t ** 3 * c[3][i]); };
const der = (c, t) => { const u = 1 - t; return [0, 1].map(i => 3 * u * u * (c[1][i] - c[0][i]) + 6 * u * t * (c[2][i] - c[1][i]) + 3 * t * t * (c[3][i] - c[2][i])); };
const line = (a, b) => [a, [mix(a[0], b[0], 1 / 3), mix(a[1], b[1], 1 / 3)], [mix(a[0], b[0], 2 / 3), mix(a[1], b[1], 2 / 3)], b];
function brush(segments) {
  const quads = []; let last;
  for (const [c, h0, h1] of segments) {
    const N = 26;
    for (let k = 0; k <= N; k++) {
      const t = k / N, [x, y] = bez(c, t), [dx, dy] = der(c, clamp(t, .001, .999)), l = Math.hypot(dx, dy) || 1, h = h0 + (h1 - h0) * t * t * (3 - 2 * t), nx = -dy / l * h, ny = dx / l * h;
      const edge = [[x + nx, y + ny], [x - nx, y - ny]];
      // Tam giác cùng chiều, kể cả chỗ hai đoạn đổi hướng: không để lại khe mảnh giữa các lát nét.
      if (last) for (const tri of [[last.edge[0], edge[0], [x, y]], [last.edge[0], [x, y], [last.x, last.y]], [last.edge[1], edge[1], [x, y]], [last.edge[1], [x, y], [last.x, last.y]]]) { const t3 = poly(tri); if (Math.abs(C.Area(t3)) > 1) quads.push(t3); }
      last = { x, y, edge };
    }
  }
  return union(quads);
}

// Viền kín → ít điểm neo. Đoạn thẳng dài giữ nguyên là đoạn thẳng, cung cong nối vào nó đúng tiếp tuyến (không phình ở chỗ chuyển).
function outline(points) {
  const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), P = points.filter((p, i) => d2(p, points.at(i - 1)) > .05), N = P.length, long = i => d2(P[i], P[(i + 1) % N]) > 26;
  const keep = []; P.forEach((p, i) => { const fixed = long(i) || long((i - 1 + N) % N); if (fixed || !keep.length || d2(p, keep.at(-1).p) > 4.2) { if (fixed && keep.length && !keep.at(-1).fixed && d2(p, keep.at(-1).p) < 4.2) keep.pop(); if (fixed && keep.length && d2(p, keep.at(-1).p) < 4.2) { const q = keep.at(-1); q.p = [(q.p[0] + p[0]) / 2, (q.p[1] + p[1]) / 2]; } else keep.push({ p: [...p], fixed }); } });
  while (keep.length > 3 && d2(keep[0].p, keep.at(-1).p) < 4.2) { if (keep.at(-1).fixed && !keep[0].fixed) keep.shift(); else keep.pop(); }
  // Cạnh dài lệch trục dưới 2° (chữ a gốc dò từ ảnh) thì nắn thẳng đứng, thẳng ngang.
  for (let pass = 0; pass < 16; pass++) keep.forEach((a, i) => { const b = keep[(i + 1) % keep.length], dx = Math.abs(b.p[0] - a.p[0]), dy = Math.abs(b.p[1] - a.p[1]), c = dx < dy ? 0 : 1; if (Math.max(dx, dy) > 18 && Math.min(dx, dy) < .037 * Math.max(dx, dy)) a.p[c] = b.p[c] = (a.p[c] + b.p[c]) / 2; });
  const n = keep.length, q = i => keep[(i + n) % n].p, dir = (a, b) => { const l = d2(a, b) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const turn = i => { const a = dir(q(i - 1), q(i)), b = dir(q(i), q(i + 1)); return Math.acos(clamp(a[0] * b[0] + a[1] * b[1], -1, 1)) * 180 / Math.PI; };
  const straight = i => d2(q(i), q(i + 1)) > 26; let stops = keep.map((_, i) => i).filter(i => straight(i) || straight(i - 1) || turn(i) > 35);
  if (stops.length < 2) stops = [0, n >> 1];
  const f = v => Math.round(v * 10) / 10; let d = 'M' + q(stops[0]).map(f).join(' ');
  stops.forEach((from, k) => {
    const to = k + 1 < stops.length ? stops[k + 1] : stops[0] + n; if (to === from + 1) { d += ' L' + q(to).map(f).join(' '); return; }
    const run2 = []; for (let i = from; i <= to; i++) run2.push(q(i));
    if (straight(from - 1) && turn(from) <= 35) { const t = dir(q(from - 1), q(from)); run2.splice(1, 0, [run2[0][0] + t[0], run2[0][1] + t[1]]); }
    if (straight(to) && turn(to) <= 35) { const t = dir(q(to), q(to + 1)), e = run2.at(-1); run2.splice(-1, 0, [e[0] - t[0], e[1] - t[1]]); }
    d += ' ' + smoothEdge(run2, .4);
  });
  return straighten(d + ' Z');
}
// Cạnh thẳng 20–26 đơn vị do bước làm cong sinh ra cũng phải đúng trục; tay cầm đi theo đầu mút để không gãy.
function straighten(d) {
  const segs = svgpath(d).abs().unshort().segments.filter(g => g[0] !== 'Z').map(g => [...g]), n = segs.length, end = g => g.length - 2;
  if (n > 2 && Math.hypot(segs[0][1] - segs.at(-1).at(-2), segs[0][2] - segs.at(-1).at(-1)) > .05) return d;
  const move = (i, c, v) => { const g = segs[i], e = end(g) + c, by = v - g[e], next = i === n - 1 ? 1 : i + 1; g[e] = v; if (g[0] === 'C') g[3 + c] += by; if (segs[next][0] === 'C') segs[next][1 + c] += by; if (i === n - 1) segs[0][1 + c] = v; };
  for (let pass = 0; pass < 14; pass++) for (let i = 1; i < n; i++) { if (segs[i][0] !== 'L') continue; const from = i === 1 ? n - 1 : i - 1, a = segs[from].slice(-2), b = segs[i].slice(-2), dx = Math.abs(a[0] - b[0]), dy = Math.abs(a[1] - b[1]), c = dx < dy ? 0 : 1, low = Math.min(dx, dy), high = Math.max(dx, dy); if (high > 18 && low > 0 && low < (high < 26 ? .07 : .037) * high) { const v = Math.round((a[c] + b[c]) * 5) / 10; move(from, c, v); move(i, c, v); } }
  return segs.map(g => g[0] + g.slice(1).join(' ')).join(' ') + ' Z';
}

/* ---- đo font ---- */
const ratioCurve = [[.0557, .74], [.0626, .72], [.0811, .69], [.12, .66], [.14, .635], [.167, .6], [.177, .585], [.26, .5]];   // vành @ so với thân, theo độ đậm (nét thân / cao hoa)
const ringRatio = d => { const c = ratioCurve; if (d <= c[0][0]) return c[0][1]; for (let i = 1; i < c.length; i++) if (d <= c[i][0]) return mix(c[i - 1][1], c[i][1], (d - c[i - 1][0]) / (c[i][0] - c[i - 1][0])); return c.at(-1)[1]; };
export function measureForSymbols(glyphs) {
  const slant = measureSlant(glyphs), cache = new Map(), upright = char => { if (!cache.has(char)) cache.set(char, stand(char)); return cache.get(char); }, stand = char => { const g = glyphs.get(char); if (!g?.d) return null; const u = union(toPolygons(slant ? svgpath(g.d).skewX(-Math.atan(slant) * 180 / Math.PI).toString() : g.d)); return u.length ? u : null; };
  const O = upright('O'); if (!O) return { reason: 'thiếu chữ O để đo nét' };
  const o = box(O), mx = (o.x0 + o.x1) / 2, my = (o.y0 + o.y1) / 2, side = inkRuns(O, my), topBottom = inkRuns(O, mx, 1);
  if (side.length !== 2 || topBottom.length !== 2) return { reason: 'chữ O không phải một vòng kín đều nét' };
  const s = (len(side[0]) + len(side[1])) / 2, hz = (len(topBottom[0]) + len(topBottom[1])) / 2, ref = upright('H') || upright('I') || upright('E'), T = ref ? box(ref).y1 : o.y1;
  if (Math.abs(len(side[0]) - len(side[1])) > .35 * s || hz > 1.4 * s) return { reason: 'nét chữ O hai bên lệch nhau nhiều (chữ viết tay, chữ trang trí)' };
  if (Math.abs(slant) > .42) return { reason: 'chữ viết tay, không đo được độ nghiêng' };
  if (s > .37 * T || s < .015 * T) return { reason: 'nét quá đậm hoặc quá mảnh so với chiều cao chữ' };
  // Số 8 cho bề rộng hai bụng; không có hoặc 8 lạ kiểu thì suy từ chữ O.
  let ci = .82 * o.w - 2 * s, cu = .72 * o.w - 2 * s, from8 = false, e = o; const eight = upright('8');
  if (eight && eight.length === 3 && holesOf(eight)) {
    const b = box(eight), holes = eight.map(p => box([p])).sort((p, q) => p.h * p.w - q.h * q.w).slice(0, 2).sort((p, q) => p.y0 - q.y0);
    if (b.h > .8 * T) { ci = holes[0].w; cu = holes[1].w; from8 = true; e = b; }   // số 8 kiểu cũ thấp hơn chữ hoa thì không lấy
  }
  ci = Math.max(ci, .5 * s, .05 * T); cu = Math.max(cu, .45 * s, .04 * T);
  // Chân chữ gạch ngang (serif, slab): mặt cắt sát chân H rộng hơn thân ít nhất một nửa và hết ngay phía trên.
  const feet = ['I', 'H'].map(upright).filter(Boolean).map(g => { const foot = inkRuns(g, .012 * T)[0], up = inkRuns(g, .2 * T)[0]; return foot && up ? len(foot) / len(up) : 1; });
  const serif = feet.length && Math.min(...feet) > 1.8 ? Math.min(...feet) : 0;
  // Góc cắt đầu nét: đầu dưới của móc trên chữ S hoặc G... đo độ dốc cạnh ngắn; không đo được thì cắt ngang.
  const advances = [...'il1mMW0O'].map(c => glyphs.get(c)?.advance).filter(Boolean), mono = advances.length > 5 && Math.max(...advances) - Math.min(...advances) < 2 ? advances[0] : 0;
  return { slant, upright, O, o, e, s, hz, T, ci, cu, from8, serif, mono, k: T / 700, b: clamp((s / T - .0557) / .121), wide: clamp((ci / T - .12) / .3), q: clamp((hz / s - .38) / .34), cut: cutSlope(upright('S')) };
}
// Độ dốc đầu nét của S: mép dưới của đầu móc trên bên phải. Trả về 0 (cắt ngang) khi đầu nét tròn, có chân hoặc không rõ.
function cutSlope(polys) {
  if (!polys) return 0; const b = box(polys), at = f => { const x = b.x0 + b.w * f, r = inkRuns(polys, x, 1), top = r.at(-1); return r.length > 1 && len(top) < .5 * b.h ? top[0] : null; };
  const p = [.78, .83, .88, .93].map(at); if (p.some(v => v === null)) return 0;
  const step = b.w * .05, d = [1, 2, 3].map(i => (p[i] - p[i - 1]) / step), m = (d[0] + d[1] + d[2]) / 3;
  return d.every(v => Math.abs(v - m) < .3) && Math.abs(m) > .12 ? Math.min(.6, Math.abs(m)) : 0;
}

/* ---- & ---- */
function ampersand(m) {
  const { s, hz, T, ci, cu, k, b, wide, q, e, serif } = m, K = .552;
  const x = clamp((s / T - .18) / .11), v = s * (1 - .06 * b - .18 * x) / 2, h = hz * (1 - .06 * b - .18 * x) / 2, main = s * (.94 - .19 * b - .12 * x) / 2;   // x: đậm hơn Bold thì được mảnh thêm cho lòng chữ mở
  const back = mix(Math.max(hz * 1.1, .3 * s) / 2, main, q), arm = mix(Math.max(hz * 1.05, .3 * s) / 2, s * (.94 - .30 * b) / 2, q), loopR = mix(.62 * v, v, q);
  const top = e.y1, bottom = e.y0, yt = top - h, yb = bottom + h, lc = v, inner = ci * (1 + .24 * b - .28 * wide), uw = Math.max(cu * (.92 + .30 * b - .34 * wide), .55 * s) + 2 * v;
  const ul = lc + (.05 + .13 * wide) * uw + 3 * k, ur = ul + uw - (v - loopR), um = (ul + ur) / 2, yx = .597 * T;
  const y1 = yt - Math.max(Math.min(.62 * uw * (.9 - .25 * b) + 8 * k, .46 * (yt - yx)), Math.min(v + .1 * s, .55 * (yt - yx)));
  const xa = lc + inner + 2 * v + 2 * arm + (30 + 56 * b) * k + .02 * wide * T, xf = xa + .12 * s - 26 * b * k + .05 * wide * T;
  const dx0 = ul + .20 * uw, px = [dx0, yx + 30 * k], slope = (xf - dx0) / px[1], ra = (ur - ul) / 2, rb = yt - y1, loopL = Math.min(mix(.8 * v, v, q), .92 * Math.min(ra * ra / rb, rb * rb / ra)),   // nét vòng trên không dày hơn bán kính cong, kẻo lòng chữ có khấc
     foot = [xf + slope * 60 * k, -60 * k], start = [ul, y1], r = .45 * (y1 - px[1]);
  const leg = brush([[line(foot, [px[0] - slope * 14 * k, px[1] + 14 * k]), main, main]]);
  const c = (...p) => p, seg = [
    [c(px, [px[0] - slope * r, px[1] + r], [ul, y1 - r], start), main, loopL],
    [c(start, [ul, y1 + K * (yt - y1) * 1.15], [um - K * (um - ul) * 1.1, yt], [um, yt]), loopL, h],
    [c([um, yt], [um + K * (um - ul) * 1.1, yt], [ur, y1 + K * (yt - y1) * 1.15], [ur, y1]), h, loopR]];
  // Chữ rộng: hướng nét ở eo nằm hơn để bụng trái tròn dần, không gãy ở hông.
  const mid = [ul + .44 * uw, yx - 12 * k], lie = [-(mid[0] - lc), -.5 * (mid[1] - .30 * T)], ll = Math.hypot(...lie), way = clamp(1.4 * wide), dv = [mix(-.62, lie[0] / ll, way), mix(-.785, lie[1] / ll, way)], dl = Math.hypot(...dv), d = [dv[0] / dl, dv[1] / dl], R1 = .40 * (y1 - mid[1]);
  let y2 = Math.min(.357 * T, yx - .214 * T), y3 = yb + .52 * (inner + 2 * v); if (y3 > y2 - 4 * k) y2 = y3 = Math.min(y3, .30 * T);   // chữ rộng: bụng tròn, không có đoạn thẳng
  // Tay cầm cung elip: K lần khoảng cách tới giao điểm hai tiếp tuyến; chữ hẹp giữ tay cầm của mẫu đã duyệt.
  const toHip = (mid[0] - lc) / -d[0], hipY = mid[1] + d[1] * toHip, hm = mix(.42 * (yx - y2), 1.06 * K * toHip, way), hl = Math.max(4 * k, mix(.38 * (yx - y2), 1.06 * K * (hipY - y2), way));
  seg.push([c([ur, y1], [ur, y1 - R1], [mid[0] - d[0] * R1, mid[1] - d[1] * R1], mid), loopR, back],
    [c(mid, [mid[0] + d[0] * hm, mid[1] + d[1] * hm], [lc, y2 + hl], [lc, y2]), back, v]);
  const bm = lc + .44 * (xa - lc); if (y2 > y3) seg.push([line([lc, y2], [lc, y3]), v, v]);
  seg.push([c([lc, y3], [lc, y3 - K * (y3 - yb) * mix(1.1, 1, way)], [bm - K * (bm - lc) * mix(1.05, 1, way), yb], [bm, yb]), v, h]);
  // Vòng đáy hất lên tay phải; tay thắt nhẹ ở chỗ gặp nét chéo cho khe mở (kiểu đậm).
  const yA = (300 + 36 * b) * k, Q = [[bm, yb], [bm + .52 * (xa - bm), yb], [xa - (.02 + .17 * b) * s, yb + .34 * (yA - yb)], [xa, yA + 60 * k]], t = .62;
  const n = (u, w) => [mix(u[0], w[0], t), mix(u[1], w[1], t)], a1 = n(Q[0], Q[1]), a2 = n(Q[1], Q[2]), a3 = n(Q[2], Q[3]), b1 = n(a1, a2), b2 = n(a2, a3), c1 = n(b1, b2), neck = arm * (1 - .16 * b);
  seg.push([[Q[0], a1, b1, c1], h, neck]);
  let shape = brush(seg), hand = brush([[[Q[0], a1, b1, c1], h, neck], [[c1, b2, a3, Q[3]], neck, arm]]); const far = 3000, reach = arm + 70 * k, lift = Math.min(.45, m.cut) * reach;
  hand = minus(hand, [poly([[xa - reach, yA - lift], [xa + reach, yA + lift], [xa + reach, yA + far], [xa - reach, yA + far]])]);
  shape = union(shape, hand);
  // Font có chân (serif): đầu tay mang chân ngang như chân chữ hoa, dày bằng nét ngang.
  if (serif) { const half = Math.min(.5 * serif * s, 1.3 * s) * .8, th = Math.max(hz * .8, .1 * s, 12 * k); shape = union(shape, [poly([[xa - half, yA - th], [xa + half, yA - th], [xa + half, yA], [xa - half, yA]])]); }
  return union(shape, minus(leg, [poly([[-far, -far], [far, -far], [far, 0], [-far, 0]])]));
}

/* ---- @ ---- */
function atSign(m) {
  const { s, hz, T, k, b, q, o } = m, wide = clamp((o.w / T - .42) / .38), A0 = m.upright('a'); if (!A0) return { reason: 'thiếu chữ a để đặt trong @' };
  const ratio = ringRatio(s / T) * mix(.62, 1, q) * (1 + .14 * wide * q), r = s * ratio / 2, z = Math.max(hz * ringRatio(s / T) * 1.03 * (1 + .14 * wide), .2 * s, .81 * 2 * r * q) / 2, a = box(A0); if (a.h > .92 * T) return { reason: 'font chỉ có chữ hoa: cần chữ a thường để đặt trong @' };
  const scale = (.64 + .07 * wide) * Math.min(1, .82 * T / a.h);
  const cutA = inkRuns(A0, a.y0 + .36 * a.h), cutL = inkRuns(A0, a.y0 + .3 * a.h), stemA = cutA.length ? Math.max(...cutA.map(len)) : s; if (!cutA.length || !cutL.length || !holesOf(A0) || stemA > 2.2 * s) return { reason: 'chữ a không đo được nét' };
  // Chữ a thu nhỏ: nét phải theo vành (0.86 vành ở nét đều), nới ngang tối đa 1.27 rồi mới thêm hoặc bớt nét.
  const want = mix(.52 * s, mix(1, .86, clamp((s / T - .03) / .02)) * 2 * r, q), kx = scale * clamp(want / (stemA * scale), .92, 1.27), grow = clamp(want - stemA * kx, -.22 * want, .2 * want);
  const stemR = cutL.at(-1)[1], far = 3000;   // bỏ đuôi, chân chìa bên phải chữ a: chỗ đó là chỗ vành nối vào
  let inner = minus(A0, [poly([[stemR, a.y0 - far], [stemR + far, a.y0 - far], [stemR + far, a.y0 + .34 * a.h], [stemR, a.y0 + .34 * a.h]])]).map(p => p.map(v => ({ X: v.X * kx, Y: v.Y * scale })));
  if (Math.abs(grow) > 1) { const off = new ClipperLib.ClipperOffset(3, .25 * S), out = new ClipperLib.Paths(); off.AddPaths(inner.map(p => p.map(v => ({ X: Math.round(v.X), Y: Math.round(v.Y) }))), ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon); off.Execute(out, grow / 2 * S); if (out.length === inner.length) inner = [...out]; }
  inner = inner.map(p => p.map(v => ({ X: Math.round(v.X), Y: Math.round(v.Y) })));
  const ink = inner.length ? inkRuns(inner, box(inner).y0 + .3 * box(inner).h) : []; if (!ink.length) return { reason: 'chữ a quá mảnh để thu nhỏ' };
  const ib = box(inner), g = Math.max(1.12 * r, 25 * k) + Math.max(0, r - 27 * k) * .9;
  const W0 = ib.w + 2 * g + 4 * r, W = Math.max(W0, Math.min(1.12 * o.w * wide, m.mono ? .94 * m.mono : 1e9)), pad = (W - W0) / 2, x0 = r, x1 = W - r, xa = 2 * r + g + pad * .9, yt = o.y1 - z, yb = o.y0 + z, ya = (o.y0 + o.y1) / 2 - .52 * ib.h, w = x1 - x0, xm = (x0 + x1) / 2, c = .56;
  const ry = Math.min(Math.max(105 * k, mix(.40, .66, wide) * w + 20 * k), .5 * (yt - yb) - 2), zb = mix(Math.max(z * 1.1, .16 * s), Math.max(z, .86 * r), q), low = inkRuns(inner, ib.y0 + .3 * ib.h).at(-1), foot = inkRuns(inner, (low[0] + low[1]) / 2, 1)[0][0], yj = ya + foot - ib.y0 + zb, rj = Math.min(2.1 * r + 14 * k + .5 * pad, .32 * w), cut = x1 - r - .10 * w, bx = x0 + .475 * w;
  const round = wide > .35, rise = clamp(.17 * w * wide, 0, Math.max(0, yj - zb - yb - z - Math.max(1.7 * r, 34 * k))), seg = [round ? [[[cut, yb + rise], [cut - .16 * w, yb + .25 * rise], [bx + .14 * w, yb], [bx, yb]], z, z] : [line([cut + 40 * k, yb], [bx, yb]), z, z], [[[bx, yb], [bx - c * (bx - x0), yb], [x0, yb + ry * (1 - c)], [x0, yb + ry]], z, r], [line([x0, yb + ry], [x0, yt - ry]), r, r],
    [[[x0, yt - ry], [x0, yt - ry * (1 - c)], [xm - c * (xm - x0), yt], [xm, yt]], r, z], [[[xm, yt], [xm + c * (x1 - xm), yt], [x1, yt - ry * (1 - c)], [x1, yt - ry]], z, r]];
  const yr = Math.min(yj + rj, yt - ry - 1); seg.push([line([x1, yt - ry], [x1, yr]), r, r], [[[x1, yr], [x1, mix(yr, yj, c)], [mix(x1, x1 - rj, 1 - c), yj], [x1 - rj, yj]], r, zb]);
  // Nối vào chân chữ a: tới nét đứng bên phải của a, đo ở lát thấp.
  const dx = xa - ib.x0, reach = low[0] + .3 * len(low) + dx; if (x1 - rj > reach) seg.push([line([x1 - rj, yj], [reach, yj]), zb, zb]);
  const tail = cut + (m.cut ? .32 : .0) * (2 * z + 18 * k), ring = round ? brush(seg) : minus(brush(seg), [poly([[cut, o.y0 - 9], [cut + 400 * k, o.y0 - 9], [cut + 400 * k, yb + z + 6 * k], [tail, yb + z + 6 * k]])]);
  inner = minus(inner, [poly([[low[0], -far], [far, -far], [far, foot], [low[0], foot]])]);   // gọt chân nhọn chìa dưới chỗ nối
  return union(ring, inner.map(p => p.map(v => ({ X: Math.round(v.X + dx * S), Y: Math.round(v.Y + (ya - ib.y0) * S) }))).map(p => p));
}

/* ---- tự kiểm: trả về lý do hỏng, hoặc null ---- */
export function symbolFault(char, polys, m) {
  if (!polys?.length) return 'hình rỗng';
  const { s, T, o, e } = m, area = p => Math.abs(C.Area(p)) / S / S, sorted = [...polys].sort((a, b) => area(b) - area(a)), b = box(polys);
  if (sorted.some(p => area(p) < .02 * s * s + 30)) return 'có mảnh vụn';
  const holes = holesOf(polys); if (!holes) return 'các phần rời nhau';
  const widest = p => { const q = box([p]); let best = 0; for (let y = q.y0 + 1; y < q.y1; y += Math.max(1, q.h / 40)) for (const r of inkRuns([p], y)) best = Math.max(best, len(r)); return best; };
  if (char === '&' && holes.length !== 2) return 'phải có đúng hai lòng chữ, đo được ' + holes.length;
  const inA = char === '@' ? holesOf(m.upright('a'))?.length : 0; if (char === '@' && (!inA || holes.length !== inA)) return 'chữ a mất lòng hoặc đuôi @ dính vào vành';
  if (char === '@' && holes.some(p => box([p]).w > .55 * b.w)) return 'đuôi @ dính vào vành';
  if (holes.some(p => grown([p], -.03 * s).length !== 1)) return 'lòng chữ thắt lại gần bít';
  if (holes.some(p => widest(p) < .15 * s || box([p]).h < .15 * s)) return 'lòng chữ bị bít';
  if (Math.abs(b.y1 - (char === '@' ? o.y1 : e.y1)) > .015 * T || Math.abs(b.y0 - (char === '@' ? o.y0 : e.y0)) > .015 * T) return 'đỉnh hoặc chân không thẳng hàng với chữ tròn';
  // Chữ a phải tách khỏi vành ở cả hai bên, đo ngang phần trên của a.
  if (char === '@') { const r = inkRuns(polys, mix(b.y0, b.y1, .58)); if (r.length < 3 || r[1][0] - r[0][1] < .18 * s + 6 || r.at(-1)[0] - r.at(-2)[1] < .15 * s + 6) return 'chữ a sát vành'; }
  if (char === '&') { let open = 0; for (let y = .22 * T; y < .42 * T; y += .01 * T) { const r = inkRuns(polys, y); if (r.length === 3 && !holes.some(p => C.PointInPolygon({ X: Math.round((r[2][0] + r[1][1]) / 2 * S), Y: Math.round(y * S) }, p) !== 0)) open = Math.max(open, r[2][0] - r[1][1]); } if (open < .15 * s) return 'tay phải dính nét chéo'; }
  return null;
}

// Chữ này có đúng là hình Xưởng dựng cho chính font đó không (viền lệch trung bình dưới 0.6 đơn vị)? Dùng khi tạo family: có thì dựng lại
// theo nét của từng kiểu, không thì là nét người vẽ, chỉ đổi độ đậm như mọi chữ khác.
export function isDerivedSymbol(char, glyphs) {
  const own = glyphs.get(char), made = own?.d && deriveComplexSymbols(glyphs, [char]).glyphs[0]; if (!made || !(Math.abs(made.advance - own.advance) <= 2)) return false;
  const a = union(toPolygons(own.d)), b = union(toPolygons(made.d)), area = list => Math.abs(list.reduce((n, p) => n + C.Area(p), 0));
  if (a.length !== b.length) return false;   // thêm chấm, thêm lỗ: nét người vẽ
  // Sửa tay một khấc nhỏ cũng là nét người vẽ: phần lệch không chỗ nào dày quá 4 đơn vị (ghi ra file TTF lệch tới 2.6).
  const diff = run(CT.ctXor, a, b); if (grown(diff, -2).length) return false;
  const edge = b.reduce((n, p) => n + p.reduce((m, q, i) => m + Math.hypot(q.X - p[(i + 1) % p.length].X, q.Y - p[(i + 1) % p.length].Y), 0), 0);
  return area(diff) / edge / S < .6;   // viền lệch trung bình dưới 0.6 đơn vị: chỉ là làm tròn khi ghi file
}

// Trả về { glyphs: [{ char, d, advance }], skipped: [{ char, reason }] }.
// Đặt cạnh chữ của chính font: khe hẹp nhất dưới 8 đơn vị thì nới lề bên đó (chân serif, tay & chìa ra). Cặp với chữ có chân chéo
// vốn chồng lề (X, K, R) không nới theo, kẻo mọi cặp khác bị thưa; các cặp đó để bước kerning chống dính lo.
function roomy(polys, b, left, right, glyphs, m) {
  let near = [Infinity, Infinity];
  for (const char of 'HEOSLnoetu') {
    const g = glyphs.get(char), other = m.upright(char); if (!g || !other || !Number.isFinite(g.advance)) continue;
    for (let y = -200; y <= 800; y += 8) { const mine = inkRuns(polys, y), next = inkRuns(other, y); if (!mine.length || !next.length) continue; near = [Math.min(near[0], g.advance - next.at(-1)[1] + left + mine[0][0] - b.x0), Math.min(near[1], b.x1 - mine.at(-1)[1] + right + next[0][0])]; }
  }
  return [left + Math.max(0, 8 - near[0]), right + Math.max(0, 8 - near[1])];
}
export function deriveComplexSymbols(glyphs, chars = ['&', '@']) {
  const m = measureForSymbols(glyphs), made = [], skipped = [];
  if (m.reason) return { glyphs: made, skipped: chars.map(char => ({ char, reason: m.reason })) };
  const lsb = Math.max(m.o.x0, .02 * m.T), side = Math.max(1, m.e.x0);
  for (const char of chars) {
    try {
      let polys = char === '&' ? ampersand(m) : atSign(m); if (polys.reason) { skipped.push({ char, reason: polys.reason }); continue; }
      // Lề: & trái như số 8, phải 0.95; @ 1.55 lần lề chữ O (hẹp hơn thì chạm chân E, L, X và vai r, P).
      let left = char === '&' ? side : 1.55 * lsb, right = char === '&' ? .95 * side : left; const b = box(polys);
      if (!m.mono) [left, right] = roomy(polys, b, left, right, glyphs, m); let advance = b.w + left + right;
      if (m.mono) {
        const fx = Math.min(1, (m.mono - 2 * Math.min(left, .06 * m.mono)) / b.w); if (fx < .72) { skipped.push({ char, reason: 'không vừa bề rộng cố định của font đơn cách' }); continue; }
        if (fx < 1) polys = polys.map(p => p.map(v => ({ X: Math.round(b.x0 * S + (v.X - b.x0 * S) * fx), Y: v.Y }))); left = (m.mono - b.w * fx) / 2; advance = m.mono;
      }
      if (deriveComplexSymbols.trace) deriveComplexSymbols.trace[char] = polys;
      const fault = symbolFault(char, polys, m); if (fault) { skipped.push({ char, reason: fault }); continue; }
      let d = polys.map(p => outline(p.map(q => [q.X / S - b.x0 + left, q.Y / S]))).join(' ');
      const last = symbolFault(char, union(toPolygons(d)), m); if (last) { skipped.push({ char, reason: last }); continue; }   // kiểm lại trên đường cong cuối cùng
      if (m.slant) d = svgpath(d).skewX(Math.atan(m.slant) * 180 / Math.PI).round(1).toString();
      made.push({ char, d, advance: Math.round(advance) });
    } catch (error) { skipped.push({ char, reason: 'không dựng được: ' + error.message }); }
  }
  return { glyphs: made, skipped };
}
export { toPolygons };
