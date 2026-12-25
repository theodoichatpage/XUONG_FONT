import opentype from 'opentype.js';
import ClipperLib from 'clipper-lib';
import svg2ttf from 'svg2ttf';
import { familyWeights, familyStyles } from './family-styles.js';
import { familyPreflight, missingFamilyStyles } from './family-validation.js';
import { charset, composeVietnamese } from './vietnamese.js';
import { importAccentSamples } from './font-import.js';
import { auditMarks, auditMessage } from './rule-audit.js';
import svgpath from 'svgpath';
import outline from '../scripts/lib/outline-metrics.cjs';
const checkSet = new Set(charset);
const { applyStyleMetadata } = require('../src/font-style-metadata');
const escapeXML = value => String(value).replace(/[&<>"']/g, ch => '&#' + ch.codePointAt(0) + ';');
const { addKerning } = require('../src/kern-table');
const { finishFont } = require('../src/finish-font');
import { compareStyle, measureStyle } from './style-evenness.js';
import { targetStems, stemBetween } from './stem-ratio.js';
import { collisionKerning, mergeKerning } from './collision-kerning.js';
import { deriveComplexSymbols, isDerivedSymbol } from './complex-symbols.js';
import { balanceEntries, fontEntries, leanOf } from './stem-balance.js';

// Chữ Việt có dấu (trừ râu ơ ư và Đ đ vốn liền thân).
const isAccented = char => checkSet.has(char) && [...char.normalize('NFD')].length > 1;
const toD = (path, upm) => svgpath(path.toPathData(3)).scale(1000 / upm).toString();
function fromD(d, upm) {
  const output = new opentype.Path();
  svgpath(d).scale(upm / 1000).abs().unshort().unarc().iterate(segment => {
    const [c, ...v] = segment;
    if (c === 'M') output.moveTo(v[0], v[1]);
    else if (c === 'L') output.lineTo(v[0], v[1]);
    else if (c === 'Q') output.quadraticCurveTo(v[0], v[1], v[2], v[3]);
    else if (c === 'C') output.curveTo(v[0], v[1], v[2], v[3], v[4], v[5]);
    else if (c === 'Z') output.close();
  });
  return output;
}
// Ghép lại chữ có dấu sau khi đổi độ đậm, từ thân chữ đã đổi độ đậm và dấu của nhà thiết kế.
// upright[i].light: bản chữ có dấu chỉ đổi độ đậm 0.27 lần (bề dày dấu tăng chậm hơn thân: skill "Bề dày theo độ đậm"),
// dùng làm nguồn hình dấu; dấu được đặt lại theo chuẩn đo (khoảng hở, hai tầng) như Tạo dấu tiếng Việt.
// Ghép lại giữ đúng bố cục dấu của chính font (người dùng 22/11/2026: hệ dấu xây từ thông số font gốc): tách glyph
// gốc thành thân (cả râu, gạch Đ, chấm i có sẵn) và dấu rời; thân đổi độ đậm đầy đủ, dấu lấy từ bản đổi độ đậm nhẹ,
// đặt lại theo đúng khoảng cách tới đỉnh/chân thân và lệch ngang như glyph gốc. Không dùng cỡ/khoảng hở của font khác.
// tittled (ị): chấm trên là một phần của chữ i, đi cùng thân; chỉ chấm nặng là dấu.
function splitMarks(path, capHeight, reference, horned = false, tittled = false) {
  const parts = [];
  for (const command of path.commands) { if (command.type === 'M') parts.push([]); parts.at(-1)?.push(command); }
  // Khung đúng theo đường cong (không lấy điểm điều khiển: điểm điều khiển vồng trên đỉnh o làm đỉnh thân cao hơn
  // thật ~20 đơn vị, đặt dấu theo đó thì hở dấu–thân hụt đi).
  const boxOf = cmds => { const p = new opentype.Path(); p.commands = cmds; const b = p.getBoundingBox();
    return { x0: b.x1, x1: b.x2, y0: b.y1, y1: b.y2 }; };
  const boxes = parts.map(boxOf), low = .3 * capHeight;
  // Chiều contour: dấu là contour ngoài (cùng chiều contour lớn nhất); lòng chữ (e, o) ngược chiều, thuộc thân.
  const area = cmds => { let a = 0; const pts = cmds.filter(c => Number.isFinite(c.x)); for (let k = 0; k < pts.length; k++) { const p = pts[k], q = pts[(k + 1) % pts.length]; a += p.x * q.y - q.x * p.y; } return a / 2; };
  const areas = parts.map(area), main = areas.reduce((m, a) => Math.abs(a) > Math.abs(m) ? a : m, 0);
  const anchor = boxes.filter(b => b.y0 < low);
  if (!anchor.length) return null;
  // Đỉnh thân tính từ các contour chạm vùng chân; contour vẽ chồng lên thân (râu ơ ư vẽ thành contour riêng) bắt đầu
  // thấp hơn đỉnh thân nên thuộc thân, không phải dấu.
  const anchorTop = Math.max(...anchor.map(b => b.y1));
  // Chân thân có thể cao hơn đường chân (Y của Sử Việt Kiêu Hùng): chấm nặng nằm dưới chân thân là dấu, không so với số 0.
  const mainBox = boxes[areas.indexOf(main)], foot = Math.max(2, Math.min(mainBox.y0, ...boxes.filter((b, k) => k !== areas.indexOf(main) && b.y0 > Math.min(...boxes.map(x => x.y0))).map(b => b.y1 - 4)) + 2);   // chỉ mẩu thấp nhất là chấm
  const body = [], marks = [];
  // Dấu trên: contour ngoài nằm hẳn trên vùng chân (y0 ≥ 0.3 chiều cao hoa), kể cả hỏi của ở (thấp hơn đầu râu).
  // Dấu dưới (nặng): contour ngoài nằm hẳn dưới đường chân.
  // Bản đổi độ đậm nhẹ: râu vẽ chồng đã hợp vào thân nên nhận dấu theo vị trí dấu của glyph gốc (reference).
  // Theo độ cao: contour ngoài nằm từ đáy dấu trên thấp nhất của glyph gốc trở lên là dấu trên; nằm dưới đỉnh dấu dưới
  // là nặng (dấu mảnh có thể vỡ thành vài mẩu: lấy hết).
  if (reference) {
    const ups = reference.marks.filter(m => m.upper), downs = reference.marks.filter(m => !m.upper);
    const upFrom = ups.length ? Math.min(...ups.map(m => m.b.y0)) - 15 : Infinity, downTo = downs.length ? Math.max(...downs.map(m => m.b.y1)) + 15 : -Infinity;
    // Dấu tầng dưới của chồng hai tầng (mũ của ổ) tụt xuống theo độ nới, có thể thấp hơn mốc đáy dấu gốc − 15
    // (Migra ExtraBold: mũ ổ 547 < 551, bị tính là thân, hỏi rơi xuống dính o thành "ơ"): contour ngoài nằm hẳn trên
    // đỉnh thân của chính bản này (contour chạm vùng chân) cũng là dấu.
    const lightAnchor = boxes.filter(b => b.y0 < low), lightTop = lightAnchor.length ? Math.max(...lightAnchor.map(b => b.y1)) : Infinity;
    parts.forEach((cmds, k) => { const b = boxes[k], outer = Math.sign(areas[k]) === Math.sign(main);
      (outer && (b.y0 >= upFrom || (ups.length && b.y0 >= lightTop + 2)) ? marks.push({ cmds, b, upper: true }) : outer && b.y1 <= downTo && b.y1 <= foot ? marks.push({ cmds, b, upper: false }) : body.push(cmds)); });
  }
  // Ở Ử ở ử: râu liền thân cao hơn đáy dấu hỏi nên so với đỉnh thân (đã gồm râu) thì hỏi bị tính là thân, thu mảnh cùng thân và
  // tan mất. Contour ngoài nằm ở phần trên, giữa thân chữ (râu nằm ở mép phải) là dấu.
  const span = { x0: Math.min(...anchor.map(b => b.x0)), x1: Math.max(...anchor.map(b => b.x1)) };
  const overHorn = b => horned && b.y0 > .8 * anchorTop && Math.abs((b.x0 + b.x1) / 2 - (span.x0 + span.x1) / 2) < .25 * (span.x1 - span.x0);
  if (!reference) parts.forEach((cmds, k) => { const b = boxes[k], outer = Math.sign(areas[k]) === Math.sign(main);
    (!tittled && outer && (b.y0 >= anchorTop - 2 || overHorn(b)) ? marks.push({ cmds, b, upper: true }) : outer && b.y1 <= foot && parts.length > 1 && Math.abs(areas[k]) < Math.abs(main) * .45 ? marks.push({ cmds, b, upper: false }) : body.push(cmds)); });
  if (!marks.length) return null;
  const bodyPath = new opentype.Path(); bodyPath.commands = body.flat().map(c => ({ ...c }));
  const bb = boxOf(body.flat());
  return { body: bodyPath, marks, top: bb.y1, bottom: bb.y0, cx: (bb.x0 + bb.x1) / 2 };
}
const boxOfCommands = cmds => { const p = new opentype.Path(); p.commands = cmds; const b = p.getBoundingBox(); return { x0: b.x1, x1: b.x2, y0: b.y1, y1: b.y2 }; };
function recomposeOwn(entry, bodyWeigh, capHeight, markWeigh) {
  const original = splitMarks(entry.original, capHeight, undefined, entry.horned, entry.tittled);
  // Không có dấu rời (Ơ Ư: râu vẽ chồng thành contour riêng làm đổi phép đếm): đổi độ đậm cả glyph như chữ thường.
  if (!original) { const whole = bodyWeigh(entry.original, entry.amount, entry.horned, entry.kind); return whole?.commands?.length ? whole : null; }
  let light = splitMarks(entry.light, capHeight, original);
  // Bản đổi độ đậm nhẹ phải còn đủ mọi dấu của glyph gốc: tâm mỗi dấu gốc nằm trong một dấu của bản nhẹ (so tâm,
  // không so khung chồng nhau: khung mũ và hỏi của ẩ chồng lên nhau nên mất mũ vẫn tưởng còn đủ).
  const holds = (m, l) => { const x = (m.b.x0 + m.b.x1) / 2, y = (m.b.y0 + m.b.y1) / 2; return l.b.x0 <= x && x <= l.b.x1 && l.b.y0 <= y && y <= l.b.y1; };
  // Bước dò độ mảnh có lúc thu quá tay: dấu vỡ thành mẩu hay còn như sợi tóc (hỏi của Ở ExtraLight, Ử Thin của Sử Việt Kiêu
  // Hùng). Khác số mẩu hoặc còn dưới 40% mực gốc cũng coi như mất dấu.
  const inkOf = cmds => { const p = new opentype.Path(); p.commands = cmds; return Math.abs(contours(p).reduce((sum, c) => sum + CL.Clipper.Area(c), 0)); };
  const complete = light?.marks.length === original.marks.length && original.marks.every(m => light.marks.some(l => l.upper === m.upper && holds(m, l) && inkOf(l.cmds) >= .4 * inkOf(m.cmds)));
  // Nặng là chấm đặc: không nới/thu như nét mà phóng quanh tâm theo nét thân, nên vẫn tròn và cân với dấu chấm của kiểu mới.
  const dot = mark => {
    const size = Math.max(mark.b.x1 - mark.b.x0, mark.b.y1 - mark.b.y0), by = Math.max(.45, (size + 1.6 * entry.amount) / size), cx = (mark.b.x0 + mark.b.x1) / 2, cy = (mark.b.y0 + mark.b.y1) / 2;
    const cmds = mark.cmds.map(c => { const n = { ...c }; for (const [x, y] of [['x', 'y'], ['x1', 'y1'], ['x2', 'y2']]) if (Number.isFinite(n[x])) { n[x] = cx + (n[x] - cx) * by; n[y] = cy + (n[y] - cy) * by; } return n; });
    return { ...mark, cmds, b: boxOfCommands(cmds) };
  };
  // Bản đổi độ đậm nhẹ mất dấu (dấu mảnh tan khi thu, dấu tầng dưới dính thân): lấy dấu của glyph gốc, đổi độ đậm
  // riêng phần dấu (0.27 lần), đặt theo thân gốc. Nặng là chấm đặc: giữ nguyên.
  if (!complete) {
    const marks = original.marks.map(mark => {
      if (!mark.upper) return dot(mark);
      if (!markWeigh) return mark;
      const path = new opentype.Path(); path.commands = mark.cmds.map(c => ({ ...c }));
      for (const share of [1, .7, .4]) try { const thin = markWeigh(path, share); if (thin?.commands?.length && inkOf(thin.commands) >= .4 * inkOf(mark.cmds)) { const b = thin.getBoundingBox(); return { ...mark, cmds: thin.commands, b: { x0: b.x1, x1: b.x2, y0: b.y1, y1: b.y2 } }; } } catch { /* giữ dấu gốc */ }
      return mark;
    });
    light = { ...original, marks };
  }
  // Kiểu mảnh: dấu nào chưa mảnh đi như mức chung (Ừ Ữ Thin của Sử Việt Kiêu Hùng còn dày như bản gốc) thì thu lại riêng từ dấu gốc.
  // Kiểu đậm cũng vậy: dấu nào lỡ đậm theo thân (hỏi của Ở Bold) thì làm lại từ dấu gốc với mức riêng của dấu.
  if (markWeigh && (entry.amount > 0 || markWeigh.ratio)) light = { ...light, marks: light.marks.map(l => {
    const from = l.upper && original.marks.find(m => m.upper && holds(m, l)); if (!from) return l;
    const pathOf = cmds => { const p = new opentype.Path(); p.commands = cmds.map(c => ({ ...c })); return p; }, thick = breadthOf(pathOf(from.cmds));
    let most = (markWeigh.ratio + .12) * thick; if (entry.amount > 0) try { most = 1.1 * breadthOf(markWeigh(pathOf(from.cmds), 1)); } catch { return l; }
    if (breadthOf(pathOf(l.cmds)) < most) return l;
    for (const share of [1, .8, .6]) try { const thin = markWeigh(pathOf(from.cmds), share); if (thin?.commands?.length && topology(thin) === topology(pathOf(from.cmds))) { const b = boxOfCommands(thin.commands), dx = (l.b.x0 + l.b.x1 - b.x0 - b.x1) / 2, dy = l.b.y0 - b.y0, cmds = thin.commands.map(c => { const n = { ...c }; for (const [x, y] of [['x', 'y'], ['x1', 'y1'], ['x2', 'y2']]) if (Number.isFinite(n[x])) { n[x] += dx; n[y] += dy; } return n; }); return { ...l, cmds, b: boxOfCommands(cmds) }; } } catch { /* thử nhẹ hơn */ }
    return l;
  }) };
  // Ờ ớ ử ữ…: thân (cả râu) vẽ giống ơ ư gốc thì dùng đúng thân ơ ư đã đổi độ đậm, để râu cả nhóm giống nhau.
  if (complete) light = { ...light, marks: light.marks.map(l => l.upper ? l : dot(original.marks.find(m => !m.upper && holds(m, l)) || l)) };
  let body = null;
  if (entry.horned && entry.hornRoot) {
    const own = original.body.getBoundingBox(), root = entry.hornRoot.original.getBoundingBox(), ink = inkOf(original.body.commands), rootInk = inkOf(entry.hornRoot.original.commands);
    if (Math.abs(ink / rootInk - 1) < .02 && ['x1', 'y1', 'x2', 'y2'].every(side => Math.abs(own[side] - root[side]) <= .005 * (capHeight / .7))) { body = new opentype.Path(); body.commands = entry.hornRoot.path.commands.map(c => { const n = { ...c }, dx = own.x1 - root.x1; for (const x of ['x', 'x1', 'x2']) if (Number.isFinite(n[x])) n[x] += dx; return n; }); }
  }
  body ??= bodyWeigh(original.body, entry.amount, entry.horned, entry.kind);
  if (!body?.commands?.length) return null;
  const box = body.getBoundingBox(), cx = (box.x1 + box.x2) / 2;
  const out = new opentype.Path(); out.commands = body.commands.map(c => ({ ...c }));
  // Khoảng hở dấu–thân giữ đúng như glyph gốc (skill Tạo family: đặt đúng khoảng cách tới đỉnh/chân thân như glyph
  // gốc). Bản nhẹ đã nới cả thân lẫn dấu nên hở còn hở gốc − 2 lần độ nới (Migra ExtraBold: hở ó 0.04 x-height,
  // chuẩn 0.10–0.17): đặt đáy dấu trên cách đỉnh thân mới đúng hở gốc, đỉnh dấu dưới cách chân thân mới đúng hở gốc.
  const lowest = (list, upper) => list.filter(m => m.upper === upper), edge = (list, upper) => upper ? Math.min(...list.map(m => m.b.y0)) : Math.max(...list.map(m => m.b.y1));
  const shiftOf = upper => {
    const own = lowest(original.marks, upper), now = lowest(light.marks, upper);
    if (!own.length || !now.length) return upper ? box.y2 - light.top : box.y1 - light.bottom;
    return upper ? box.y2 + (edge(own, true) - original.top) - edge(now, true) : box.y1 - (original.bottom - edge(own, false)) - edge(now, false);
  };
  // Chữ có râu: đỉnh khung thân là đầu râu, râu dời theo cách riêng nên không dùng làm mốc; đỉnh thân thật đứng yên.
  const own = original.marks.filter(m => m.upper), now = light.marks.filter(m => m.upper);
  const dyUp = entry.horned && entry.amount < 0 && own.length && now.length ? edge(own, true) - edge(now, true) : shiftOf(true), dyDown = shiftOf(false);
  // Kiểu đậm: hai dấu chồng (Ẩ Ẫ Ẵ) nở ra thì dính nhau. Nâng dấu trên từng chút tới khi hở như bản gốc (tối đa 8 đơn vị).
  if (entry.amount > 0) {
    const unit = capHeight / 700, shapeAt = cmds => { const p = new opentype.Path(); p.commands = cmds; return prepared(p); };
    const touch = (a, b, room) => clip(CL.ClipType.ctIntersection, offsetPolygons(shapeAt(a), room, 2, CL.JoinType.jtRound), shapeAt(b)).length > 0;
    const pile = original.marks.filter(m => m.upper).sort((a, b) => a.b.y0 + a.b.y1 - b.b.y0 - b.b.y1), stack = light.marks.filter(m => m.upper).sort((a, b) => a.b.y0 + a.b.y1 - b.b.y0 - b.b.y1);
    if (pile.length === 2 && stack.length === 2) {
      const room = [8, 5, 3, 1.5].map(v => v * unit).find(v => !touch(pile[1].cmds, pile[0].cmds, v)) ?? unit;
      let lift = 0; const raised = by => stack[1].cmds.map(c => { const n = { ...c }; for (const y of Y) if (Number.isFinite(n[y])) n[y] += by; return n; });
      while (lift < 60 * unit && touch(raised(lift), stack[0].cmds, room)) lift += 2 * unit;
      if (lift) light = { ...light, marks: light.marks.map(m => m === stack[1] ? { ...m, cmds: raised(lift), b: { ...m.b, y0: m.b.y0 + lift, y1: m.b.y1 + lift } } : m) };
    }
  }
  for (const mark of light.marks) {
    const dy = mark.upper ? dyUp : dyDown, dx = cx - light.cx;
    for (const c of mark.cmds) { const n = { ...c }; for (const [x, y] of [['x', 'y'], ['x1', 'y1'], ['x2', 'y2']]) if (Number.isFinite(n[x])) { n[x] += dx; n[y] += dy; } out.commands.push(n); }
  }
  return out;
}
function recomposeWelded(upright, targetsIndex, codePointsByGlyph, upm, bodyWeigh, capHeight, markWeigh) {
  const own = new Map();
  if (bodyWeigh) for (const i of targetsIndex) {
    const entry = upright[i];
    try { const path = entry?.original && entry.light ? recomposeOwn(entry, bodyWeigh, capHeight, markWeigh) : null; if (path) own.set(i, { path, advance: entry.advance }); else if (globalThis.process?.env?.DEBUG_FAMILY) console.log('own null', i); } catch (error) { if (globalThis.process?.env?.DEBUG_FAMILY) console.log('own throw', i, error.message); }
  }
  const glyphs = new Map(), indexOf = new Map(), targets = new Set();
  upright.forEach(({ path, light, advance }, i) => {
    for (const code of codePointsByGlyph.get(i) || []) {
      const char = String.fromCodePoint(code), shape = targetsIndex.has(i) && light ? light : path;
      indexOf.set(char, i);
      if (targetsIndex.has(i)) targets.add(char);
      if (shape.commands.length || char === ' ') glyphs.set(char, { char, d: shape.commands.length ? toD(shape, upm) : '', advance: advance * 1000 / upm, source: 'Font gốc' });
    }
  });
  // Dấu lấy từ chính font gốc (đã đổi độ đậm), kể cả dấu chỉ có ở chữ tiếng Việt (hỏi ở ỏ, nặng ở ọ): không dựng
  // dấu theo cỡ của font khác (hỏi Sử Việt Kiêu Hùng cao 122 bị dựng thành 189 theo chuẩn 0.35 x-height).
  importAccentSamples(glyphs, { vietnamese: true });
  const out = new Map(own);
  for (const glyph of composeVietnamese(glyphs, char => targets.has(char) && !own.has(indexOf.get(char)))) {
    if (!targets.has(glyph.char) || !glyph.d || own.has(indexOf.get(glyph.char))) continue;
    out.set(indexOf.get(glyph.char), { path: fromD(glyph.d, upm), advance: glyph.advance * upm / 1000 });
  }
  return out;
}

function slantPath(path, angle) {
  const output = new opentype.Path(), shear = Math.tan(angle * Math.PI / 180);
  output.commands = path.commands.map(command => {
    const next = { ...command };
    for (const [x,y] of [['x','y'],['x1','y1'],['x2','y2']]) if (Number.isFinite(next[x])) next[x] += shear * next[y];
    return next;
  });
  return output;
}

function contours(path) {
  const paths = [];
  let points, start, current;
  for (const command of path.commands) {
    if (command.type === 'M') {
      points = [];
      paths.push(points);
      start = current = { x: command.x, y: command.y };
      points.push({ X: Math.round(current.x * 16), Y: Math.round(current.y * 16) });
    } else if (command.type === 'Z') current = start;
    else {
      const end = { x: command.x, y: command.y };
      const origin = current;
      const steps = command.type === 'L' ? 1 : Math.max(8, Math.min(64, Math.ceil(
        (Math.hypot(end.x - origin.x, end.y - origin.y) +
          Math.hypot(command.x1 - origin.x, command.y1 - origin.y)) / 12)));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        let x = end.x, y = end.y;
        if (command.type === 'Q') {
          x = u*u*origin.x + 2*u*t*command.x1 + t*t*end.x;
          y = u*u*origin.y + 2*u*t*command.y1 + t*t*end.y;
        } else if (command.type === 'C') {
          x = u*u*u*origin.x + 3*u*u*t*command.x1 + 3*u*t*t*command.x2 + t*t*t*end.x;
          y = u*u*u*origin.y + 3*u*u*t*command.y1 + 3*u*t*t*command.y2 + t*t*t*end.y;
        }
        points.push({ X: Math.round(x * 16), Y: Math.round(y * 16) });
      }
      current = end;
    }
  }
  return paths.filter(points => points.length >= 3);
}

const CL = ClipperLib;
function prepared(path) {
  const polygons = CL.Clipper.SimplifyPolygons(contours(path), CL.PolyFillType.pftNonZero);
  // The largest contour determines the exterior winding.
  const largest = polygons.reduce((best, polygon) =>
    Math.abs(CL.Clipper.Area(polygon)) > Math.abs(CL.Clipper.Area(best)) ? polygon : best, []);
  if (largest.length && !CL.Clipper.Orientation(largest)) polygons.forEach(polygon => polygon.reverse());
  return polygons;
}
// Nới/thu nét song song từng cạnh. Góc nhọn (miter), không bo tròn: font góc sắc (UTM Bebas...) giữ góc chân chữ và
// đỉnh nét. Đường cong đã được chia nhỏ thành đoạn ngắn nên vẫn cong mượt. Góc dài hơn `limit` lần độ nới bị cắt bằng.
function offsetPolygons(polygons, amount, limit, join = CL.JoinType.jtMiter) {
  const offset = new CL.ClipperOffset(limit, .5);
  offset.AddPaths(polygons, join, CL.EndType.etClosedPolygon);
  const result = new CL.Paths();
  offset.Execute(result, amount * 16);
  if (polygons.length && !result.length) throw new Error('Không thể cân nét một ký tự. Hãy giảm độ đậm.');
  return result;
}
function toPath(polygons, amount) {
  const output = new opentype.Path();
  for (const polygon of polygons) {
    if (!polygon.length) continue;
    output.moveTo(polygon[0].X / 16 + amount, polygon[0].Y / 16);
    for (const point of polygon.slice(1)) output.lineTo(point.X / 16 + amount, point.Y / 16);
    output.close();
  }
  return output;
}
function clip(type, subject, clipPaths) {
  const clipper = new CL.Clipper(), out = new CL.Paths();
  clipper.AddPaths(subject, CL.PolyType.ptSubject, true);
  if (clipPaths.length) clipper.AddPaths(clipPaths, CL.PolyType.ptClip, true);
  clipper.Execute(type, out, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero);
  return out;
}
const shapeOf = polygons => {
  // Bỏ hạt bụi dò ảnh (< 6×6 đơn vị, ví dụ chấm 5 đơn vị² cạnh chữ w): không phải nét chữ, không tính vào lòng chữ/nét rời.
  const simple = CL.Clipper.SimplifyPolygons(polygons, CL.PolyFillType.pftNonZero).filter(p => Math.abs(CL.Clipper.Area(p)) > 36 * 256);
  const positive = simple.filter(p => CL.Clipper.Orientation(p)).length;
  return [simple.length, Math.min(positive, simple.length - positive)].join(':');
};
// Mũi nhọn bị cắt để khỏi đâm xuyên nét để lại một đoạn bằng (lòng A, khe M thành đường ngang). Thu đoạn đó về một điểm
// để góc vẫn nhọn: đỉnh ở giữa đoạn cắt, hai cạnh mỗi bên nghiêng thêm nửa đoạn.
function repoint(result, source, amount) {
  // Cạnh thường của bản thu mảnh song song với một cạnh gốc và cách nó đúng độ thu; đoạn cắt mũi nhọn thì không.
  const distance = Math.abs(amount) * 16, edges = source.flatMap(polygon => polygon.map((a, i) => [a, polygon[(i + 1) % polygon.length]]));
  const offsetEdge = (a, b) => edges.some(([p, q]) => {
    const dx = q.X - p.X, dy = q.Y - p.Y, length = Math.hypot(dx, dy), ex = b.X - a.X, ey = b.Y - a.Y;
    if (!length || Math.abs(dx * ey - dy * ex) > .01 * length * Math.hypot(ex, ey)) return false;
    return Math.abs(Math.abs((a.X - p.X) * dy - (a.Y - p.Y) * dx) / length - distance) < 24;
  });
  const cuts = [];
  for (const polygon of result) polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    if (Math.hypot(b.X - a.X, b.Y - a.Y) < 4 * distance && !offsetEdge(a, b)) cuts.push([a, b]);
  });
  const near = (p, q) => Math.hypot(p.X - q.X, p.Y - q.Y) < 32;
  const isCut = (a, b) => cuts.some(([p, q]) => (near(a, p) && near(b, q)) || (near(a, q) && near(b, p)));
  return result.map(polygon => {
    const out = polygon.slice();
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const a = out[i], b = out[(i + 1) % out.length];
      if (!isCut(a, b)) continue;
      const tip = { X: Math.round((a.X + b.X) / 2), Y: Math.round((a.Y + b.Y) / 2) };
      out.splice(i, 1, tip);
      out.splice((i + 1) % out.length, 1);
      if (i >= out.length) break;
    }
    return out;
  });
}
function embolden(path, amount, limit = 6, join = CL.JoinType.jtMiter) {
  return toPath(offsetPolygons(prepared(path), amount, limit, join), amount);
}
const topology = value => shapeOf(contours(value));
// Thu mảnh: góc từ 60° trở lên giữ đúng đường song song. Góc hẹp hơn (khe giữa chữ M, đỉnh lòng chữ A, chỗ nối móc
// số 6) nếu để trọn mũi nhọn sẽ đâm sâu vào nét hoặc xuyên thủng nét, nên cắt ở 2 lần độ thu rồi thu chỗ cắt về một
// điểm: góc vẫn nhọn, không thành đường ngang. Làm đậm: giữ giới hạn mũi nhọn 6 lần; mũi nào làm dính nét thì chỉ
// cắt riêng mũi đó ở 2 lần. Cuối cùng mới bo tròn cả glyph.
// Thu mảnh: mỗi mũi nhọn (góc lõm hẹp) đi sâu theo đúng đường song song, chỉ dừng lại khi phần nét còn lại phía trước
// mỏng hơn 60% thành nét gốc (theo tỷ lệ nét thân), và không sâu quá 6 lần độ thu (tránh khe dài ở chỗ nối móc số 6). Không cắt mọi
// mũi ở 2 lần độ thu rồi kéo về một điểm: như vậy cạnh xiên của M, A bị kéo lệch, nét thành hình nêm, dày mỏng không đều.
function truncateSpikes(source, amount, stemRatio, newStem = 0, capHeight = 0) {
  truncateSpikes.lastCut = false;   // glyph không có mũi nào bị cắt (thoát sớm) không được mang cờ cắt của glyph trước
  const d = Math.abs(amount) * 16, stemWidth = newStem * 16;
  const high = offsetPolygons(source, amount, 1000), low = offsetPolygons(source, amount, 2);
  const missing = clip(CL.ClipType.ctDifference, low, high);
  if (!missing.length) return high;
  const edges = source.flatMap(polygon => polygon.map((a, i) => [a, polygon[(i + 1) % polygon.length]]));
  const restored = [];
  let pierced = false;
  for (const polygon of source) {
    // Góc lõm xét theo phía vật liệu: contour ngoài thuận chiều (diện tích dương), lòng chữ ngược chiều, nên dùng cùng một dấu
    // cho cả hai (đỉnh lòng chữ A là góc lõm của vật liệu dù là góc lồi của lòng).
    const sign = 1;
    polygon.forEach((vertex, i) => {
      const prev = polygon[(i - 1 + polygon.length) % polygon.length], next = polygon[(i + 1) % polygon.length];
      const ax = prev.X - vertex.X, ay = prev.Y - vertex.Y, cx = next.X - vertex.X, cy = next.Y - vertex.Y;
      const la = Math.hypot(ax, ay), lc = Math.hypot(cx, cy);
      if (!la || !lc) return;
      // Góc lõm (phía vật liệu > 180°) và hẹp hơn 60°: mũi nhọn dài hơn 2 lần độ thu.
      const cross = (vertex.X - prev.X) * cy - (vertex.Y - prev.Y) * cx;
      if (cross * sign >= 0) return;
      const ex = ax / la + cx / lc, ey = ay / la + cy / lc, el = Math.hypot(ex, ey);
      if (!el) return;
      const half = Math.acos(Math.max(-1, Math.min(1, (ax * cx + ay * cy) / (la * lc)))) / 2;
      if (Math.sin(half) > .5) return;
      const bx = -ex / el, by = -ey / el, tip = d / Math.sin(half);
      // Tia từ đỉnh góc theo hướng mũi nhọn: khoảng tới mép nét phía trước (bỏ hai cạnh tạo góc).
      let exit = Infinity;
      for (const [p, q] of edges) {
        if (p === vertex || q === vertex) continue;
        const fx = q.X - p.X, fy = q.Y - p.Y, den = bx * fy - by * fx;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((p.X - vertex.X) * fy - (p.Y - vertex.Y) * fx) / den, u = ((p.X - vertex.X) * by - (p.Y - vertex.Y) * bx) / den;
        if (t > 1 && u >= 0 && u <= 1) exit = Math.min(exit, t);
      }
      // Thành nét phía trước mũi nhọn co theo đúng tỷ lệ nét thân mới/cũ (đo Bebas Neue Thin→Bold: phần đặc trên khe M
      // ≈ 1.6–1.8 nét thân, trên lòng A ≈ 1.2–1.4, dưới khe V ≈ 1.2 ở mọi độ đậm).
      const minWall = exit * stemRatio;
      const depth = Math.max(d, Math.min(exit - d - minWall, 6 * d));
      if (depth >= tip) return;
      // Mũi bị cắt để lại đoạn bằng, sau đó thu về điểm giữa (hai cạnh mỗi bên nghiêng thêm nửa đoạn). Đoạn bằng rộng quá
      // nửa nét thân đã thu thì cạnh xiên lệch thấy rõ (nét hình nêm): font không làm được độ đậm này.
      const flat = 2 * (tip - depth) * Math.tan(half);
      if (exit - d - minWall < tip && flat > .5 * stemWidth) pierced = true;
      // Dải dọc theo mũi nhọn, từ độ sâu cho phép tới quá đầu mũi; chỉ trả lại phần vật liệu đã bị mũi nhọn lấy đi.
      const width = (tip - depth) * Math.tan(half) + 32, far = Math.max(tip, exit) + d, nx = -by, ny = bx;
      const strip = [[depth, width], [depth, -width], [far, -width], [far, width]]
        .map(([along, side]) => ({ X: Math.round(vertex.X + bx * along + nx * side), Y: Math.round(vertex.Y + by * along + ny * side) }));
      if (!CL.Clipper.Orientation(strip)) strip.reverse();
      restored.push(...clip(CL.ClipType.ctIntersection, missing, [strip]));
    });
  }
  // Nới phần trả lại ¼ đơn vị để dính liền với nét (cạnh chung trùng khít dễ bị làm tròn hở).
  const joined = restored.length ? clip(CL.ClipType.ctUnion, high, offsetPolygons(restored, .25, 2)) : high;
  // Thu đoạn bằng chỗ cắt về điểm giữa để góc vẫn nhọn (không còn "đường ngang" ở khe M, đỉnh lòng A).
  const pointed = restored.length ? repoint(joined, source, amount) : joined;
  const result = shapeOf(pointed) === shapeOf(joined) ? pointed : joined;
  result.cut = pierced;
  truncateSpikes.lastCut = pierced;
  return result;
}
// Làm đậm: khe hẹp trang trí (khe giữa hai chân serif loe ở đỉnh H, đáy U, chân A…) hẹp hơn 2 lần độ nới thì khép lại
// thành lòng kín mới. Nhà thiết kế giữ khe mở ở bản đậm, nên mở lại mỗi lòng mới bằng một rãnh mảnh theo đường ngắn
// nhất ra ngoài (chính chỗ khe cũ). Lòng chữ có sẵn (A, O…) không đụng: lòng bị bít hoặc thắt tách đôi nghĩa là font
// gốc không làm được mức đậm đó (kiểu đó bị làm mờ, không tạo).
function reopenSlits(result, source, amount) {
  const big = p => Math.abs(CL.Clipper.Area(p)) > 36 * 256;
  const sourceHoles = CL.Clipper.SimplifyPolygons(source, CL.PolyFillType.pftNonZero).filter(p => !CL.Clipper.Orientation(p) && big(p));
  const simple = CL.Clipper.SimplifyPolygons(result, CL.PolyFillType.pftNonZero).filter(big);
  const outers = simple.filter(p => CL.Clipper.Orientation(p));
  const centroid = p => ({ X: Math.round(p.reduce((s, q) => s + q.X, 0) / p.length), Y: Math.round(p.reduce((s, q) => s + q.Y, 0) / p.length) });
  const fresh = simple.filter(p => !CL.Clipper.Orientation(p) && !sourceHoles.some(h => CL.Clipper.PointInPolygon(centroid(p), h) !== 0));
  if (!fresh.length) return null;
  const width = Math.max(4, Math.abs(amount) * .5) * 16, channels = [];
  const nearest = (from, targets) => {
    let best = null;
    for (const a of from) for (const target of targets) for (let i = 0; i < target.length; i++) {
      const p = target[i], q = target[(i + 1) % target.length], dx = q.X - p.X, dy = q.Y - p.Y, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((a.X - p.X) * dx + (a.Y - p.Y) * dy) / l2)), b = { X: p.X + t * dx, Y: p.Y + t * dy };
      const d = Math.hypot(b.X - a.X, b.Y - a.Y);
      if (!best || d < best.d) best = { a, b, d };
    }
    return best;
  };
  for (const [hole, targets] of fresh.map(hole => [hole, outers])) {
    const best = nearest(hole, targets);
    if (!best || !best.d) continue;
    const ux = (best.b.X - best.a.X) / best.d, uy = (best.b.Y - best.a.Y) / best.d, nx = -uy * width / 2, ny = ux * width / 2;
    const from = { X: best.a.X - ux * 16, Y: best.a.Y - uy * 16 }, to = { X: best.b.X + ux * 32, Y: best.b.Y + uy * 32 };
    channels.push([from, to].flatMap((pt, k) => k ? [{ X: pt.X + nx, Y: pt.Y + ny }, { X: pt.X - nx, Y: pt.Y - ny }] : [{ X: pt.X - nx, Y: pt.Y - ny }, { X: pt.X + nx, Y: pt.Y + ny }])
      .map(pt => ({ X: Math.round(pt.X), Y: Math.round(pt.Y) })));
  }
  return channels.length ? clip(CL.ClipType.ctDifference, result, channels) : null;
}
// Thu mảnh làm đứt phần nối mảnh hơn 2 lần độ thu (cổ râu ơ ư, móc nhỏ): nối lại bằng chính phần nét gốc ở chỗ cổ,
// giữ nguyên độ dày gốc tại đó (nét nối vốn đã mảnh), thay vì để mẩu rời bị bỏ (mất râu).
function reconnect(result, source, amount) {
  const big = p => Math.abs(CL.Clipper.Area(p)) > 36 * 256;
  const outers = list => CL.Clipper.SimplifyPolygons(list, CL.PolyFillType.pftNonZero).filter(p => CL.Clipper.Orientation(p) && big(p));
  const before = outers(source).length, now = outers(result);
  if (now.length <= before) return result;
  let out = result;
  for (const piece of now.slice().sort((a, b) => Math.abs(CL.Clipper.Area(a)) - Math.abs(CL.Clipper.Area(b))).slice(0, now.length - before)) {
    const rest = now.filter(p => p !== piece);
    // Vùng nối = nét gốc nằm gần cả mẩu rời lẫn phần còn lại; nới dần tầm với tới khi nối được (cổ râu có thể dài).
    for (const k of [2.5, 5, 8, 12]) {
      const reach = Math.abs(amount) * k;
      const neck = clip(CL.ClipType.ctIntersection, clip(CL.ClipType.ctIntersection, source, offsetPolygons([piece], reach, 2)), offsetPolygons(rest, reach, 2));
      if (!neck.length) continue;
      // Cổ nối tròn mềm: gọt mũi lởm chởm ở chỗ hai vùng giao nhau; gọt mà đứt thì giảm dần, cuối cùng mới dùng nguyên vùng nối.
      const round = by => { const o = new CL.ClipperOffset(2, 4), res = new CL.Paths(); o.AddPaths(neck, CL.JoinType.jtRound, CL.EndType.etClosedPolygon); o.Execute(res, -by); const back = new CL.ClipperOffset(2, 4), done = new CL.Paths(); if (res.length) { back.AddPaths(res, CL.JoinType.jtRound, CL.EndType.etClosedPolygon); back.Execute(done, by); } return done; };
      let linked = null;
      for (const trial of [round(Math.abs(amount) * 12), round(Math.abs(amount) * 8), round(Math.abs(amount) * 4), neck]) {
        const joined = trial.length ? clip(CL.ClipType.ctUnion, out, trial) : out;
        if (outers(joined).length < outers(out).length) { linked = joined; break; }
      }
      if (linked) { out = linked; break; }
    }
  }
  return out;
}
// Thu mảnh theo tỷ lệ độ dày tại chỗ (skill, Tạo family): thu cùng một độ làm thanh ngang mảnh (t, đ, H) tan còn sợi tóc và
// phẩy, móc cụt thành chấm, trong khi nét thân còn đủ dày. Phần nét mảnh hơn hẳn thân được tách ra (chỗ hình tròn cỡ nét
// không lọt vào được) và thu theo chính bề dày của nó, rồi nối lại vào thân. Góc nhỏ thường (dư ở góc 90°) không tính.
function keepThin(result, source, amount, stemRatio) {
  if (!(stemRatio < 1)) return result;
  const a = Math.abs(amount) * 16, r = a / (1 - .6 * stemRatio);
  const grow = (paths, by) => { const o = new CL.ClipperOffset(2, 4), out = new CL.Paths(); if (paths.length) { o.AddPaths(paths, CL.JoinType.jtRound, CL.EndType.etClosedPolygon); o.Execute(out, by); } return out; };
  const core = grow(grow(source, -r), r), thin = clip(CL.ClipType.ctDifference, source, core);
  const outer = thin.filter(p => CL.Clipper.Orientation(p)), pieces = [], ink = paths => Math.abs(paths.reduce((sum, p) => sum + CL.Clipper.Area(p), 0));
  // Cả chữ vốn mảnh (vòng của %, ngoặc): độ thu riêng của chữ đã lo, không tách từng khúc.
  if (ink(thin) > .4 * ink(source)) return result;
  for (const part of outer) {
    const area = Math.abs(CL.Clipper.Area(part));
    if (area < .8 * r * r) continue;
    let length = 0; part.forEach((p, i) => { const q = part[(i + 1) % part.length]; length += Math.hypot(p.X - q.X, p.Y - q.Y); });
    const thickness = 2 * area / length, own = (1 - stemRatio) * thickness / 2;
    if (own >= a) continue;
    // Trục của nét mảnh: hướng trải dài nhất. Mẩu không dài (góc, chỗ loe) để thu như thân.
    let best = null;
    for (let deg = 0; deg < 180; deg += 5) {
      const c = Math.cos(deg * Math.PI / 180), n = Math.sin(deg * Math.PI / 180), along = part.map(p => p.X * c + p.Y * n), across = part.map(p => p.Y * c - p.X * n);
      const l = Math.max(...along) - Math.min(...along), w = Math.max(...across) - Math.min(...across);
      if (!best || l / w > best.ratio) best = { ratio: l / w, fill: area / (l * w), c, n };
    }
    if (best.ratio < 1.5 || best.fill < .42) continue;
    // Thu theo bề dày của chính nó rồi kéo dài dọc trục tới khi chạm mép mới của thân, cắt trong nét gốc: không phình ngang.
    let slim; try { slim = offsetPolygons([part], -own / 16, 2); } catch { continue; }
    const step = a + own + 3 * 16, sx = Math.round(best.c * step), sy = Math.round(best.n * step), line = [{ X: -sx, Y: -sy }, { X: sx, Y: sy }];
    const swept = slim.flatMap(p => [p, ...CL.Clipper.MinkowskiSum(p, line, false)]).map(p => CL.Clipper.Orientation(p) ? p : p.slice().reverse());
    // Mẩu nào không bám chắc vào thân (chạm chỉ một sợi, hay mẩu vụn) thì bỏ: thà ngắn hơn chút còn hơn để vệt rời.
    const width = (thickness - 2 * own) ** 2;
    for (const piece of clip(CL.ClipType.ctIntersection, clip(CL.ClipType.ctUnion, swept, []), source).filter(p => CL.Clipper.Orientation(p)))
      if (ink([piece]) > 2 * width && ink(clip(CL.ClipType.ctIntersection, [piece], result)) > width) pieces.push(piece);
  }
  if (!pieces.length) return result;
  // Cổ nối mảnh dưới 8 đơn vị trông như vệt rời: thử co 4 đơn vị rồi nở lại, mẩu nào tách ra thành khối riêng thì không nhận.
  const solids = paths => grow(paths, -4 * 16).filter(p => CL.Clipper.Orientation(p) && Math.abs(CL.Clipper.Area(p)) > 16 * 256).length;
  let joined = result, count = solids(result);
  for (const piece of pieces) { const next = clip(CL.ClipType.ctUnion, [...joined, piece], []), now = solids(next), firm = clip(CL.ClipType.ctIntersection, grow(grow(next, -4 * 16), 4 * 16), [piece]);
    if (now <= count && ink(firm) > .6 * ink([piece])) { joined = next; count = now; } }
  const shape = shapeOf(joined);
  return shape === shapeOf(result) || shape === shapeOf(source) ? joined : result;
}
// Đ đ kiểu mảnh: gạch mỏng hơn thân nhiều, thu cùng một độ thì còn như sợi tóc (Sử Việt Kiêu Hùng Thin). Thân giữ như đã thu,
// riêng gạch lấy từ bản thu theo bề dày tại chỗ.
function keepBar(path, original, upper, stemRatio, amount, newStem) {
  const slim = thinLocally(original, stemRatio, -amount * 2, amount); if (!slim) return path;
  // Bản thu tại chỗ lùn đi vì đỉnh và chân cũng lùi vào: kéo lại đúng chiều cao của thân để gạch nằm đúng chỗ.
  const tallOf = paths => { const v = paths.flat().map(p => p.Y); return [Math.min(...v), Math.max(...v)]; }, [a0, a1] = tallOf(prepared(slim)), [b0, b1] = tallOf(prepared(path));
  const shape = prepared(slim).map(p => p.map(q => ({ X: q.X, Y: Math.round(b0 + (q.Y - a0) * (b1 - b0) / (a1 - a0)) }))), ys = shape.flat().map(p => p.Y), y0 = Math.min(...ys), tall = Math.max(...ys) - y0, [from, to] = upper ? [.3, .7] : [.7, .93], rows = [];
  for (let y = y0 + from * tall; y <= y0 + to * tall; y += 16) {
    const xs = []; for (const polygon of shape) polygon.forEach((p, i) => { const q = polygon[(i + 1) % polygon.length]; if (p.Y <= y !== q.Y <= y) xs.push(p.X + (y - p.Y) / (q.Y - p.Y) * (q.X - p.X)); });
    xs.sort((a, b) => a - b); for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > 1.6 * newStem * 16) { rows.push({ y, x0: xs[i], x1: xs[i + 1] }); break; }
  }
  // Lấy cụm hàng liền nhau trên cùng: đ có x-height cao thì vai bụng chữ cũng lọt vào khoảng dò.
  for (let i = rows.length - 1; i > 0; i--) if (rows[i].y - rows[i - 1].y > 32) { rows.splice(0, i); break; }
  if (rows.length < 3) return path;
  const box = [Math.min(...rows.map(r => r.x0)) - 16, rows[0].y - 14 * 16, Math.max(...rows.map(r => r.x1)) + 16, rows.at(-1).y + 14 * 16].map(Math.round);
  // Bỏ gạch cũ (đã đứt vụn) trong khung rồi đặt gạch mới; hai phần gối nhau 1 đơn vị.
  const frame = by => [[{ X: box[0] - by, Y: box[1] + by }, { X: box[2] + by, Y: box[1] + by }, { X: box[2] + by, Y: box[3] - by }, { X: box[0] - by, Y: box[3] - by }]];
  const joined = clip(CL.ClipType.ctUnion, [...clip(CL.ClipType.ctDifference, prepared(path), frame(16)), ...clip(CL.ClipType.ctIntersection, shape, frame(0))], []).filter(p => Math.abs(CL.Clipper.Area(p)) > (newStem * 16) ** 2);   // mẩu vụn của gạch cũ
  return shapeOf(joined) === shapeOf(prepared(original)) ? Object.assign(toPath(joined, 0), path.compromised ? { compromised: true } : {}) : path;
}
// Ơ Ư ơ ư kiểu mảnh: râu mảnh hơn thân nên thu chung một độ thì cổ râu đứt, vá lại thì lởm chởm. Tách râu (phần mà hình tròn
// cỡ nét thân không lọt vào, ở góc trên bên phải), thân thu như chữ thường, râu thu nhẹ như dấu rồi dời sát vào thân mới.
function thinHorned(path, amount, stemRatio, newStem, capHeight, markRatio = Math.sqrt(stemRatio)) {
  const source = prepared(path).filter(p => Math.abs(CL.Clipper.Area(p)) > 36 * 256), stem = glyphStem(path) * 16;
  if (!stem || !(amount < 0)) return null;
  const grow = (paths, by, join = CL.JoinType.jtRound) => { const o = new CL.ClipperOffset(4, 4), out = new CL.Paths(); if (paths.length) { o.AddPaths(paths, join, CL.EndType.etClosedPolygon); o.Execute(out, by); } return out; };
  const boxOf = p => ({ x0: Math.min(...p.map(q => q.X)), x1: Math.max(...p.map(q => q.X)), y0: Math.min(...p.map(q => q.Y)), y1: Math.max(...p.map(q => q.Y)) });
  const all = boxOf(source.flat()), r = .42 * stem;
  // Râu vẽ thành contour riêng chồng lên thân (chữ Xưởng ghép): lấy nguyên contour đó, thu theo bề dày như dấu rồi cắm lại sâu như
  // bản gốc (lỗi 22/12/2026: tách bằng phép co–nở cắt cụt gốc râu, chỗ nối mọc ngạnh như mũi tên).
  const pieces = []; for (const c of path.commands) { if (c.type === 'M') pieces.push([]); pieces.at(-1)?.push(c); }
  const areaOf = paths => Math.abs(paths.reduce((sum, p) => sum + CL.Clipper.Area(p), 0)), asPath = cmds => { const p = new opentype.Path(); p.commands = cmds; return p; };
  const own = pieces.length < 2 ? null : pieces.find(cmds => { const p = prepared(asPath(cmds)); if (p.length !== 1) return false; const b = boxOf(p[0]);
    return b.x1 > all.x1 - 16 && b.x0 > (all.x0 + all.x1) / 2 && b.y0 > all.y0 + .5 * (all.y1 - all.y0) && areaOf(p) < .25 * areaOf(source); });
  // Chỉ râu dạng nét (bề rộng gần đều); râu giọt nước đi đường co–nở bên dưới như râu liền khối, để cả nhóm ơ ư Ơ Ư giống nhau.
  const strip = own && (() => { const p = prepared(asPath(own)); let low = 0, high = stem; for (let k = 0; k < 12; k++) { const mid = (low + high) / 2; if (grow(p, -mid).length) low = mid; else high = mid; } return areaOf(grow(p, -.7 * low)) > .11 * areaOf(p); })();   // nét vát 0,14–0,17; giọt nước 0,08
  if (strip) {
    const restPath = asPath(pieces.filter(p => p !== own).flat()), body = reweigh(restPath, amount, stemRatio, newStem, capHeight), slim = thinLocally(asPath(own), markRatio, -amount);
    if (body?.commands.length && !body.compromised && slim) {
      const solid = prepared(body).map(p => p.map(q => ({ X: q.X - Math.round(amount * 16), Y: q.Y }))), light = prepared(slim), deep = markRatio * stemRatio * areaOf(clip(CL.ClipType.ctIntersection, prepared(asPath(own)), prepared(restPath)));
      for (let step = 0; step <= 60; step++) {
        const moved = light.map(p => p.map(q => ({ X: q.X - step * 16, Y: q.Y })));
        if (areaOf(clip(CL.ClipType.ctIntersection, moved, solid)) < deep) continue;
        const joined = clip(CL.ClipType.ctUnion, [...solid, ...moved], []);
        if (shapeOf(joined) === shapeOf(source)) return Object.assign(toPath(joined, amount), { horned: true });
      }
    }
  }
  const horn = clip(CL.ClipType.ctDifference, source, grow(grow(source, -r), r + 8)).filter(p => CL.Clipper.Orientation(p))
    .filter(p => { const b = boxOf(p); return b.x1 > all.x1 - .5 * (all.x1 - all.x0) && b.x0 > (all.x0 + all.x1) / 2 && b.y1 > all.y1 - 16 && b.y0 > all.y0 + .5 * (all.y1 - all.y0); })
    .sort((a, b) => CL.Clipper.Area(b) - CL.Clipper.Area(a))[0];
  if (!horn || CL.Clipper.Area(horn) < .07 * stem * stem) return null;
  const rest = clip(CL.ClipType.ctDifference, source, grow([horn], 8)).filter(p => Math.abs(CL.Clipper.Area(p)) > 36 * 256);
  const body = reweigh(toPath(rest, 0), amount, stemRatio, newStem, capHeight);
  if (!body?.commands.length) return null;
  // Cổ râu quá mảnh thì thu nhẹ cũng đứt: giữ nguyên nét râu.
  let light = grow([horn], amount * 16 * .3); if (light.length !== 1) light = [horn];
  const solid = prepared(body).map(p => p.map(q => ({ X: q.X - Math.round(amount * 16), Y: q.Y }))), area = paths => Math.abs(paths.reduce((sum, p) => sum + CL.Clipper.Area(p), 0));
  // Dời râu về phía tâm trên của thân từng 2 đơn vị tới khi cắm đủ sâu.
  const h = boxOf(light[0]), hx = (h.x0 + h.x1) / 2, hy = (h.y0 + h.y1) / 2, b = boxOf(solid.flat()), tx = b.x1 - stem * stemRatio * .5 - hx, ty = b.y1 - stem * .8 - hy, len = Math.hypot(tx, ty) || 1;
  for (let step = 0; step <= 40; step++) {
    const moved = light[0].map(q => ({ X: Math.round(q.X + tx / len * step * 32), Y: Math.round(q.Y + ty / len * step * 32) }));
    if (area(clip(CL.ClipType.ctIntersection, [moved], solid)) < .02 * stem * stem) continue;
    const joined = clip(CL.ClipType.ctUnion, [...solid, moved], []);
    // Khe nhỏ kẹt giữa râu và thân (lòng giả): lấp đi, không tính là lòng chữ.
    const solidShape = joined.filter(p => CL.Clipper.Orientation(p) || Math.abs(CL.Clipper.Area(p)) > .1 * stem * stem);
    if (shapeOf(solidShape) === shapeOf(source)) return Object.assign(toPath(solidShape, amount), { horned: true });
  }
  return null;
}
// Bề dày nét thân của một chữ: trung vị các đoạn mực cắt ngang giữa chữ (thang đơn vị font).
function glyphStem(path) {
  const polygons = prepared(path); if (!polygons.length) return 0;
  const ys = polygons.flat().map(p => p.Y), y0 = Math.min(...ys), y1 = Math.max(...ys), runs = [];
  for (let k = 8; k <= 32; k++) {
    const y = y0 + (y1 - y0) * k / 40 + .37, xs = [];
    for (const polygon of polygons) polygon.forEach((p, i) => { const q = polygon[(i + 1) % polygon.length]; if (p.Y <= y !== q.Y <= y) xs.push(p.X + (y - p.Y) / (q.Y - p.Y) * (q.X - p.X)); });
    xs.sort((a, b) => a - b); for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > 16) runs.push((xs[i + 1] - xs[i]) / 16);
  }
  runs.sort((a, b) => a - b); return runs[Math.floor(runs.length / 2)] || 0;
}
// Thu mảnh theo bề dày tại từng điểm: mỗi điểm viền lùi vào (1 − ratio)/2 bề dày nét ngay chỗ đó, nhiều nhất `most`. Nét thuôn
// (ngoặc, phẩy, ngã, vòng %) giữ nguyên đầu nhọn và chiều dài; thu cùng một độ thì đầu nhọn đứt rồi bị vá thành cục.
function thinLocally(path, ratio, most, shift = 0) {
  // Viền răng cưa do dò ảnh (dấu / của Sử Việt Kiêu Hùng) làm hướng lùi loạn: không ra bản sạch thì nắn viền dần rồi thử lại.
  const around = paths => paths.reduce((sum, p) => sum + p.reduce((t, a, i) => { const b = p[(i + 1) % p.length]; return t + Math.hypot(a.X - b.X, a.Y - b.Y); }, 0), 0);
  const drawn = prepared(path), rough = around(drawn.map(p => straighten(p, 5))) < .985 * around(drawn);
  for (const smooth of rough ? [5, 3, 1.5, 0] : [0, 1.5, 3, 5]) { const out = thinOnce(path, ratio, most, shift, smooth); if (out) return out; }
  return null;
}
// Bỏ điểm nằm lệch dưới `tolerance` khỏi đường thẳng nối hai điểm giữ lại (Douglas–Peucker, viền kín).
function straighten(polygon, tolerance) {
  if (!tolerance || polygon.length < 5) return polygon;
  // Chi tiết nhỏ (chấm, phẩy) nắn theo cỡ của nó, kẻo hình tròn thành đa giác.
  const xs = polygon.map(p => p.X), ys = polygon.map(p => p.Y); tolerance = Math.min(tolerance, .01 * Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 16);
  let far = 0; polygon.forEach((p, i) => { if (Math.hypot(p.X - polygon[0].X, p.Y - polygon[0].Y) > Math.hypot(polygon[far].X - polygon[0].X, polygon[far].Y - polygon[0].Y)) far = i; });
  const run = list => {
    const a = list[0], b = list.at(-1), l = Math.hypot(b.X - a.X, b.Y - a.Y) || 1; let worst = 0, at = 0;
    for (let i = 1; i < list.length - 1; i++) { const d = Math.abs((list[i].X - a.X) * (b.Y - a.Y) - (list[i].Y - a.Y) * (b.X - a.X)) / l; if (d > worst) { worst = d; at = i; } }
    return worst > tolerance * 16 ? [...run(list.slice(0, at + 1)).slice(0, -1), ...run(list.slice(at))] : [a, b];
  };
  const out = [...run(polygon.slice(0, far + 1)).slice(0, -1), ...run([...polygon.slice(far), polygon[0]]).slice(0, -1)];
  return out.length > 2 ? out : polygon;
}
function thinOnce(path, ratio, most, shift, smooth) {
  const all = clip(CL.ClipType.ctUnion, prepared(path), []);
  if (!all.length || !(ratio < 1)) return null;
  const full = Math.abs(all.reduce((sum, p) => sum + CL.Clipper.Area(p), 0));
  // Lỗ kim, hạt bụi do dò ảnh: không phải lòng chữ, để lại thì thu mảnh sẽ nở to ra.
  // Khe dò ảnh dài mà hẹp (gạch — của Sử Việt Kiêu Hùng) cũng vậy: nhỏ hơn 3% mực và hẹp dưới 1/4 bề dày nét.
  const breadth = p => { let l = 0; p.forEach((a, i) => { const b = p[(i + 1) % p.length]; l += Math.hypot(a.X - b.X, a.Y - b.Y); }); return 2 * Math.abs(CL.Clipper.Area(p)) / (l || 1); };
  const stroke = Math.max(...all.filter(p => CL.Clipper.Orientation(p)).map(breadth));
  const speck = p => { const area = Math.abs(CL.Clipper.Area(p)); return area <= Math.max(36 * 256, .01 * full) || (!CL.Clipper.Orientation(p) && area < .03 * full && breadth(p) < .25 * stroke); };
  const source = all.filter(p => !speck(p)).map(p => straighten(p, smooth));
  const split = source.map(p => { const xs = p.map(q => q.X), ys = p.map(q => q.Y), step = Math.max(2 * 16, Math.min(10 * 16, Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 30)); return p.flatMap((a, i) => { const b = p[(i + 1) % p.length], n = Math.max(1, Math.ceil(Math.hypot(b.X - a.X, b.Y - a.Y) / step)); return Array.from({ length: n }, (_, k) => ({ X: a.X + (b.X - a.X) * k / n, Y: a.Y + (b.Y - a.Y) * k / n })); }).filter((a, i, list) => { const b = list[(i + 1) % list.length]; return Math.hypot(a.X - b.X, a.Y - b.Y) > 8; }); });
  const edges = split.flatMap(p => p.map((a, i) => [a, p[(i + 1) % p.length]]));
  const out = split.map(p => {
    const xs = p.map(q => q.X), ys = p.map(q => q.Y), small = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < 250 * 16;   // phẩy, chấm: đầu tròn sang đuôi nhọn phải đổi dần
    const n = p.length, side = p.map((a, i) => { const b = p[(i + 1) % n], l = Math.hypot(b.X - a.X, b.Y - a.Y); return { nx: -(b.Y - a.Y) / l, ny: (b.X - a.X) / l, l, mx: (a.X + b.X) / 2, my: (a.Y + b.Y) / 2 }; });
    const raw = side.map(e => {
      let depth = Infinity, facing = -1;
      for (const [a, b] of edges) { const fx = b.X - a.X, fy = b.Y - a.Y, den = e.nx * fy - e.ny * fx; if (Math.abs(den) < 1e-9) continue; const t = ((a.X - e.mx) * fy - (a.Y - e.my) * fx) / den, u = ((a.X - e.mx) * e.ny - (a.Y - e.my) * e.nx) / den; if (t > 4 && u >= 0 && u <= 1 && t < depth) { depth = t; facing = (fx * -e.ny + fy * e.nx) / Math.hypot(fx, fy); } }
      // Gặp cạnh không đối diện (góc đầu nét) thì chưa phải bề dày nét: lấy theo chỗ gần nhất đo được.
      return facing > .45 ? depth : NaN;
    });
    // Trung vị một đoạn quanh điểm đo: chỗ hai nét cắt nhau (#, *) dày vọt lên không tính; chỗ thuôn nhỏ thật thì giữ.
    const same = (i, j) => side[i].nx * side[j].nx + side[i].ny * side[j].ny > .5;
    const depths = raw.map((v, i) => { const near = []; for (const way of [-1, 1]) for (let k = way < 0 ? 0 : 1; k <= 14; k++) { const j = (i + way * k + n * 14) % n; if (!same(i, j)) break; if (Number.isFinite(raw[j])) near.push(raw[j]); } if (!near.length) return NaN; const nearest = Number.isFinite(v) ? v : near[0]; near.sort((a, b) => a - b); return Math.min(nearest, 1.15 * near[near.length >> 1]); });
    // Đầu nét (cạnh đối diện ở tận đầu kia, xa hơn hẳn bề dày nét) không phải bề dày: lùi theo mép nét ngay cạnh nó, bên nào
    // mảnh hơn thì theo bên đó, để đầu loe và mũi nhọn không bị khoét.
    const usual = depths.filter(Number.isFinite).sort((a, b) => a - b), typical = usual[usual.length >> 1];
    if (!typical) return p.map(q => ({ X: Math.round(q.X), Y: Math.round(q.Y) }));
    const moves = depths.map(v => Number.isFinite(v) && v < 3 * typical ? Math.min(most * 16, v * (1 - ratio) / 2) : NaN);
    const beside = (i, way) => { for (let k = 1; k < n; k++) { const v = moves[(i + way * k + n * k) % n]; if (Number.isFinite(v)) return v; } return 0; };
    const filled = moves.map((v, i) => Number.isFinite(v) ? v : Math.min(beside(i, -1), beside(i, 1)));
    // Làm mượt dọc viền trong cùng một cạnh cong; không trộn qua góc.
    const bend = (i, j) => side[i].nx * side[j].nx + side[i].ny * side[j].ny > (small ? .3 : .8);
    let d = filled; for (let pass = 0; pass < (small ? 30 : 5); pass++) d = d.map((v, i) => { const a = (i - 1 + n) % n, b = (i + 1) % n, near = [v, v]; if (bend(i, a)) near.push(d[a]); if (bend(i, b)) near.push(d[b]); return near.reduce((x, y) => x + y) / near.length; });
    return p.map((q, i) => {
      const a = side[(i - 1 + n) % n], b = side[i], da = d[(i - 1 + n) % n], db = d[i], den = a.nx * b.ny - a.ny * b.nx, dot = a.nx * b.nx + a.ny * b.ny;
      let dx, dy;
      if (Math.abs(den) > .3) { dx = (da * b.ny - db * a.ny) / den; dy = (a.nx * db - b.nx * da) / den; }
      else { const sx = a.nx + b.nx, sy = a.ny + b.ny, l = Math.hypot(sx, sy); if (dot < 0 || !l) { dx = 0; dy = 0; } else { dx = sx / l * (da + db) / 2; dy = sy / l * (da + db) / 2; } }
      const far = Math.hypot(dx, dy), cap = 2.2 * Math.max(da, db); if (far > cap) { dx *= cap / far; dy *= cap / far; }
      return { X: Math.round(q.X + dx), Y: Math.round(q.Y + dy) };
    });
  });
  // Gai mảnh ở mũi nhọn: co 1,2 đơn vị rồi nở lại, phần không đủ dày biến mất.
  const swell = (paths, by) => { const o = new CL.ClipperOffset(3, 4), res = new CL.Paths(); if (paths.length) { o.AddPaths(paths, CL.JoinType.jtMiter, CL.EndType.etClosedPolygon); o.Execute(res, by); } return res; };
  const around = paths => paths.reduce((sum, p) => sum + p.reduce((t, a, i) => { const b = p[(i + 1) % p.length]; return t + Math.hypot(a.X - b.X, a.Y - b.Y); }, 0), 0);
  const clean = CL.Clipper.CleanPolygons(swell(swell(clip(CL.ClipType.ctIntersection, CL.Clipper.SimplifyPolygons(out, CL.PolyFillType.pftPositive), source), -1.2 * 16), 1.2 * 16), 6).filter(p => p.length > 2 && Math.abs(CL.Clipper.Area(p)) > 36 * 256);
  return shapeOf(clean) === shapeOf(source) && around(clean) < 1.02 * around(source) ? toPath(clean, shift) : null;
}
// Bản thu mảnh sạch: nằm trong nét gốc (đã dời theo độ thu) và chu vi không phình (viền không mọc gai).
function tidyThinning(out, path, amount) {
  const source = prepared(path), thin = prepared(out), length = paths => paths.reduce((sum, polygon) => sum + polygon.reduce((t, p, i) => { const q = polygon[(i + 1) % polygon.length]; return t + Math.hypot(p.X - q.X, p.Y - q.Y); }, 0), 0);
  const back = thin.map(polygon => polygon.map(p => ({ X: p.X - Math.round(amount * 16), Y: p.Y }))), room = offsetPolygons(source, 1, 2);
  const outside = clip(CL.ClipType.ctDifference, back, room).reduce((sum, p) => sum + CL.Clipper.Area(p), 0) / 256;
  return Math.abs(outside) < 20 && length(thin) < 1.08 * length(source);
}
// Độ thu riêng từng chữ: chữ có nét dày hơn (E, K, O của Sử Việt Kiêu Hùng dày hơn D 1,3 lần) thu nhiều hơn, để kiểu mảnh giữ
// đúng độ đều nét của bản gốc. Chữ có dấu theo chữ gốc của nó. Làm đậm giữ nguyên một độ.
// Miệng chữ (e, a, c, s) còn hở thật: nở thêm 6 đơn vị mà sinh lòng giả hoặc dính nét, trong khi bản gốc thì không, tức là khe đã khép
// (e Black: miệng chỉ còn một lỗ vuông).
function mouthOpen(before, after) {
  const swollen = path => shapeOf(offsetPolygons(prepared(path), 6, 2, CL.JoinType.jtRound)), plain = shapeOf(prepared(before));
  return swollen(before) !== plain || swollen(after) === shapeOf(prepared(after));
}
function amountsFor(source, amount, stemRatio, newStem, capHeight, squash = 1) {
  capHeight /= squash;
  const settled = new Map();
  const stems = new Map(), of = char => { if (!stems.has(char)) { const g = source.charToGlyph(char); stems.set(char, g?.index && g.path.commands.length ? glyphStem(g.path) : 0); } return stems.get(char); };
  const letters = [...'ABDEHIKLMNOPRTUabdeghiklmnopqrtu'].map(of).filter(Boolean).sort((a, b) => a - b), middle = letters[Math.floor(letters.length / 2)];
  return chars => {
    if (!amount || !middle) return amount;
    const char = chars.find(c => /[\p{L}\p{N}]/u.test(c)) || chars.find(c => c.trim()); if (!char) return amount;
    if (amount > 0) {
      // Làm đậm: chữ có lòng hẹp (Đ, g, w) mà bị bít thì chữ đó nhẹ tay hơn một chút; cổng duyệt vẫn giữ độ đều nét.
      const root = /[Đđ]/.test(char) ? char : char.normalize('NFD')[0], glyph = source.charToGlyph(root);
      if (!glyph?.index || !/[\p{L}\p{N}]/u.test(root)) return amount;
      if (!settled.has(root)) {
        const path = stretch(glyph.path, 1 / squash), whole = topology(path);
        settled.set(root, [1, .92, .84, .76].map(by => by * amount).find(value => { try { const made = reweigh(path, value, stemRatio, newStem, capHeight); return topology(made) === whole && mouthOpen(path, made); } catch { return false; } }) ?? amount);
      }
      return settled.get(root);
    }
    // Ơ Ư vẽ riêng, thân có thể dày hơn O U: đo trên chính chữ có râu.
    const parts = char.normalize('NFD'), horned = parts.includes('\u031b') ? (parts[0] + '\u031b').normalize('NFC') : null;
    const root = { 'Đ': 'D', 'đ': 'd' }[char] || (horned && of(horned) ? horned : parts[0]), own = of(root);
    if (!own) return amount;
    if (!settled.has(root)) {
      // Thu theo độ riêng mà phải cắt góc hẹp hay đổi lòng chữ (số 3, 5) thì chữ đó dùng độ chung.
      const wanted = amount * Math.max(/[\p{L}\p{N}]/u.test(root) ? .6 : .25, Math.min(1.4, own / middle)), path = stretch(source.charToGlyph(root).path, 1 / squash);
      const safe = value => { try { const out = (/[ơưƠƯ]/.test(root) && thinHorned(path, value, stemRatio, newStem, capHeight)) || reweigh(path, value, stemRatio, newStem, capHeight, /[ơưƠƯ]/.test(root)); return !out.compromised && !out.patched && topology(out) === topology(path) && (out.horned || tidyThinning(out, path, value)); } catch { return false; } };
      settled.set(root, [wanted, (2 * wanted + amount) / 3, (wanted + 2 * amount) / 3, amount, .94 * amount, .88 * amount].find(safe) ?? amount);
    }
    return settled.get(root);
  };
}
// Nét ngang đổi chậm hơn nét đứng, chiều cao chữ giữ nguyên (đo Segoe UI, Arial: Bold, Black cao đúng bằng Regular).
// squash = nét ngang / nét đứng của chính font: co trục y trước khi nới, trả lại sau, nên độ nới theo y chỉ bằng squash lần.
const Y = ['y', 'y1', 'y2'];
function mapY(path, map) {
  const output = new opentype.Path();
  output.commands = path.commands.map(command => { const next = { ...command }; for (const y of Y) if (Number.isFinite(next[y])) next[y] = map(next[y]); return next; });
  return output;
}
const stretch = (path, by) => by === 1 ? path : mapY(path, y => y * by);
// Cách giữ chiều cao của một chữ: mốc x (b d h i…, ơ ư) và đường chân (g p q) đứng yên cùng đỉnh, đáy chữ; dấu câu chỉ bám dòng.
function heightKind(chars) {
  const char = chars.find(c => /[\p{L}\p{N}]/u.test(c)); if (!char) return 'sign';
  const parts = char.normalize('NFD'), root = { 'đ': 'd', 'ı': 'i' }[char] || parts[0];
  if (parts.includes('\u031b')) return /[ou]/.test(root) ? 'x' : 'cap';
  return /[bdfhijklt]/.test(root) ? 'x' : /[gpq]/.test(root) ? 'x0' : 'box';
}
function keepHeight(path, original, shift, kind, zones) {
  if (!path.commands.length || !shift) return path;
  const b = original.getBoundingBox(), cap = zones.cap;
  if (kind === 'sign' && b.y2 - b.y1 < .6 * cap) {
    const by = Math.abs(b.y1) < .06 * cap ? shift : b.y2 > .85 * cap ? -shift : 0;
    return by ? mapY(path, y => y + by) : path;
  }
  // [mép trong bản đã nới, mép phải trở về]: mép dưới xuống một shift, mép trên lên một shift.
  const knots = [[b.y1 - shift, b.y1], [b.y2 + shift, b.y2]], far = 2.5 * Math.abs(shift) + 1;
  const add = (from, to) => { if (knots.every(([, other]) => Math.abs(other - to) > far)) knots.push([from, to]); };
  if (kind === 'x' || kind === 'x0') add(zones.x + shift, zones.x);
  if (kind === 'x0' || (kind === 'x' && b.y1 < -.1 * cap)) add(-shift, 0);
  if (kind === 'cap') add(cap + shift, cap);
  knots.sort((p, q) => p[1] - q[1]);
  return mapY(path, y => {
    if (y <= knots[0][0]) return y + knots[0][1] - knots[0][0];
    for (let i = 1; i < knots.length; i++) if (y <= knots[i][0]) { const [a, c] = [knots[i - 1], knots[i]]; return a[1] + (y - a[0]) * (c[1] - a[1]) / (c[0] - a[0]); }
    return y + knots.at(-1)[1] - knots.at(-1)[0];
  });
}
// Nét ngang / nét đứng, đo trên chữ o (bụng và đỉnh).
function strokeSquash(source) {
  const glyph = source.charToGlyph('o'); if (!glyph?.index || !glyph.path.commands.length) return 1;
  const polygons = prepared(glyph.path), b = glyph.getBoundingBox();
  const first = (u, v, at) => { const hits = []; for (const p of polygons) p.forEach((a, i) => { const q = p[(i + 1) % p.length]; if (a[u] <= at !== q[u] <= at) hits.push(a[v] + (at - a[u]) / (q[u] - a[u]) * (q[v] - a[v])); }); hits.sort((x, y) => x - y); return hits.length > 1 ? hits[1] - hits[0] : 0; };
  const side = first('Y', 'X', (b.y1 + b.y2) * 8 + .37), top = first('X', 'Y', (b.x1 + b.x2) * 8 + .37);
  return side && top ? Math.max(.35, Math.min(1, top / side)) : 1;
}
// Bề dày trung bình của một hình nét: 2 × diện tích / chu vi (đơn vị font).
function breadthOf(path) {
  let area = 0, round = 0;
  for (const p of prepared(path)) { area += CL.Clipper.Area(p); p.forEach((a, i) => { const b = p[(i + 1) % p.length]; round += Math.hypot(a.X - b.X, a.Y - b.Y); }); }
  return round ? 2 * Math.abs(area) / round / 16 : 0;
}
// Hàng ngang liền nét rộng nhất của chữ (thanh ngang t f).
function widestRow(path) {
  const polygons = prepared(path), ys = polygons.flat().map(p => p.Y), y0 = Math.min(...ys), y1 = Math.max(...ys); let best = 0;
  for (let k = 4; k < 38; k++) {
    const y = y0 + (y1 - y0) * k / 40 + .37, xs = [];
    for (const polygon of polygons) polygon.forEach((p, i) => { const q = polygon[(i + 1) % polygon.length]; if (p.Y <= y !== q.Y <= y) xs.push(p.X + (y - p.Y) / (q.Y - p.Y) * (q.X - p.X)); });
    if (xs.length === 2) best = Math.max(best, Math.abs(xs[1] - xs[0]));
  }
  return best;
}
// Lòng chữ: bề rộng khoảng trắng giữa hai nét đứng (trung vị theo chiều cao), 0 nếu chữ không có lòng.
function counterOf(path) {
  const polygons = prepared(path); if (!polygons.length) return 0;
  const ys = polygons.flat().map(p => p.Y), y0 = Math.min(...ys), y1 = Math.max(...ys), gaps = [];
  for (let k = 8; k <= 32; k++) {
    const y = y0 + (y1 - y0) * k / 40 + .37, xs = [];
    for (const polygon of polygons) polygon.forEach((p, i) => { const q = polygon[(i + 1) % polygon.length]; if (p.Y <= y !== q.Y <= y) xs.push(p.X + (y - p.Y) / (q.Y - p.Y) * (q.X - p.X)); });
    xs.sort((a, b) => a - b); for (let i = 1; i + 1 < xs.length; i += 2) gaps.push((xs[i + 1] - xs[i]) / 16);
  }
  gaps.sort((a, b) => a - b); return gaps[Math.floor(gaps.length / 2)] || 0;
}
// Làm đậm chữ hẹp: nhà thiết kế nới rộng chữ để lòng không bít. Bản nguồn giãn ngang `by` lần, nét sau đó mới nới tới mức cần.
function widened(source, by) {
  if (by === 1) return source;
  const cache = new Map(), wide = glyph => { if (!glyph) return glyph; if (!cache.has(glyph)) { const path = new opentype.Path(); const parts = []; for (const c of glyph.path?.commands || []) { if (c.type === 'M' || !parts.length) parts.push([]); parts.at(-1).push(c); }
    // Chấm tròn (i, chấm câu, nặng) chỉ dời theo chữ, không giãn thành bầu dục.
    path.commands = parts.flatMap(cmds => { const b = boxOfCommands(cmds), w = b.x1 - b.x0, h = b.y1 - b.y0, round = h > 0 && h < .25 * source.unitsPerEm && Math.abs(w / h - 1) < .15, cx = (b.x0 + b.x1) / 2;
      return cmds.map(c => { const n = { ...c }; for (const x of ['x', 'x1', 'x2']) if (Number.isFinite(n[x])) n[x] = round ? n[x] + cx * (by - 1) : n[x] * by; return n; }); });
    cache.set(glyph, { index: glyph.index, path, advanceWidth: Math.round((glyph.advanceWidth ?? source.unitsPerEm / 2) * by), getBoundingBox: () => path.getBoundingBox() }); } return cache.get(glyph); };
  return { unitsPerEm: source.unitsPerEm, ascender: source.ascender, descender: source.descender, tables: source.tables, getEnglishName: name => source.getEnglishName(name), charToGlyphIndex: char => source.charToGlyphIndex(char),
    charToGlyph: char => wide(source.charToGlyph(char)), glyphs: { length: source.glyphs.length, get: i => wide(source.glyphs.get(i)) } };
}
// Chọn mức nét cho một kiểu: mức nhắm tới, nếu chữ cái hay số nào hỏng thì nhẹ tay dần, không quá mức còn đúng tên kiểu.
function planStyle(source, target, base, sourceStem, capHeight, squash, from = 0) {
  const upm = source.unitsPerEm, bolder = target.weight > base.weight;
  const steps = sourceStem ? targetStems(sourceStem, base.weight, target.weight, capHeight) : [null];
  const tries = steps.flatMap(stem => (bolder && sourceStem ? [1, 1.07, 1.14, 1.22, 1.3] : [1]).map(wide => ({ stem, wide })));
  const chars = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789Đđ'];
  // Nới nét quá 2,7 lần (ExtraLight lên ExtraBold) thì góc tù, tay chữ dính, không còn dáng font: phải có bản gốc đậm vẽ riêng.
  if (bolder && sourceStem && steps.at(-1) > 2.7 * sourceStem) return { amount: 0, stemRatio: 1, newStem: sourceStem, amountOf: () => 0, reason: 'nét phải dày gấp ' + (steps.at(-1) / sourceStem).toFixed(1) + ' lần bản gốc, cần thêm một bản gốc đậm để nội suy', softer: -1 };
  let last;
  for (const [level, { stem, wide }] of tries.entries()) {
    if (level < from) continue;
    const font = widened(source, wide), own = sourceStem ? sourceStem * wide : null, amount = own ? (stem - own) / 2 : (target.offset - base.offset) * upm / 1000;
    const newStem = own ? stem : 0, stemRatio = own ? Math.max(.05, newStem / own) : 1;
    if (bolder && amount <= 0) continue;
    const letters = chars.map(char => [char, font.charToGlyph(char)]).filter(([, glyph]) => glyph?.index && glyph.path.commands.length).map(([char, glyph]) => [char, stretch(glyph.path, 1 / squash)]);
    const broken = [], cut = [], tight = [], amountOf = amountsFor(font, amount, stemRatio, newStem, capHeight, squash);
    for (const [char, shape] of letters) {
      try {
        const path = reweigh(shape, amountOf([char]), stemRatio, newStem, capHeight / squash);
        if (path.compromised) cut.push(char);
        else if (topology(shape) !== topology(path)) broken.push(char);
        // Lòng chữ còn dưới 0,19 nét thì khép thành khe, in ra là bít.
        else if (bolder && own && 'aeghnopqubdDOPQRU0689'.includes(char)) { const before = counterOf(shape) / wide, after = counterOf(path); if (before && after < Math.min(.19 * newStem, .9 * before)) tight.push(char); }
      } catch { broken.push(char); }
      if (broken.length + cut.length + tight.length >= 10) break;
    }
    const reason = broken.length ? 'lòng chữ bị bít hoặc nét dính/đứt ở ' + broken.join(' ') : cut.length ? 'phải cắt bớt góc hẹp của ' + cut.join(' ') + ' mới không thủng nét' : tight.length ? 'lòng chữ khép thành khe ở ' + tight.join(' ') : null;
    last = { amount, stemRatio, newStem, amountOf, reason, level, wide, font, softer: tries.findIndex((t, i) => i > level && t.stem !== stem) };
    if (!reason) break;
  }
  return last;
}
// Hai bản gốc cùng họ khớp điểm (cùng số điểm, cùng thứ tự ở mọi chữ): nội suy như nhà thiết kế làm. Không khớp thì trả về null.
function interpolated(source, other, share) {
  const codes = Object.keys(source.tables.cmap.glyphIndexMap).map(Number).filter(code => source.charToGlyphIndex(String.fromCodePoint(code))), out = new Map();
  for (const code of codes) {
    const char = String.fromCodePoint(code), index = source.charToGlyphIndex(char); if (out.has(index)) continue;
    const a = source.glyphs.get(index), b = other.charToGlyphIndex(char) ? other.charToGlyph(char) : null;
    const from = a.path.commands, to = b?.path.commands;
    if (!to || from.length !== to.length || from.some((c, i) => c.type !== to[i].type)) { if (checkSet.has(char) || /[\p{L}\p{N}]/u.test(char)) return null; continue; }
    const path = new opentype.Path();
    path.commands = from.map((c, i) => { const next = { ...c }; for (const key of ['x', 'y', 'x1', 'y1', 'x2', 'y2']) if (Number.isFinite(c[key])) next[key] = c[key] + (to[i][key] * source.unitsPerEm / other.unitsPerEm - c[key]) * share; return next; });
    // Cùng số điểm mà khác thứ tự thì hình giữa bị xoắn: số nét, số lòng phải như hai bản gốc.
    if (from.length && /[\p{L}\p{N}]/u.test(char) && (topology(path) !== topology(a.path) || topology(path) !== topology(b.path))) return null;
    // Điểm bắt đầu khác nhau (■ vẽ từ góc đối diện) thì hình giữa teo lại: diện tích phải nằm giữa hai bản gốc.
    const inkOf = (p, by = 1) => Math.abs(prepared(p).reduce((sum, q) => sum + CL.Clipper.Area(q), 0)) * by * by, ends = [inkOf(a.path), inkOf(b.path, source.unitsPerEm / other.unitsPerEm)], mid = inkOf(path);
    if (from.length && (mid < .9 * Math.min(...ends) || mid > 1.1 * Math.max(...ends))) { if (/[\p{L}\p{N}]/u.test(char)) return null; continue; }
    out.set(index, { path, advance: a.advanceWidth + (b.advanceWidth * source.unitsPerEm / other.unitsPerEm - a.advanceWidth) * share });
  }
  return out;
}
const stemOf = font => { const glyph = [font.charToGlyph('l'), font.charToGlyph('I')].find(g => g?.index && g.path.commands.length); return glyph ? outline.stemWidth(outline.flatten(glyph.path.toPathData(3))) || null : null; };

function reweigh(path, amount, stemRatio = 1, newStem = 0, capHeight = 0, keepBits = false) {
  // Hạt bụi dò ảnh (< 6×6 đơn vị) bỏ trước khi đổi độ đậm, kẻo làm đậm phóng nó thành chấm thật.
  const source = prepared(path).filter(p => Math.abs(CL.Clipper.Area(p)) > 36 * 256), before = shapeOf(source);
  if (amount < 0) {
    // compromised: phải cắt mũi góc hẹp (hoặc phải bo tròn) mới không thủng nét, tức kiểu chữ đã khác bản gốc.
    const mark = output => Object.assign(output, { compromised: true });
    // Thu mảnh mạnh làm đầu nét nhọn (đuôi cờ số 5) đứt thành mẩu rời: bỏ mẩu nhỏ hơn bình phương nét thân mới, đầu nét
    // chỉ ngắn lại một chút, không làm cả kiểu thất bại.
    const islands = polygons => newStem ? polygons.filter(polygon => !(CL.Clipper.Orientation(polygon) && polygons.length > 1
      && Math.abs(CL.Clipper.Area(polygon)) < (newStem * 16) ** 2)) : polygons;
    let sharp = truncateSpikes(source, amount, stemRatio, newStem, capHeight); const cut = truncateSpikes.lastCut;
    // Mọi điểm còn lại phải cách viền gốc đủ độ thu; phần ló ra ngoài (vệt ở đầu cựa M) là sai số của phép kéo mũi.
    if (stemRatio < 1) { const inside = clip(CL.ClipType.ctIntersection, sharp, offsetPolygons(source, amount * .96, 2, CL.JoinType.jtRound)); if (inside.length && shapeOf(inside) === shapeOf(sharp)) sharp = inside; }
    // Mẩu đầu mũi (cựa M, K) đứt ra khi thu: bỏ hẳn, mũi ngắn lại; chỉ nối lại mẩu đủ lớn (chấm râu, thanh ngang).
    const lone = keepThin(sharp, source, amount, stemRatio), crumbs = keepBits ? lone : lone.filter(p => !(CL.Clipper.Orientation(p) && Math.abs(CL.Clipper.Area(p)) < .15 * (newStem * 16) ** 2));
    const whole = crumbs.length ? crumbs : lone, spiked = reconnect(whole, source, amount);
    // Hai cạnh của mũi nhọn thu vào cắt chéo nhau, để lại vệt mảnh lơ lửng ngoài mũi: giữ phần nằm gần khối nét thật (dày ≥ 0,16 nét thân).
    const swell = (paths, by) => { const o = new CL.ClipperOffset(2, 4), out = new CL.Paths(); if (paths.length) { o.AddPaths(paths, CL.JoinType.jtRound, CL.EndType.etClosedPolygon); o.Execute(out, by); } return out; };
    const near = newStem && !keepBits ? clip(CL.ClipType.ctIntersection, spiked, swell(swell(spiked, -.08 * newStem * 16), .16 * newStem * 16)) : spiked;
    const trimmed = islands(near.length && [shapeOf(spiked), before].includes(shapeOf(islands(near))) ? near : spiked);
    trimmed.cut = cut;
    if (shapeOf(trimmed) === before) return Object.assign(trimmed.cut ? mark(toPath(trimmed, amount)) : toPath(trimmed, amount), { patched: spiked !== whole });
    const low = offsetPolygons(source, amount, 2);
    if (shapeOf(low) === before) {
      const pointed = repoint(low, source, amount);
      return mark(toPath(shapeOf(pointed) === before ? pointed : low, amount));
    }
    const round = offsetPolygons(source, amount, 2, CL.JoinType.jtRound);
    return mark(toPath(shapeOf(round) === before ? round : offsetPolygons(source, amount, 6), amount));
  } else {
    const high = offsetPolygons(source, amount, 6);
    if (shapeOf(high) === before) return toPath(high, amount);
    const opened = reopenSlits(high, source, amount);
    if (opened && shapeOf(opened) === before) return toPath(opened, amount);
    const low = offsetPolygons(source, amount, 2);
    if (shapeOf(low) === before) {
      // Phần khác nhau giữa hai bản là các mũi nhọn; chỉ cắt những mũi làm dính nét.
      const pieces = clip(CL.ClipType.ctDifference, high, low).filter(piece => Math.abs(CL.Clipper.Area(piece)) > 64);
      const apply = list => clip(CL.ClipType.ctDifference, high, list);
      let needed = pieces;
      for (const piece of pieces) {
        const rest = needed.filter(other => other !== piece);
        if (shapeOf(apply(rest)) === before) needed = rest;
      }
      const result = apply(needed);
      return toPath(shapeOf(result) === before ? result : low, amount);
    }
  }
  const round = offsetPolygons(source, amount, 2, CL.JoinType.jtRound);
  return toPath(shapeOf(round) === before ? round : offsetPolygons(source, amount, 6), amount);
}

// Bề dày dấu theo độ đậm (skill, mark-standards "Bề dày theo độ đậm"): dấu ≈ min(20 + 0.27 × thân, 0.75 × thân)
// (thang 1000), giữ tỷ lệ riêng của nhà thiết kế: dấu mới = dấu gốc × f(thân mới) / f(thân gốc). Tính riêng từng chữ
// (bề dày 2A/P của chính dấu đó): đổi cùng một độ cho mọi dấu làm dấu mảnh (móc hỏi) gầy hẳn so với dấu dày (trăng, mũ)
// ở kiểu Thin, nét dấu không đều. Thu mảnh còn giữ cỡ dấu (Segoe UI Light so với Regular: cao dấu chỉ giảm ~8%).
// Trả về hàm cho độ nới mỗi bên (đơn vị font) phần dấu của một glyph, và vùng để phóng dấu về cỡ cũ; null nếu không đo được thân.
function markShifter(source, amount, upm) {
  const flat = glyph => glyph?.index && glyph.path.commands.length ? outline.flatten(toD(glyph.path, upm)) : null;
  const l = flat(source.charToGlyph('l')) || flat(source.charToGlyph('I')), stem = l && outline.stemWidth(l);
  if (!stem) return null;
  const next = stem + 2 * amount * 1000 / upm;
  if (!(next > 0)) return null;
  const f = s => Math.min(20 + .27 * s, .75 * s);
  const ratio = f(next) / f(stem);
  return Object.assign((glyph, chars) => {
    // Chỉ đo và chỉnh riêng chữ Việt cần kiểm (các chữ có dấu khác dùng mức chung, tránh chậm với font nhiều glyph).
    // Nặng là chấm đặc, không thu mảnh như nét: giữ cỡ (Tạo dấu tiếng Việt đã giữ nặng ≥ 0.9 nét thân).
    if (!chars.some(char => checkSet.has(char))) return { shift: amount * .27 };
    if (amount < 0 && chars.every(char => char.normalize('NFD').includes('̣') && [...char.normalize('NFD')].length === 2)) return { shift: 0 };
    const base = chars.map(char => char.normalize('NFD')[0]).find(ch => ch && source.charToGlyph(ch)?.index);
    const own = flat(glyph), plain = base && flat(source.charToGlyph(base)), extra = own && plain ? outline.extraContours(own, plain) : [];
    const thickness = extra.length ? outline.strokeThickness(extra) : NaN;
    if (!(Number.isFinite(thickness) && thickness > 0)) return { shift: amount * .27 };
    if (amount > 0) return { shift: thickness * (ratio - 1) / 2 * upm / 1000 };
    // Thu mảnh: thu nét rồi phóng dấu về lại cỡ cũ (restoreMarks), rồi đo lại bề dày thật và chỉnh độ thu đến khi
    // đúng tỷ lệ × bề dày gốc (phóng lại làm nét dày lên nên không tính thẳng được). Giữ cỡ dấu như font chuyên nghiệp.
    const plainBox = outline.boxOf(plain), area = { top: plainBox.y1 * upm / 1000, bottom: plainBox.y0 * upm / 1000 };
    const measure = path => {
      const marks = outline.flatten(toD(path, upm)).filter(contour => { const b = outline.box(contour); return b.y0 > plainBox.y1 || b.y1 < plainBox.y0; });
      return marks.length ? outline.strokeThickness(marks) : NaN;
    };
    const target = ratio * thickness, build = shift => restoreMarks(reweigh(glyph.path, shift), shift, area);
    let a = thickness * (ratio - 1) / 2 * upm / 1000, ta = measure(build(a)), b = a * 1.6, tb = measure(build(b));
    for (let step = 0; step < 2 && Number.isFinite(ta) && Number.isFinite(tb) && Math.abs(tb - target) > .5 && tb !== ta; step++) {
      const c = Math.min(0, b + (target - tb) * (b - a) / (tb - ta));
      [a, ta, b, tb] = [b, tb, c, measure(build(c))];
    }
    return Number.isFinite(tb) ? { shift: b, restore: area } : { shift: thickness * (ratio - 1) / 2 * upm / 1000 };
  }, { ratio });
}
// Phóng từng dấu (contour nằm hẳn trên đỉnh hoặc dưới chân chữ gốc) quanh tâm của nó về lại chiều cao trước khi thu nét;
// dấu dẹt rộng (ngã, trăng) không rộng hơn bản gốc.
function restoreMarks(path, shift, { top, bottom }) {
  const contours = [];
  for (const command of path.commands) {
    if (command.type === 'M') contours.push([]);
    contours.at(-1)?.push({ ...command });
  }
  for (const contour of contours) {
    const points = contour.filter(command => Number.isFinite(command.x));
    const ys = points.map(point => point.y), xs = points.map(point => point.x);
    const y0 = Math.min(...ys), y1 = Math.max(...ys), x0 = Math.min(...xs), x1 = Math.max(...xs);
    if (!(y0 > top || y1 < bottom) || !(y1 > y0)) continue;
    const scale = Math.min((y1 - y0 - 2 * shift) / (y1 - y0), (x1 - x0 - 2 * shift) / (x1 - x0)), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    for (const command of contour) for (const [x, y] of [['x', 'y'], ['x1', 'y1'], ['x2', 'y2']]) {
      if (!Number.isFinite(command[x])) continue;
      command[x] = cx + (command[x] - cx) * scale;
      command[y] = cy + (command[y] - cy) * scale;
    }
  }
  const output = new opentype.Path();
  output.commands = contours.flat();
  return output;
}

// Bản gốc đã cân, chỉ để đo: kiểu đã cân phải so với gốc đã cân.
function balancedCopy(source) {
  const entries = fontEntries(source); balanceEntries(entries, { em: source.unitsPerEm });
  return { unitsPerEm: source.unitsPerEm, tables: source.tables, charToGlyphIndex: c => source.charToGlyphIndex(c), charToGlyph: c => { const path = new opentype.Path(); path.commands = entries[source.charToGlyphIndex(c)].path.commands; return { path }; } };
}
// Kerning gốc theo ký tự (glyph đổi số thứ tự khi đóng lại file).
function kerningByChar(source, original, indexChars) {
  let sourcePairs = []; try { sourcePairs = fontKernPairs(original); } catch { /* bảng lạ: dùng cặp opentype.js đọc được */ }
  return (sourcePairs.length ? sourcePairs : Object.entries(source.kerningPairs ?? {}).map(([key, value]) => [...key.split(',').map(Number), value])).flatMap(([a, b, value]) => {
    return indexChars.has(a) && indexChars.has(b) ? [[indexChars.get(a),indexChars.get(b),value]] : [];
  });
}
// Đóng danh sách glyph (đơn vị font) thành file TTF hoàn chỉnh; dùng chung cho kiểu vừa sinh và bản cân nét.
function packStyle(source, glyphs, { family, style, weight, italic, angle, ascent, descent, kerning }) {
  const upm = source.unitsPerEm;
  // Use the same TrueType writer as the editor's download flow.
  // This avoids a second CFF serialization path for imported outlines.
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg"><defs><font id="FamilyFont" horiz-adv-x="${upm / 2}">`,
    `<font-face font-family="${escapeXML(family)}" font-weight="${weight}" font-style="${italic ? 'Italic' : 'Regular'}" units-per-em="${upm}" ascent="${ascent}" descent="${descent}"/>`];
  for (const [index, glyph] of glyphs.entries()) {
    const d = escapeXML(glyph.path.toPathData(3));
    if (index === 0) parts.push(`<missing-glyph horiz-adv-x="${glyph.advanceWidth}" d="${d}"/>`);
    for (const point of glyph.unicodes) {
      if (!Number.isInteger(point) || point < 32 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) continue;
      parts.push(`<glyph glyph-name="uni${point.toString(16)}" unicode="&#${point};" horiz-adv-x="${glyph.advanceWidth}" d="${d}"/>`);
    }
  }
  parts.push('</font></defs></svg>');
  const output = svg2ttf(parts.join(''), { familyname: family, subfamilyname: style,
    fullname: family + ' ' + style, copyright: source.getEnglishName('copyright') || '', ts: 0 });
  let bytes = new Uint8Array(output.buffer);
  // Kiểu mới có bề rộng nét khác bản gốc: giãn thêm các cặp chồng nét (đo trên hình mới), giữ kerning gốc cho các cặp khác.
  const scale = 1000 / upm, shapes = glyphs.flatMap(glyph => glyph.unicodes.map(code => ({ char: String.fromCodePoint(code), d: glyph.path.commands.length ? toD(glyph.path, upm) : '', advance: glyph.advanceWidth * scale })));
  const styleKerning = mergeKerning(kerning, collisionKerning(shapes, kerning.map(([l, r, v]) => [l, r, v * scale])).map(([l, r, v]) => [l, r, Math.round(v / scale)]));
  if (styleKerning.length) bytes = addKerning(bytes, styleKerning);
  // Thông số dòng lấy theo font gốc cho mọi kiểu (đổi kiểu không nhảy dòng); vùng Win tự nới ôm hết dấu của từng kiểu.
  const legal = Object.fromEntries(['copyright', 'trademark', 'manufacturer', 'designer', 'license', 'licenseURL'].map(name => [name, source.getEnglishName(name)]));
  return finishFont(applyStyleMetadata(bytes, { weight, italic, angle }), { family, style, weight, italic, angle, ascent: source.ascender, descent: source.descender, fsType: source.tables.os2?.fsType, legal, kerning: styleKerning });
}
// Cân nét, canh hàng một kiểu đã có trong family (skill: release-gate.md, Độ đều nét). Chữ sửa tay (locked) giữ nguyên.
export async function balanceFontFile(blob, { family, style, weight, italic, locked = [] }) {
  const original = await blob.arrayBuffer(), source = opentype.parse(original);
  if (source.tables.fvar) throw new Error('Font biến thiên không cân nét được.');
  const entries = fontEntries(source); balanceEntries(entries, { em: source.unitsPerEm, lean: leanOf(source), locked, thin: weight < 400 });
  const indexChars = new Map(entries.flatMap((e, i) => e.chars.length ? [[i, e.chars[0]]] : []));
  let ascent = source.ascender, descent = source.descender;
  const glyphs = entries.map(e => { const path = new opentype.Path(); path.commands = e.path.commands;
    if (path.commands.length) { const b = path.getBoundingBox(); ascent = Math.max(ascent, Math.ceil(b.y2)); descent = Math.min(descent, Math.floor(b.y1)); }
    return { unicodes: e.chars.map(c => c.codePointAt(0)), advanceWidth: Math.max(0, Math.round(e.advance)), path }; });
  const bytes = packStyle(source, glyphs, { family, style, weight, italic, angle: -(source.tables.post?.italicAngle || 0), ascent, descent, kerning: kerningByChar(source, original, indexChars) });
  const checked = opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), problems = familyPreflight(checked).problems.filter(m => m !== 'Cần chọn kiểu đứng.' && !/độ đậm|weight/i.test(m));
  for (const [i, e] of entries.entries()) for (const c of e.chars) if (c.codePointAt(0) >= 32 && source.glyphs.get(i).path.commands.length && !checked.charToGlyph(c).path.commands.length) throw new Error('Cân nét làm rỗng chữ ' + c);
  if (problems.length) throw new Error(problems.join('. '));
  return new Blob([bytes], { type: 'font/ttf' });
}

// Kiểm trước kiểu nào font gốc làm được (cùng phép kiểm lượt 1 của createFontFamily, chỉ trên chữ cái và số không dấu):
// làm mờ, không cho chọn kiểu không đạt (skill: family không cần đủ kiểu; kiểu không đạt chuẩn thì không tạo).
// Trả về Map tên kiểu đứng → lý do không làm được (null nếu làm được). Kiểu nghiêng theo kiểu đứng cùng độ đậm.
export async function familyFeasibility(record, { baseWeight } = {}, onProgress = () => {}) {
  const source = opentype.parse(await record.blob.arrayBuffer());
  const base = familyWeights.find(item => item.weight === Number(baseWeight))
    || familyWeights.reduce((best, item) => Math.abs(item.weight - (source.tables.os2?.usWeightClass || 400)) < Math.abs(best.weight - (source.tables.os2?.usWeightClass || 400)) ? item : best);
  const upm = source.unitsPerEm;
  const stemGlyph = [source.charToGlyph('l'), source.charToGlyph('I')].find(glyph => glyph?.index && glyph.path.commands.length);
  const capGlyph = source.charToGlyph('H'), capHeight = capGlyph?.index ? capGlyph.getBoundingBox().y2 : (source.ascender || upm) * .7;
  const sourceStem = stemGlyph ? outline.stemWidth(outline.flatten(stemGlyph.path.toPathData(3))) || null : null;
  const verdict = new Map(), squash = strokeSquash(source);
  for (const target of familyWeights) {
    if (target.weight === base.weight) { verdict.set(target.name, null); continue; }
    onProgress(target.name);
    await new Promise(resolve => setTimeout(resolve, 0));
    verdict.set(target.name, planStyle(source, target, base, sourceStem, capHeight, squash).reason);
  }
  return verdict;
}

export async function createFontFamily(record, chosen, text, onResult, options = {}) {
  // Kiểu thuộc dự án Family từ ảnh (mỗi Style có ảnh riêng) thì dựng từ ảnh. Font người dùng dựng từ ảnh rồi lưu thành
  // một file (có nét dò ảnh, chữ AI vẽ) vẫn tạo family bằng nới/thu nét như font khác (người dùng yêu cầu 22/11/2026).
  if (record.projectId) throw new Error('Kiểu này thuộc dự án Family từ ảnh: mỗi Style cần ảnh riêng. Mở Tạo Family từ ảnh để tiếp tục.');
  const original = await record.blob.arrayBuffer();
  const source = opentype.parse(original);
  const preflight = familyPreflight(source, { baseWeight: options.baseWeight });
  if (!preflight.ready) throw new Error('Chưa thể tạo family. ' + preflight.problems.join('. '));
  if (source.tables.fvar) throw new Error('Chọn một kiểu chữ tĩnh để tạo family.');
  if (source.tables.post?.italicAngle || (source.tables.os2?.fsSelection & 1)) throw new Error('Chọn kiểu đứng làm font gốc để tránh nghiêng chữ hai lần.');
  const base = familyWeights.find(item => item.weight === Number(options.baseWeight))
    || familyWeights.reduce((best,item) => Math.abs(item.weight - (source.tables.os2?.usWeightClass || 400)) < Math.abs(best.weight - (source.tables.os2?.usWeightClass || 400)) ? item : best);
  const angle = Number(options.angle ?? 12);
  if (!Number.isFinite(angle) || angle < 1 || angle > 20) throw new Error('Góc nghiêng cần từ 1 đến 20 độ.');
  const family = record.family || source.getEnglishName('preferredFamily') || source.getEnglishName('fontFamily') || record.name.replace(/(?:[ -]+Regular)$/i, '').trim();
  const upm = source.unitsPerEm;
  const stemGlyph = [source.charToGlyph('l'), source.charToGlyph('I')].find(glyph => glyph?.index && glyph.path.commands.length);
  const capGlyph = source.charToGlyph('H'), capHeight = capGlyph?.index ? capGlyph.getBoundingBox().y2 : (source.ascender || upm) * .7;
  const sourceStem = stemGlyph ? outline.stemWidth(outline.flatten(stemGlyph.path.toPathData(3))) || null : null;
  // cmap is authoritative: multiple code points can share one outline.
  const codePointsByGlyph = new Map();
  for (const [code, index] of Object.entries(source.tables.cmap.glyphIndexMap)) {
    if (!codePointsByGlyph.has(index)) codePointsByGlyph.set(index, []);
    codePointsByGlyph.get(index).push(Number(code));
  }
  const indexChars = new Map();
  for (let i = 0; i < source.glyphs.length; i++) {
    const codes = codePointsByGlyph.get(i);
    if (codes?.length) indexChars.set(i, String.fromCodePoint(codes[0]));
  }
  const kerning = kerningByChar(source, original, indexChars);
  const targets = missingFamilyStyles(chosen, options.existingStyles || []).map(style => familyStyles.find(item => item.style === style));
  if (targets.some(item => !item)) throw new Error('Kiểu family không hợp lệ.');
  let sourceMeasure, derivedSigns;
  const squash = strokeSquash(source), xGlyph = source.charToGlyph('x'), zones = { cap: capHeight, x: xGlyph?.index ? xGlyph.getBoundingBox().y2 : capHeight * .7 }, plans = new Map();
  // Bản gốc khác cùng họ (đứng, không phải bản nháp Xưởng sinh): dùng để nội suy khi khớp điểm.
  const masters = [];
  for (const master of options.masters || []) try { const font = opentype.parse(await master.blob.arrayBuffer()), stem = stemOf(font); if (stem && !font.tables.post?.italicAngle && Number(master.weight) !== base.weight) masters.push({ font, stem: stem * upm / font.unitsPerEm, weight: Number(master.weight) }); } catch { /* file lạ: bỏ qua */ }
  // Mức nét nhắm tới mà cổng duyệt thấy hỏng (mất gạch đ, râu, vón cục) thì làm lại ở mức nhẹ tay hơn; mức nào cũng còn lỗi thì
  // giữ bản ít lỗi nhất và ghi lỗi, không bao giờ giao bản hỏng như bản đạt.
  const flaws = result => (result.quality?.evenness || []).reduce((sum, p) => sum + p.chars.split(' ').length, 0);
  for (const target of targets) {
    const { style, weight } = target; let best = null, failure = null;
    for (;;) {
      let made = null;
      try { made = await buildStyle(target); if (made && (!best || flaws(made) < flaws(best))) best = made; } catch (error) { failure = error; }
      const plan = plans.get(weight);
      if (made?.isSource || (made && !flaws(made)) || !(plan?.softer > 0) || plan.settled) break;
      plans.set(weight, planStyle(source, target, base, sourceStem, capHeight, squash, plan.softer));
    }
    if (best) { if (best.plan) { best.plan.settled = true; plans.set(weight, best.plan); delete best.plan; } await onResult(best); }
    else { if (!options.onError) throw failure; await options.onError(style, failure); }
  }
  async function buildStyle(target) {
    const { style, weight, italic } = target;
    {
    const isSource = !italic && weight === base.weight;
    if (isSource) {
      return { name: family + ' ' + style, family, style, weight, italic, isSource: true, text, filename: record.filename, blob: record.blob };
    }
    let between = null;
    for (const master of sourceStem && weight !== base.weight ? masters : []) {
      const own = { stem: sourceStem, weight: base.weight }, [low, high] = own.weight < master.weight ? [own, master] : [master, own];
      if (!(weight > low.weight && weight < high.weight && high.stem > low.stem)) continue;
      between = interpolated(source, master.font, (stemBetween(low, high, weight) - sourceStem) / (master.stem - sourceStem)); if (between) break;
    }
    if (!plans.has(weight)) plans.set(weight, between || weight === base.weight ? { amount: 0, stemRatio: 1, newStem: sourceStem || 0, amountOf: () => 0 } : planStyle(source, target, base, sourceStem, capHeight, squash));
    if (plans.get(weight).reason) throw new Error('Không đạt chuẩn ' + style + ': ' + plans.get(weight).reason + '. Font gốc không làm được kiểu này.');
    // Kiểu nghiêng dùng lại hình đứng cùng độ đậm vừa dựng, chỉ nghiêng thêm.
    const { upright, recomposed, keptOriginal, audit } = plans.get(weight).core ||= await (async () => {
    const { amount, stemRatio, newStem, amountOf, font: drawn = source } = plans.get(weight), keptOriginal = [], keptChars = new Set();
    const markShift = amount ? markShifter(drawn, amount, upm) : null;
    // Lượt 1: làm đậm/mảnh từng glyph ở dạng đứng và kiểm lòng chữ.
    const bodyWeigh = (body, own = amount, horned = false, kind = 'box') => {
      const shape = stretch(body, 1 / squash), tall = capHeight / squash, made = (horned && thinHorned(shape, own, stemRatio, newStem, tall, markShift?.ratio)) || reweigh(shape, own, stemRatio, newStem, tall, horned);
      return Object.assign(keepHeight(stretch(made, squash), body, own * squash, kind, zones), { compromised: made.compromised });
    };   // chữ có râu: không gọt mẩu nhỏ, kẻo mất râu
    const upright = [], welded = new Set(), compromisedChars = new Set();
    for (let i = 0; i < source.glyphs.length; i++) {
      const old = drawn.glyphs.get(i);
      const originalPath = old.path ?? new opentype.Path();
      const chars = (codePointsByGlyph.get(i) || []).map(code => String.fromCodePoint(code));
      const required = chars.some(char => checkSet.has(char));
      let path = between?.get(i)?.path ?? originalPath, advance = between?.get(i)?.advance ?? old.advanceWidth ?? upm / 2, local = false;
      const kind = heightKind(chars);
      if (amount && originalPath.commands?.length) {
        try {
          const own = amountOf(chars);
          // t f cũng vậy: tay thanh ngang ngắn, thu cùng một độ thì tay cụt.
          // Dấu câu, ký hiệu kiểu mảnh: thu theo bề dày tại chỗ, tối đa bằng độ thu nét thân.
          const sign = amount < 0 && chars.length && (!chars.some(char => /[\p{L}\p{N}]/u.test(char)) || chars.every(char => /[tf]/.test(char))) ? thinLocally(originalPath, stemRatio, -amount * 2, amount) : null;
          const whole = sign && !chars.some(char => /[tf]/.test(char)) ? null : bodyWeigh(originalPath, own, chars.some(char => /^[ơưƠƯ]$/.test(char)), kind);
          local = !!sign && (!whole || widestRow(sign) > widestRow(whole)); path = local ? sign : whole; let used = local ? amount : own;
          if (amount < 0 && path && chars.some(char => /[Đđ]/.test(char))) path = keepBar(path, originalPath, chars.includes('Đ') || chars.includes('Ð'), stemRatio, own, newStem);
          // Ký hiệu (/ % & …) thu theo độ riêng không được thì thử nhẹ dần, thay vì giữ nguyên nét đậm của bản gốc.
          if (!local && !chars.some(char => /[\p{L}\p{N}]/u.test(char))) for (const next of [amount, amount * .7, amount * .45]) { if (topology(originalPath) === topology(path)) break; path = bodyWeigh(originalPath, next, false, kind); used = next; }
          advance += used * 2;
          if (path.compromised && required && chars.some(char => /[\p{L}\p{N}]/u.test(char) && !isAccented(char))) chars.forEach(char => compromisedChars.add(char));
        }
        catch (error) { if (required && !chars.some(isAccented) && chars.some(char => /[\p{L}\p{N}]/u.test(char))) throw error; keptOriginal.push(i); if (required) chars.forEach(char => keptChars.add(char)); }   // ký hiệu phụ quá mảnh: giữ nét gốc
        if (path !== originalPath && !local && topology(originalPath) !== topology(path)) {
          // Chữ có dấu (Ấ, Õ...): nới nét làm dấu dính nhau/dính thân. Không bỏ cả kiểu: ghép lại ở lượt 2 từ
          // thân chữ và dấu đã làm đậm riêng, đặt dấu theo chuẩn đo như Tạo dấu tiếng Việt.
          // (glyph dùng chung cho cả chữ không dấu, như A và Á cùng một hình, vẫn phải giữ lòng chữ như chữ thường)
          if (chars.some(isAccented) && !chars.some(char => checkSet.has(char) && !isAccented(char))) welded.add(i);
          // Glyph ngoài bộ chữ cần kiểm (.notdef ở #0, ký hiệu ♠ ® ᵏ, chữ ngoại Ǻ Ⱥ): giữ nét gốc.
          // Dấu câu, ký hiệu (* % " ! ...): giữ nét gốc và báo, không bỏ cả kiểu vì một ký hiệu. Chữ cái, số vẫn phải giữ lòng chữ.
          else if (!required || !chars.some(char => /[\p{L}\p{N}]/u.test(char))) { path = originalPath; advance = old.advanceWidth ?? upm / 2; keptOriginal.push(i); if (required) chars.forEach(char => keptChars.add(char)); }
          else throw new Error('Biến đổi làm mất lòng chữ hoặc nối/tách nét tại ' + chars.join('/') + '. Giữ bản gốc; cần thiết kế lại mức đậm này.');
        }
      }
      // Chữ có dấu (trừ ơ ư Ơ Ư liền khối): giữ thêm bản đổi độ đậm nhẹ làm nguồn hình dấu, và ghép lại ở lượt 2
      // để khoảng hở dấu–thân không bị nới nét thu hẹp (đối chiếu quy tắc: Bold làm hở còn ~0.06 x-height).
      let light;
      if (amount && originalPath.commands?.length && chars.some(isAccented)) {
        try {
          // Kiểu mảnh: mọi dấu thu cùng một tỷ lệ theo bề dày tại chỗ, để ngã của õ ẽ ũ mảnh như nhau.
          const slim = amount < 0 && markShift && chars.some(char => checkSet.has(char)) ? thinLocally(originalPath, markShift.ratio, -amount) : null;
          if (slim) light = slim;
          else {
            const mark = markShift ? markShift(old, chars) : { shift: amount * .27 };
            light = reweigh(originalPath, mark.shift);
            // Làm đậm: móc hỏi, ngã cuộn khép vòng thì dấu nhẹ tay lại tới khi hở như bản gốc.
            if (amount > 0) for (const by of [.8, .6, .4, .2]) { if (topology(light) === topology(originalPath)) break; mark.shift *= by; light = reweigh(originalPath, mark.shift); }
            if (mark.restore) light = restoreMarks(light, mark.shift, mark.restore);
          }
        } catch { light = originalPath; }
        if (!chars.every(char => /^[ơưƠƯ]$/.test(char))) welded.add(i);
      }
      upright.push({ path, light, advance, kind, original: originalPath, amount: amountOf(chars), horned: chars.some(char => char.normalize('NFD').includes('\u031b')), tittled: chars.includes('ị') });
      if (i % 40 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    // Chuẩn kiểu mảnh: thu mảnh tới mức này mà góc hẹp của chữ cái/số phải cắt bớt mới không thủng nét thì font không
    // đạt kiểu này (nét không còn đều như bản gốc). Không tạo kiểu này; family không cần đủ mọi độ đậm.
    if (compromisedChars.size) throw new Error('Không đạt chuẩn ' + style + ': thu mảnh tới mức này thì góc hẹp của ' + [...compromisedChars].slice(0, 12).join(' ')
      + ' phải dời điểm nối quá xa hoặc cắt bớt mới không thủng nét, dáng chữ không còn như bản gốc. Font này không làm được kiểu ' + style + ', bỏ qua kiểu này');
    const plainHorn = new Map(); upright.forEach((entry, i) => { for (const code of codePointsByGlyph.get(i) || []) if ('ơưƠƯ'.includes(String.fromCodePoint(code))) plainHorn.set(String.fromCodePoint(code), entry); });
    if (amount < 0) upright.forEach((entry, i) => { const char = (codePointsByGlyph.get(i) || []).map(code => String.fromCodePoint(code)).find(c => c.normalize('NFD').length > 2 && c.normalize('NFD').includes('\u031b')); if (char) entry.hornRoot = plainHorn.get((char.normalize('NFD')[0] + '\u031b').normalize('NFC')); });
    // Lượt 2: ghép lại chữ có dấu bị dính từ thân và dấu đã làm đậm (thang 1000, trục y lên như trình sửa).
    const recomposed = welded.size ? recomposeWelded(upright, welded, codePointsByGlyph, upm, bodyWeigh, capHeight, Object.assign((mark, share = 1) => amount < 0 && markShift ? thinLocally(mark, 1 - (1 - markShift.ratio) * share, -amount) || reweigh(mark, -(1 - markShift.ratio) * share * breadthOf(mark) / 2) : reweigh(mark, amount * .27 * share), { ratio: markShift?.ratio })) : new Map();
    for (const i of welded) if (!recomposed.has(i)) throw new Error('Không ghép lại được ' + (codePointsByGlyph.get(i) || []).map(code => String.fromCodePoint(code)).join('/') + ' sau khi đổi độ đậm. Giữ bản gốc; cần thiết kế lại mức đậm này.');
    // Cả family cùng một chuẩn nét: cân kiểu vừa dựng trước khi nghiêng, để kiểu nghiêng nhận đúng hình đã cân.
    if (options.balance) {
      const finals = upright.map((entry, i) => recomposed.get(i) || entry), entries = finals.map((entry, i) => ({ chars: (codePointsByGlyph.get(i) || []).map(code => String.fromCodePoint(code)), path: entry.path, advance: entry.advance }));
      balanceEntries(entries, { em: upm, thin: weight < 400 });
      entries.forEach((entry, i) => { if (entry.path === finals[i].path) return; const path = new opentype.Path(); path.commands = entry.path.commands; Object.assign(finals[i], { path, advance: entry.advance }); });
    }
    // & và @ do Xưởng dựng: dựng lại từ nét của chính kiểu này (đúng tỷ lệ vành, nét chéo theo độ đậm) thay vì nới/thu nét bản gốc.
    if (amount) {
      const mapOf = list => { const map = new Map(); list.forEach((entry, i) => { for (const code of codePointsByGlyph.get(i) || []) if (entry.path?.commands?.length) map.set(String.fromCodePoint(code), { d: toD(entry.path, upm), advance: entry.advance * 1000 / upm }); }); return map; };
      derivedSigns ??= (map => ['&', '@'].filter(char => map.has(char) && isDerivedSymbol(char, map)))(mapOf(upright.map((entry, i) => ({ path: source.glyphs.get(i).path, advance: source.glyphs.get(i).advanceWidth }))));
      if (derivedSigns.length) {
        const signs = deriveComplexSymbols(mapOf(upright.map((entry, i) => recomposed.get(i) || entry)), derivedSigns).glyphs;
        for (const { char, d, advance } of signs) { const i = source.charToGlyphIndex(char), path = fromD(d, upm); Object.assign(recomposed.get(i) || upright[i], { path, advance: advance * upm / 1000 }); keptChars.delete(char); const at = keptOriginal.indexOf(i); if (at >= 0) keptOriginal.splice(at, 1); }
      }
    }
    // Tự đối chiếu quy tắc skill trên kiểu vừa sinh (dạng đứng, thang 1000): mọi chữ đều do Xưởng biến đổi nên chấm hết.
    const auditMap = new Map();
    for (let i = 0; i < upright.length; i++) {
      const { path } = recomposed.get(i) || upright[i];
      if (!path.commands.length) continue;
      for (const code of codePointsByGlyph.get(i) || []) auditMap.set(String.fromCodePoint(code), { d: toD(path, upm), source: recomposed.has(i) ? 'Ghép dấu' : 'Font gốc' });
    }
    // Chỉ chấm chữ Xưởng ghép lại; chữ chỉ được nghiêng/đổi độ đậm giữ nét nhà thiết kế thì không chấm.
    const audit = auditMessage(auditMarks(auditMap)).trim() + (keptChars.size ? ' Giữ nét gốc (đổi độ đậm làm dính/tách nét): ' + [...keptChars].join(' ') + '.' : '');
    return { upright, recomposed, keptOriginal, audit };
    })();
    const glyphs = [];
    let ascent = source.ascender, descent = source.descender;
    for (let i = 0; i < upright.length; i++) {
      let { path, advance } = recomposed.get(i) || upright[i];
      if (italic) path = slantPath(path, angle);
      // Avoid Glyph's constructor: opentype.js 1.x drops Unicode aliases there.
      glyphs.push({ unicodes: codePointsByGlyph.get(i) || [], advanceWidth: Math.max(0, Math.round(advance)), path });
      if (path.commands.length) {
        const bounds = path.getBoundingBox();
        ascent = Math.max(ascent, Math.ceil(bounds.y2));
        descent = Math.min(descent, Math.floor(bounds.y1));
      }
    }
    const bytes = packStyle(source, glyphs, { family, style, weight, italic, angle, ascent, descent, kerning });
    // Verify the exported bytes before handing them to storage or preview.
    const checked = opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const outputCheck = familyPreflight(checked);
    const outputProblems = outputCheck.problems.filter(message => message !== 'Cần chọn kiểu đứng.');
    if (outputProblems.length) throw new Error(outputProblems.join('. '));
    if (checked.tables.os2?.usWeightClass !== weight || !!(checked.tables.os2?.fsSelection & 1) !== italic) throw new Error('Metadata bản xuất không khớp kiểu đã chọn.');
    for (const [code, index] of Object.entries(source.tables.cmap.glyphIndexMap)) {
      const point = Number(code);
      if (index && point >= 32 && !checked.charToGlyphIndex(String.fromCodePoint(point))) {
        throw new Error('Bản xuất bị thiếu ký tự ' + String.fromCodePoint(point));
      }
      if (index && point >= 32 && checkSet.has(String.fromCodePoint(point)) && source.glyphs.get(index).path.commands.length && !checked.charToGlyph(String.fromCodePoint(point)).path.commands.length) throw new Error('Bản xuất làm rỗng glyph ' + String.fromCodePoint(point));
    }
    // Cổng duyệt nét so với kiểu gốc: đo trên file cuối. Kiểu nghiêng đo được như kiểu đứng (cùng độ nghiêng cho mọi nét).
    sourceMeasure ??= measureStyle(options.balance ? balancedCopy(source) : source);
    const evenness = compareStyle(sourceMeasure, checked, { from: base.weight, to: weight });
    return { plan: plans.get(weight), name: family + ' ' + style, family, filename: family + '-' + style.replace(/ /g, '') + '.ttf',
      blob: new Blob([bytes], { type: 'font/ttf' }), style, weight, italic, draft: true, quality: { coverage: outputCheck.coverage.counts, checkedAt: new Date().toISOString(), optical: 'not-tested', method: between ? 'interpolation' : 'outline-offset', oblique: italic, evenness: evenness.problems, keptOriginal: keptOriginal.length, recomposed: recomposed.size, audit }, isSource: false, text };
    }
  }
}
export const __familyTest = { reweigh: (...a) => reweigh(...a), topology: v => topology(v), contours: p => contours(p), splitMarks: (...a) => splitMarks(...a), recomposeOwn: (...a) => recomposeOwn(...a), reconnect: (...a) => reconnect(...a), truncateSpikes: (...a) => truncateSpikes(...a), prepared: p => prepared(p), offsetPolygons: (...a) => offsetPolygons(...a), clip: (...a) => clip(...a) };   // chỉ cho script chẩn đoán .qa
