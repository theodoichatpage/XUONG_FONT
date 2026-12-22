// Cân nét đứng và canh hàng cả font: bản chạy trong trang của scripts/balance-stems.py (cùng thuật toán, cùng số chuẩn).
// Tiêu chuẩn: H định nét chữ hoa, n định nét chữ thường; số đo và nguồn ghi ở skill, references/release-gate.md.
// Chỉ thêm bớt mực trong thân nét; lòng chữ, đầu nét, khoảng trống hai bên giữ nguyên. Chữ sửa tay (locked) không bao giờ bị đổi.
import ClipperLib from 'clipper-lib';
const ROUND = [1, 1.08], UPRIGHT_MN = [.92, 1], SLANT = [.88, 1], FIGURE = [.93, 1.03], OVER = .01;
const FLAT_TOP = 'ABDĐEFHIJKLMNPRTUVWXYZ', ROUND_TOP = 'OCGSQ023698', LOW_FLAT = 'xmnpqruvwyzg', LOW_ROUND = 'aceos';
const FLAT_BOTTOM = 'BDĐEHILPTVWXYZxnruvwza1247', ROUND_BOTTOM = 'OCGSUJceos035689';
const clamp = (v, [a, b]) => Math.min(b, Math.max(a, v)), mean = v => v.reduce((s, x) => s + x, 0) / v.length;
const median = v => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const isUpright = s => Math.abs(s) < .06, rootOf = c => 'Đđ'.includes(c) ? c : c.normalize('NFD')[0];
const plainRoot = c => ({ Đ: 'D', đ: 'd' })[c] || c.normalize('NFD')[0];
const kind = c => c === 'Đ' ? 'hoa' : c === 'đ' ? 'thường' : (b => b >= 'A' && b <= 'Z' ? 'hoa' : b >= 'a' && b <= 'z' ? 'thường' : b >= '0' && b <= '9' ? 'số' : null)(c.normalize('NFD')[0]);
const groupOf = chars => chars.find(c => kind(c));

// Path opentype ↔ các đường viền: mỗi viền là điểm đầu và các đoạn [điểm điều khiển…, điểm cuối].
function contoursOf(path) {
  const out = []; let now = null;
  for (const c of path.commands) {
    if (c.type === 'M') out.push(now = { start: [c.x, c.y], segs: [] });
    else if (c.type === 'L') now.segs.push([[c.x, c.y]]);
    else if (c.type === 'Q') now.segs.push([[c.x1, c.y1], [c.x, c.y]]);
    else if (c.type === 'C') now.segs.push([[c.x1, c.y1], [c.x2, c.y2], [c.x, c.y]]);
  }
  return out.filter(c => c.segs.length > 1);
}
const pointsOf = c => [c.start, ...c.segs.flat()], mapContour = (c, f) => ({ start: f(c.start), segs: c.segs.map(s => s.map(f)) });
function commandsOf(contours) {
  const out = [], r = v => Math.round(v * 100) / 100;
  for (const c of contours) {
    out.push({ type: 'M', x: r(c.start[0]), y: r(c.start[1]) });
    for (const s of c.segs) { const e = s.at(-1), end = { x: r(e[0]), y: r(e[1]) }, h = (p, k) => ({ ['x' + k]: r(p[0]), ['y' + k]: r(p[1]) });
      out.push(s.length === 1 ? { type: 'L', ...end } : s.length === 2 ? { type: 'Q', ...h(s[0], 1), ...end } : { type: 'C', ...h(s[0], 1), ...h(s[1], 2), ...end }); }
    out.push({ type: 'Z' });
  }
  return out;
}
const STEPS = 8;
function along(from, seg) {
  if (seg.length === 1) return [seg[0]];
  return Array.from({ length: STEPS }, (_, k) => { const t = (k + 1) / STEPS; let q = [from, ...seg]; while (q.length > 1) q = q.slice(1).map((p, i) => [q[i][0] + (p[0] - q[i][0]) * t, q[i][1] + (p[1] - q[i][1]) * t]); return q[0]; });
}
const flatten = c => { const out = [c.start]; for (const s of c.segs) out.push(...along(out.at(-1), s)); return out; };
const yBox = c => { const ys = pointsOf(c).map(p => p[1]); return [Math.min(...ys), Math.max(...ys)]; };
function runs(polys, y) {
  const edges = [];
  for (const p of polys) for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; if (a[1] <= y !== b[1] <= y) edges.push([a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]), b[1] > a[1] ? 1 : -1]); }
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const out = []; let w = 0, s = 0;
  for (const [x, d] of edges) { if (!w) s = x; w += d; if (!w && x - s > .5) out.push([s, x]); }
  return out;
}
function fit(rows, k) {
  const y0 = mean(rows.map(r => r[1])), m0 = mean(rows.map(r => r[k])), t = rows.reduce((s, r) => s + (r[1] - y0) * (r[k] - m0), 0) / rows.reduce((s, r) => s + (r[1] - y0) ** 2, 0);
  return [m0 - t * y0, t];
}
// Nét chạy suốt: các đoạn mực nối hàng này sang hàng kia, gần như cùng bề dày.
function strips(polys, height, em) {
  const total = 45, chains = [];
  for (let index = 0; index < total; index++) { const y = height * (index + 8.37) / 60;
    for (const [a, b] of runs(polys, y)) { const m = (a + b) / 2, w = b - a, row = [index, y, m, w];
      const chain = chains.find(c => { const l = c.at(-1); return l[0] === index - 1 && Math.abs(l[2] - m) < .012 * em && Math.abs(l[3] - w) < .008 * em; });
      if (chain) chain.push(row); else chains.push([row]); } }
  const lines = [];
  for (const c of chains.sort((a, b) => b.length - a.length)) {
    if (c.length < 5) continue;
    const width = median(c.map(v => v[3]));
    let line = lines.find(l => Math.abs(l.w - width) < .02 * em && median(c.map(v => Math.abs(l.m + l.s * v[1] - v[2]))) < .012 * em);
    if (line) line.rows.push(...c); else lines.push(line = { rows: [...c] });
    [line.m, line.s] = fit(line.rows, 2); line.w = median(line.rows.map(v => v[3]));
  }
  return lines.filter(l => l.rows.length >= .3 * total).map(l => ({ m: l.m, s: l.s, w: l.w, share: l.rows.length / total })).sort((a, b) => a.m - b.m);
}
// entries: [{ chars, path, advance }] theo đơn vị font. Bản nghiêng: dựng thẳng lại (lean) rồi mới đo.
function read(entries, em, lean) {
  const at = c => entries.find(e => e.chars.includes(c) && e.path.commands.length), top = c => { const e = at(c); return e ? Math.max(...contoursOf(e.path).map(v => yBox(v)[1])) : 0; };
  const tall = { hoa: top('H'), thường: top('x'), số: top('1') || top('H') }, out = [];
  for (const entry of entries) {
    const char = groupOf(entry.chars), group = char && kind(char); if (!group || !entry.path.commands.length) continue;
    const contours = contoursOf(entry.path).map(c => mapContour(c, ([x, y]) => [x - lean * y, y])), height = tall[group];
    // Thân: mọi mảnh chạm vùng giữa chân chữ và đỉnh chữ. Dấu nằm hẳn phía trên hoặc phía dưới thì chỉ dời theo.
    const body = contours.map(c => { const [a, b] = yBox(c); return a < .97 * height && b > .03 * height; });
    out.push({ entry, char, group, contours, body, strips: strips(contours.filter((c, i) => body[i]).map(flatten), height, em) });
  }
  return out;
}
function targets(glyphs) {
  const by = new Map(glyphs.flatMap(g => g.entry.chars.map(c => [c, g]))), of = chars => [...chars].flatMap(c => (by.get(c)?.strips || []).filter(l => isUpright(l.s)).map(l => l.w));
  const H = of('H'), n = of('n'); if (!H.length || !n.length) return null;
  const cap = mean(H), low = mean(n), share = (chars, base, band) => { const v = of(chars); return base * clamp(v.length ? median(v) / base : 1, band); };
  return { hoa: cap, thường: low, số: share('0123456789', cap, FIGURE), 'cong hoa': share('OCGQ', cap, ROUND), 'cong thường': share('oce', low, ROUND) };
}
function aimed(g, slope, real, aim) {
  const t = aim[g.group], root = plainRoot(g.char);
  if (!isUpright(slope)) return clamp(real, [('Ww'.includes(g.char) ? .82 : SLANT[0]) * t, SLANT[1] * t]);
  if ('MN'.includes(root)) return clamp(real, UPRIGHT_MN.map(v => v * t));
  return 'OCGQ'.includes(root) ? aim['cong hoa'] : 'oce'.includes(root) ? aim['cong thường'] : t;
}
// Chỗ hai nét nhập làm một (giữa x, đáy W) không phải bề dày của một nét.
const single = (l, g, aim) => l.w / Math.hypot(1, l.s) <= 1.35 * aim[g.group] && (isUpright(l.s) || l.share >= .5);
function unevenOf(glyphs, aim, slack) {
  return glyphs.flatMap(g => g.strips.filter(l => single(l, g, aim)).map(l => { const real = l.w / Math.hypot(1, l.s), want = aimed(g, l.s, real, aim); return Math.abs(real / want - 1) > slack ? { char: g.char, real, want } : null; }).filter(Boolean));
}
function misalignedOf(entries) {
  const box = c => { const e = entries.find(v => v.chars.includes(c) && v.path.commands.length); return e && Math.max(...contoursOf(e.path).map(v => yBox(v)[1])); }, out = [];
  for (const [chars, ref] of [[FLAT_TOP + ROUND_TOP, 'H'], [LOW_FLAT + LOW_ROUND, 'x']]) { const line = box(ref); if (!line) continue; for (const c of chars) { const top = box(c); if (top && Math.abs(top - line) > .025 * line) out.push({ char: c, top, line }); } }
  return out;
}
function balancePass(entries, em, lean, frozen, slack = 0) {
  const glyphs = read(entries, em, lean), aim = targets(glyphs); if (!aim) return;
  for (const g of glyphs) {
    if (frozen(g.entry)) continue;
    const steps = g.strips.filter(l => single(l, g, aim)).map(l => ({ ...l, d: aimed(g, l.s, l.w / Math.hypot(1, l.s), aim) * Math.hypot(1, l.s) - l.w })).filter(l => Math.abs(l.d) > .0008 * em);
    if (!steps.length) continue;
    const total = steps.reduce((s, l) => s + l.d, 0), move = (x, y) => x + steps.reduce((s, l) => s + l.d * clamp((x - (l.m + l.s * y - l.w / 2)) / l.w, [0, 1]), 0);
    g.entry.path = { commands: commandsOf(g.contours.map((c, i) => mapContour(c, ([x, y]) => [(g.body[i] ? move(x, y) : x + total / 2) + lean * y, y]))) };
    g.entry.advance += total;
  }
}
// Đưa đỉnh, chân chữ về đúng vạch. Lệch cả chữ (Y, Q treo cao) thì dời cả chữ; lệch chút ở một đầu thì kéo đầu đó.
function level(entries, em, lean, frozen) {
  const find = c => entries.find(e => e.chars.includes(c) && e.path.commands.length), box = c => { const b = contoursOf(find(c).path).map(yBox); return [Math.min(...b.map(v => v[0])), Math.max(...b.map(v => v[1]))]; };
  const cap = box('H')[1], low = box('x')[1], lowSet = LOW_FLAT + LOW_ROUND, tops = FLAT_TOP + ROUND_TOP + lowSet, bottoms = FLAT_BOTTOM + ROUND_BOTTOM, shifts = new Map(), moved = [];
  for (const c of new Set(tops + bottoms)) {
    if (!find(c)) continue;
    const line = lowSet.includes(c) ? low : cap, [y0, y1] = box(c);
    const top = tops.includes(c) ? line * (1 + ((ROUND_TOP + LOW_ROUND).includes(c) ? OVER : 0)) - y1 : 0, bottom = bottoms.includes(c) ? -(ROUND_BOTTOM.includes(c) ? OVER * line : 0) - y0 : null;
    if (Math.abs(top) > .02 * em && (bottom === null || Math.abs(bottom - top) < .02 * em)) { shifts.set(c, [top, top, true]); if (!frozen(find(c))) moved.push(c); }
    else { if (Math.abs(top) > .03 * em || Math.abs(bottom || 0) > .03 * em) continue;   // chân có gai, đuôi: hình riêng của chữ
      if (Math.max(Math.abs(top), Math.abs(bottom || 0)) >= .001 * em) shifts.set(c, [top, bottom || 0, false]); }
  }
  const dot = new Map(['Ạ', 'ạ'].filter(find).map(c => [c === 'Ạ', box(c)[0]]));
  for (const entry of entries) {
    const char = groupOf(entry.chars); if (!char || !entry.path.commands.length || !shifts.has(rootOf(char)) || frozen(entry)) continue;
    const c = rootOf(char), [top, bottom, whole] = shifts.get(c), line = lowSet.includes(c) ? low : cap;
    entry.path = { commands: commandsOf(contoursOf(entry.path).map(contour => { const [y0, y1] = yBox(contour), below = y1 < .1 * line && char.normalize('NFD').includes('\u0323');
      return mapContour(contour, ([x, y]) => { const d = below ? whole ? (dot.get(char === char.toUpperCase()) ?? y0) - y0 : 0 : bottom + (top - bottom) * clamp((y / line - .25) / .5, [0, 1]); return [x + lean * d, y + d]; }); })) };
  }
  return moved;
}
// Kiểu mảnh: góc trong của V W N v y khép quá sớm nên đáy góc đặc mực: nối thẳng tiếp hai mép nét tới khi còn 1,25 nét mực.
function wedges(polys, height, stem) {
  const step = height / 240, rows = Array.from({ length: 235 }, (_, k) => height * .01 + step * k + .13), gaps = [], out = [];
  rows.forEach((y, index) => { const cells = runs(polys, y); for (let i = 1; i < cells.length; i++) { const b = cells[i - 1][1], c = cells[i][0], g = gaps.find(v => { const l = v.at(-1); return l[0] === index - 1 && Math.min(l[3], c) - Math.max(l[2], b) > 0; }); if (g) g.push([index, y, b, c]); else gaps.push([[index, y, b, c]]); } });
  for (const g of gaps) {
    if (g.length * step < 6 * stem) continue;
    for (const [ordered, way] of [[g, 1], [[...g].reverse(), -1]]) {
      const end = ordered.at(-1)[1]; if (Math.min(end - rows[0], rows.at(-1) - end) < 1.5 * stem) continue;   // hở ra ngoài: không phải góc
      const part = ordered.filter(v => Math.abs(v[1] - end) > 1.2 * stem && Math.abs(v[1] - end) < 6 * stem); if (part.length < 8) continue;
      const [l0, l1] = fit(part, 2), [r0, r1] = fit(part, 3), left = y => l0 + l1 * y, right = y => r0 + r1 * y, back = end - way * 3 * stem;
      if (right(end) - left(end) >= right(back) - left(back)) continue;   // hai mép phải chụm lại
      let y = end; while (right(y) - left(y) > 2) { const mid = (left(y) + right(y)) / 2; if (!runs(polys, y + way * 1.25 * stem).some(([a, b]) => a < mid && mid < b)) break; y += way; }
      if (Math.abs(y - end) < .5 * stem) continue;
      const start = end - way * 1.3 * stem; out.push([[left(start), start], [left(y), y], [right(y), y], [right(start), start]]);
    }
  }
  return out;
}
// Trừ hình nêm; đoạn cong không bị cắt thì trả lại nguyên đường cong, không để thành chuỗi điểm.
function subtract(contours, cuts) {
  const S = 64, C = ClipperLib.Clipper, pt = p => ({ X: Math.round(p[0] * S), Y: Math.round(p[1] * S) }), key = p => p.X + ',' + p.Y, curves = new Map();
  const polys = contours.map(c => { let from = c.start; const out = [pt(from)]; for (const s of c.segs) { const line = along(from, s).map(pt); if (s.length > 1) { const k = key(pt(from)); curves.set(k, [...(curves.get(k) || []), { line, s }]); } out.push(...line); from = s.at(-1); } return out; });
  const c = new C(), result = new ClipperLib.Paths(); c.PreserveCollinear = true;
  c.AddPaths(polys, ClipperLib.PolyType.ptSubject, true); c.AddPaths(cuts.map(q => q.map(pt)), ClipperLib.PolyType.ptClip, true);
  c.Execute(ClipperLib.ClipType.ctDifference, result, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  const biggest = list => list.reduce((a, b) => Math.abs(C.Area(b)) > Math.abs(C.Area(a)) ? b : a); if (!result.length) return contours;
  if (C.Area(biggest(result)) * C.Area(biggest(polys)) < 0) result.forEach(p => p.reverse());
  const ends = new Set(contours.flatMap(v => [v.start, ...v.segs.map(s => s.at(-1))]).map(p => key(pt(p)))), un = p => [p.X / S, p.Y / S];
  return result.filter(p => Math.abs(C.Area(p)) > 4 * S * S).map(p => {
    const first = Math.max(0, p.findIndex(v => ends.has(key(v)))), q = [...p.slice(first), ...p.slice(0, first)], segs = []; q.push(q[0]);
    for (let i = 0; i < q.length - 1;) { const hit = (curves.get(key(q[i])) || []).find(v => v.line.every((w, k) => q[i + 1 + k] && key(w) === key(q[i + 1 + k])));
      if (hit) { segs.push(hit.s); i += STEPS; } else segs.push([un(q[++i])]); }
    return { start: un(q[0]), segs };
  });
}
function carve(entries, em, lean, frozen) {
  const glyphs = read(entries, em, lean), aim = targets(glyphs), done = [], H = glyphs.find(g => g.entry.chars.includes('H')), x = glyphs.find(g => g.entry.chars.includes('x')); if (!aim || !H || !x) return done;
  const topOf = g => Math.max(...g.contours.map(c => yBox(c)[1]));
  for (const g of glyphs) {
    if (!'VWNvy'.includes(rootOf(g.char)) || frozen(g.entry)) continue;
    const top = topOf(g.group === 'hoa' ? H : x), cuts = wedges(g.contours.filter(c => { const [a, b] = yBox(c); return a < .5 * top && b > .5 * top; }).map(flatten), top, aim[g.group]); if (!cuts.length) continue;
    g.entry.path = { commands: commandsOf(subtract(g.contours, cuts).map(c => mapContour(c, ([u, v]) => [u + lean * v, v]))) }; done.push(g.char);
  }
  return done;
}
const settle = (entries, em, lean, frozen) => { for (let i = 0; i < 3; i++) { const glyphs = read(entries, em, lean), aim = targets(glyphs); if (!aim || !unevenOf(glyphs, aim, .03).some(v => !frozen(entries.find(e => e.chars.includes(v.char))))) break; balancePass(entries, em, lean, frozen); } };
// Cân cả bộ chữ tại chỗ (đổi entry.path, entry.advance). locked: chữ sửa tay; sửa tay chữ gốc (O) thì chữ có dấu của nó (Ô Ơ…) cũng giữ theo.
export function balanceEntries(entries, { em = 1000, lean = 0, locked = [], thin = false } = {}) {
  const hand = new Set(locked), frozen = entry => entry.chars.some(c => hand.has(c) || hand.has(rootOf(c)));   // hình dùng chung nhiều ký tự: khóa một là khóa cả
  balancePass(entries, em, lean, frozen); settle(entries, em, lean, frozen);
  const moved = level(entries, em, lean, frozen), carved = thin ? carve(entries, em, lean, frozen) : [];
  if (carved.length) settle(entries, em, lean, frozen);
  return { moved, carved };
}
export function fontEntries(font) {
  const chars = new Map(); for (const [code, index] of Object.entries(font.tables.cmap.glyphIndexMap)) { if (!index) continue; if (!chars.has(index)) chars.set(index, []); chars.get(index).push(String.fromCodePoint(Number(code))); }
  return Array.from({ length: font.glyphs.length }, (_, i) => { const g = font.glyphs.get(i); return { chars: chars.get(i) || [], path: { commands: g.path?.commands || [] }, advance: g.advanceWidth ?? font.unitsPerEm / 2 }; });
}
export const leanOf = font => Math.tan(-(font.tables.post?.italicAngle || 0) * Math.PI / 180);
// Đo cả font. applies: chuẩn này có dùng được không (serif tương phản cao, chữ viết, font không có hai nét đứng ở H n thì không).
export function stemReport(font) {
  const em = font.unitsPerEm, entries = fontEntries(font), glyphs = read(entries, em, leanOf(font)), aim = targets(glyphs), by = c => glyphs.find(g => g.entry.chars.includes(c)), no = reason => ({ applies: false, needs: false, reason, uneven: [], misaligned: [] });
  const pair = c => (by(c)?.strips || []).filter(l => isUpright(l.s));
  if (!aim || !by('x') || !by('O') || pair('H').length !== 2 || pair('n').length !== 2) return no('H, n không có đúng hai nét đứng');
  for (const c of 'Hn') { const [a, b] = pair(c); if (Math.max(a.w, b.w) / Math.min(a.w, b.w) > 1.25) return no('hai nét của ' + c + ' cố ý dày mỏng khác nhau'); }
  const O = by('O'), turned = O.contours.map(c => flatten(c).map(([x, y]) => [y, x])), xs = turned.flat().map(p => p[1]), bar = runs(turned, (Math.min(...xs) + Math.max(...xs)) / 2 + .37)[0];
  if (!bar || (bar[1] - bar[0]) / aim['cong hoa'] < .5) return no('font tương phản thanh đậm');
  const uneven = unevenOf(glyphs, aim, .08), misaligned = misalignedOf(entries), letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', off = new Set([...uneven, ...misaligned].map(v => v.char).filter(c => letters.includes(c)));
  return { applies: true, uneven, misaligned, off: [...off], needs: off.size >= NEEDS || misaligned.some(v => v.char !== 'g' && Math.abs(v.top / v.line - 1) > .05) };
}
// Font của nhà thiết kế cũng có vài chữ chỉnh quang học lệch chuẩn (đo 22/12/2026: Arial 2, Segoe UI 3, Calibri 5, Tahoma 9,
// Franklin Gothic 12, Courier New 14; Sử Việt Kiêu Hùng 17–23). Từ mức này trở lên, hoặc có chữ lệch hàng quá 5%, mới hỏi người dùng.
export const NEEDS = 15;
export const stemMessage = r => r.needs ? 'Nét chưa đều hoặc chữ lệch hàng so với H, n: ' + r.off.join(' ') + '.' : '';
