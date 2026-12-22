// Đường cong ít điểm neo đi qua một dãy điểm (Schneider): dấu và râu Xưởng dựng có viền như người vẽ, không phải hàng chục mẩu thẳng.
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], dot = (a, b) => a[0] * b[0] + a[1] * b[1], unit = v => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l]; };
const at = (c, t) => { const u = 1 - t; return [0, 1].map(k => u ** 3 * c[0][k] + 3 * u * u * t * c[1][k] + 3 * u * t * t * c[2][k] + t ** 3 * c[3][k]); };
function solve(points, ts, t0, t1) {
  const a = points[0], d = points.at(-1), chord = Math.hypot(...sub(d, a)); let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
  points.forEach((p, i) => {
    const t = ts[i], u = 1 - t, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b0 = u ** 3 + b1, b3 = t ** 3 + b2, v0 = [t0[0] * b1, t0[1] * b1], v1 = [t1[0] * b2, t1[1] * b2], rest = [p[0] - a[0] * b0 - d[0] * b3, p[1] - a[1] * b0 - d[1] * b3];
    c00 += dot(v0, v0); c01 += dot(v0, v1); c11 += dot(v1, v1); x0 += dot(v0, rest); x1 += dot(v1, rest);
  });
  const det = c00 * c11 - c01 * c01; let l = det ? (x0 * c11 - x1 * c01) / det : 0, r = det ? (c00 * x1 - c01 * x0) / det : 0;
  if (!(l > .02 * chord && r > .02 * chord && l < 3 * chord && r < 3 * chord)) l = r = chord / 3;
  return [a, [a[0] + t0[0] * l, a[1] + t0[1] * l], [d[0] + t1[0] * r, d[1] + t1[1] * r], d];
}
function fit(points, t0, t1, tolerance, depth) {
  if (points.length < 3) { const [a, d] = [points[0], points.at(-1)], l = Math.hypot(...sub(d, a)) / 3; return [[a, [a[0] + t0[0] * l, a[1] + t0[1] * l], [d[0] + t1[0] * l, d[1] + t1[1] * l], d]]; }
  let ts = [0]; for (let i = 1; i < points.length; i++) ts.push(ts[i - 1] + Math.hypot(...sub(points[i], points[i - 1]))); ts = ts.map(v => v / ts.at(-1));
  let curve, worst, where;
  for (let pass = 0; pass < 6; pass++) {
    curve = solve(points, ts, t0, t1); worst = 0; where = points.length >> 1;
    points.forEach((p, i) => { const e = Math.hypot(...sub(at(curve, ts[i]), p)); if (e > worst) { worst = e; where = i; } });
    if (worst <= tolerance) return [curve];
    ts = ts.map((t, i) => { if (!i || i === points.length - 1) return t; let best = t, gap = Infinity; for (let k = -6; k <= 6; k++) { const v = Math.max(0, Math.min(1, t + k * .01)), e = Math.hypot(...sub(at(curve, v), points[i])); if (e < gap) { gap = e; best = v; } } return best; });
  }
  if (depth <= 0) return [curve];
  // Không chẻ ra mẩu ngắn hơn 6 đơn vị: mẩu vụn làm viền sượng khi phóng to.
  const far = (i, j) => Math.hypot(...sub(points[i], points[j])) >= 6, last = points.length - 1, fits = points.map((_, i) => i).filter(i => i > 0 && i < last && far(i, 0) && far(i, last));
  if (!fits.length) return [curve];
  where = fits.reduce((best, i) => Math.abs(i - where) < Math.abs(best - where) ? i : best);
  where = Math.max(1, Math.min(points.length - 2, where)); const turn = unit(sub(points[where + 1], points[where - 1]));
  return [...fit(points.slice(0, where + 1), t0, [-turn[0], -turn[1]], tolerance, depth - 1), ...fit(points.slice(where), turn, t1, tolerance, depth - 1)];
}
const round = v => Math.round(v * 10) / 10;
// Nối tiếp từ điểm đầu của dãy (đã đứng ở đó). Dãy thẳng thì chỉ một đoạn thẳng.
export function smoothEdge(points, tolerance = .3) {
  const list = points.filter((p, i) => !i || Math.hypot(...sub(p, points[i - 1])) > .05); if (list.length < 2) return '';
  const a = list[0], d = list.at(-1), way = unit(sub(d, a));
  if (list.every(p => Math.abs((p[0] - a[0]) * way[1] - (p[1] - a[1]) * way[0]) < .3)) return 'L' + round(d[0]) + ' ' + round(d[1]);
  return fit(list, unit(sub(list[1], a)), unit(sub(list.at(-2), d)), tolerance, 4).map(c => 'C' + c.slice(1).map(p => round(p[0]) + ' ' + round(p[1])).join(' ')).join(' ');
}
// Hình kín từ các cạnh trơn; giữa hai cạnh là góc nhọn.
export function smoothShape(...edges) {
  const [x, y] = edges[0][0];
  return 'M' + round(x) + ' ' + round(y) + ' ' + edges.map((edge, i) => (i ? 'L' + round(edge[0][0]) + ' ' + round(edge[0][1]) + ' ' : '') + smoothEdge(edge)).join(' ') + ' Z';
}
// Đường viền kín do phép cắt/hợp đa giác trả về (hàng trăm mẩu ngắn) → đường cong ít điểm neo; chỗ quay gắt hơn 35° giữ thành góc.
export function smoothClosed(points, tolerance = .5) {
  let p = points.filter((q, i) => !i || Math.hypot(...sub(q, points[i - 1])) > .01); const list = [];
  for (const q of p) if (!list.length || Math.hypot(...sub(q, list.at(-1))) > 2.5) list.push(q);
  while (list.length > 3 && Math.hypot(...sub(list[0], list.at(-1))) <= 2.5) list.pop();
  const n = list.length; if (n < 4) return 'M' + points.map(q => q.map(round).join(' ')).join(' L') + ' Z';
  const turn = i => { const a = unit(sub(list[i], list[(i - 1 + n) % n])), b = unit(sub(list[(i + 1) % n], list[i])); return Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180 / Math.PI; };
  let corners = list.map((_, i) => i).filter(i => turn(i) > 35); if (!corners.length) corners = [0, n >> 1];
  else if (corners.length === 1) corners.push((corners[0] + (n >> 1)) % n);
  corners.sort((a, b) => a - b);
  return smoothShape(...corners.map((from, k) => { const to = corners[(k + 1) % corners.length] + (k + 1 === corners.length ? n : 0), edge = []; for (let i = from; i <= to; i++) edge.push(list[i % n]); return edge; }).map(edge => edge));
}
// Cạnh song song với đường tâm: chỗ tâm cong gắt hơn nửa bề dày thì cạnh trong gấp ngược lại; bỏ các điểm đi lùi đó.
export function unfolded(edge, center) {
  const out = [edge[0]];
  for (let i = 1; i < edge.length; i++) { const c = center[Math.min(i, center.length - 1)], b = center[Math.min(i, center.length - 1) - 1] || center[0], way = sub(c, b); while (out.length && dot(sub(edge[i], out.at(-1)), way) <= 0) out.pop(); out.push(edge[i]); }
  return out;
}
