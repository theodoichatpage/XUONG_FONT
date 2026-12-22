'use strict';
// Đóng gói phát hành: nhận TTF thô (svg2ttf) hoặc TTF Xưởng đã xuất, giữ nguyên hình chữ và độ rộng, viết lại các bảng
// mà phần mềm dựa vào để hiện tiếng Việt, gom kiểu và dàn dòng. Mọi đường xuất của Xưởng đi qua đây (skill:
// references/release-gate.md). Chạy được trong trình duyệt và node, không phụ thuộc thư viện.

const FINISH_MARK = 'Xuong Font release 1';   // nằm trong tên ID 5: nhận file đã đóng gói bởi bộ này
const COMBINING = [0x300, 0x301, 0x302, 0x303, 0x306, 0x309, 0x31B, 0x323];
const HORN = 0x31B, DOT_BELOW = 0x323;
const VOWELS = 'aăâeêioôơuưyAĂÂEÊIOÔƠUƯY';
const TONES = ['', '\u0300', '\u0301', '\u0309', '\u0303', '\u0323'];
const accentedVietnamese = [...new Set([...VOWELS].flatMap(v => TONES.map(t => (v + t).normalize('NFC'))))]
  .filter(char => char.normalize('NFD').length > 1);

// ---------- đọc ----------
function parseSfnt(input) {
  // Luôn chép byte: Buffer.slice() của node dùng chung bộ nhớ, sửa bảng sẽ làm hỏng file người gọi đang giữ.
  const bytes = Uint8Array.from(input instanceof Uint8Array ? input : new Uint8Array(input));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tables = new Map();
  const version = view.getUint32(0);
  if (version !== 0x00010000 && version !== 0x74727565) throw new Error('Bộ đóng gói chỉ nhận TrueType (.ttf có bảng glyf).');
  for (let i = 0; i < view.getUint16(4); i++) {
    const at = 12 + 16 * i, tag = String.fromCharCode(...bytes.subarray(at, at + 4));
    tables.set(tag, bytes.slice(view.getUint32(at + 8), view.getUint32(at + 8) + view.getUint32(at + 12)));
  }
  return tables;
}
const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function readCmap(bytes) {
  const v = viewOf(bytes), map = new Map(), subtables = [];
  for (let i = 0; i < v.getUint16(2); i++) subtables.push({ platform: v.getUint16(4 + 8 * i), offset: v.getUint32(8 + 8 * i) });
  for (const { platform, offset } of subtables) {
    const format = v.getUint16(offset);
    if (platform === 1) continue;   // bảng Macintosh dùng mã MacRoman, không phải Unicode
    if (format === 0) { for (let code = 0; code < 256; code++) if (v.getUint8(offset + 6 + code)) map.set(code, v.getUint8(offset + 6 + code)); }
    else if (format === 6) { const first = v.getUint16(offset + 6); for (let k = 0; k < v.getUint16(offset + 8); k++) if (v.getUint16(offset + 10 + 2 * k)) map.set(first + k, v.getUint16(offset + 10 + 2 * k)); }
    else if (format === 4) {
      const count = v.getUint16(offset + 6) / 2, end = offset + 14, start = end + 2 * count + 2, delta = start + 2 * count, range = delta + 2 * count;
      for (let s = 0; s < count; s++) {
        const first = v.getUint16(start + 2 * s), last = v.getUint16(end + 2 * s), ro = v.getUint16(range + 2 * s);
        for (let code = first; code <= last && code !== 0xFFFF; code++) {
          let glyph;
          if (!ro) glyph = (code + v.getUint16(delta + 2 * s)) & 0xFFFF;
          else { const at = range + 2 * s + ro + 2 * (code - first); glyph = at + 1 < v.byteLength ? v.getUint16(at) : 0; if (glyph) glyph = (glyph + v.getUint16(delta + 2 * s)) & 0xFFFF; }
          if (glyph) map.set(code, glyph);
        }
      }
    } else if (format === 12) {
      for (let g = 0; g < v.getUint32(offset + 12); g++) {
        const at = offset + 16 + 12 * g, first = v.getUint32(at), last = v.getUint32(at + 4), glyph = v.getUint32(at + 8);
        for (let code = first; code <= last; code++) if (glyph + code - first) map.set(code, glyph + code - first);
      }
    }
  }
  return map;
}

// Glyph đơn → danh sách contour [{x, y, on}]; glyph ghép (composite) trả null và được giữ nguyên byte.
function readGlyph(bytes) {
  if (!bytes.length) return [];
  const v = viewOf(bytes), count = v.getInt16(0);
  if (count < 0) return null;
  if (!count) return [];
  const ends = Array.from({ length: count }, (_, i) => v.getUint16(10 + 2 * i)), total = ends.at(-1) + 1;
  let at = 10 + 2 * count; at += 2 + v.getUint16(at);
  const flags = [];
  while (flags.length < total) { const f = v.getUint8(at++); flags.push(f); if (f & 8) for (let n = v.getUint8(at++); n > 0; n--) flags.push(f); }
  const axis = (short, same) => { let value = 0; return flags.slice(0, total).map(f => {
    if (f & short) { const d = v.getUint8(at++); value += f & same ? d : -d; }
    else if (!(f & same)) { value += v.getInt16(at); at += 2; }
    return value; }); };
  const xs = axis(2, 16), ys = axis(4, 32), contours = [];
  let from = 0;
  for (const end of ends) { contours.push(xs.slice(from, end + 1).map((x, i) => ({ x, y: ys[from + i], on: !!(flags[from + i] & 1) }))); from = end + 1; }
  return contours;
}

// ---------- ghi ----------
class Writer {
  constructor() { this.data = []; }
  u8(...v) { for (const x of v) this.data.push(x & 255); return this; }
  u16(...v) { for (const x of v) this.data.push((x >> 8) & 255, x & 255); return this; }
  u32(...v) { for (const x of v) this.data.push((x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255); return this; }
  tag(text) { return this.u8(...[...text.padEnd(4)].map(c => c.charCodeAt(0))); }
  put(bytes) { for (const b of bytes) this.data.push(b); return this; }
  get length() { return this.data.length; }
  done() { return Uint8Array.from(this.data); }
}

const boundsOf = contours => {
  const points = contours.flat();
  if (!points.length) return null;
  return { x0: Math.min(...points.map(p => p.x)), y0: Math.min(...points.map(p => p.y)), x1: Math.max(...points.map(p => p.x)), y1: Math.max(...points.map(p => p.y)) };
};

// Bỏ điểm trùng liền nhau (đoạn dài 0) và contour không còn diện tích. Không dời điểm nào khác.
function cleanContours(contours) {
  return contours.map(contour => {
    const kept = contour.filter((p, i) => { const q = contour[(i + 1) % contour.length]; return contour.length < 2 || !(p.on && q.on && p.x === q.x && p.y === q.y); });
    return kept;
  }).filter(contour => { const b = contour.length >= 3 && boundsOf([contour]); return b && b.x1 > b.x0 && b.y1 > b.y0; });
}

function writeGlyph(contours) {
  if (!contours.length) return new Uint8Array(0);
  const b = boundsOf(contours), w = new Writer(), points = contours.flat();
  w.u16(contours.length, b.x0, b.y0, b.x1, b.y1);
  let end = -1;
  for (const contour of contours) w.u16(end += contour.length);
  w.u16(0);
  const xs = [], ys = [], flags = [];
  let px = 0, py = 0;
  points.forEach((p, i) => {
    let f = p.on ? 1 : 0;
    const dx = p.x - px, dy = p.y - py;
    if (!dx) f |= 16; else if (Math.abs(dx) < 256) { f |= 2 | (dx > 0 ? 16 : 0); xs.push(Math.abs(dx)); } else xs.push((dx >> 8) & 255, dx & 255);
    if (!dy) f |= 32; else if (Math.abs(dy) < 256) { f |= 4 | (dy > 0 ? 32 : 0); ys.push(Math.abs(dy)); } else ys.push((dy >> 8) & 255, dy & 255);
    // OVERLAP_SIMPLE: chữ nhiều nét rời (râu, gạch Đ chồng lên thân) để macOS/iOS không khoét trắng chỗ chồng.
    if (!i && contours.length > 1) f |= 64;
    flags.push(f); px = p.x; py = p.y;
  });
  w.put(flags).put(xs).put(ys);
  if (w.length % 2) w.u8(0);
  return w.done();
}

function writeCmap(map) {
  const codes = [...map.keys()].sort((a, b) => a - b), group = list => {
    const groups = [];
    for (const code of list) { const last = groups.at(-1); if (last && code === last.end + 1 && map.get(code) === last.glyph + code - last.start) last.end = code; else groups.push({ start: code, end: code, glyph: map.get(code) }); }
    return groups;
  };
  // Định dạng 4 chỉ dài tối đa 65535 byte: quá thì phần dư nằm ở định dạng 12 (mọi phần mềm hiện nay đọc được).
  const all = group(codes.filter(code => code < 0xFFFF)), segments = all.slice(0, 8000); segments.push({ start: 0xFFFF, end: 0xFFFF, glyph: 0 });
  const n = segments.length, sel = Math.floor(Math.log2(n)), four = new Writer();
  four.u16(4, 16 + 8 * n, 0, 2 * n, 2 * 2 ** sel, sel, 2 * n - 2 * 2 ** sel);
  segments.forEach(s => four.u16(s.end)); four.u16(0);
  segments.forEach(s => four.u16(s.start));
  segments.forEach(s => four.u16(s.start === 0xFFFF ? 1 : (s.glyph - s.start) & 0xFFFF));
  segments.forEach(() => four.u16(0));
  const wide = codes.some(code => code > 0xFFFF) || all.length > segments.length - 1, out = new Writer(), header = 4 + 8 * (wide ? 3 : 2);
  out.u16(0, wide ? 3 : 2).u16(0, 3).u32(header).u16(3, 1).u32(header);
  if (wide) out.u16(3, 10).u32(header + four.length);
  out.put(four.data);
  if (wide) { const groups = group(codes); out.u16(12, 0).u32(16 + 12 * groups.length, 0, groups.length); groups.forEach(g => out.u32(g.start, g.end, g.glyph)); }
  return out.done();
}

function coverage(glyphs) {
  const w = new Writer().u16(1, glyphs.length); glyphs.forEach(g => w.u16(g)); return w.done();
}
// Bảng con đứng sau phần đầu, offset 16 bit tính từ đầu khối.
function withOffsets(head, children) {
  const w = new Writer().put(head); let offset = head.length + 2 * children.length;
  for (const child of children) { if (offset > 0xFFFF) throw new Error('Bảng dàn chữ quá lớn.'); w.u16(offset); offset += child.length; }
  children.forEach(child => w.put(child)); return w.done();
}
const num = (...values) => new Writer().u16(...values).done();
function layoutTable(features, extension) {
  // features: [{tag, lookups: Uint8Array[]}]; mỗi feature bật cho DFLT, latn và tiếng Việt (VIT).
  // lookups: [{type, subtable}]. Bảng lớn (kerning hàng chục nghìn cặp) dùng lookup mở rộng với offset 32 bit.
  const lookups = features.flatMap(f => f.lookups), big = lookups.reduce((sum, l) => sum + l.subtable.length + 10, 0) > 60000;
  let next = 0;
  const records = features.map(f => { const indexes = f.lookups.map(() => next++); return { tag: f.tag, body: num(0, indexes.length, ...indexes) }; });
  const langSys = num(0, 0xFFFF, records.length, ...records.map((_, i) => i));
  const dflt = new Writer().u16(4, 0).put(langSys).done();
  const latn = new Writer().u16(10, 1).tag('VIT ').u16(10).put(langSys).done();
  const scripts = new Writer().u16(2).tag('DFLT').u16(14).tag('latn').u16(14 + dflt.length).put(dflt).put(latn).done();
  const list = new Writer().u16(records.length); let at = 2 + 6 * records.length;
  for (const r of records) { list.tag(r.tag).u16(at); at += r.body.length; }
  records.forEach(r => list.put(r.body));
  let lookupList;
  if (!big) lookupList = withOffsets(num(lookups.length), lookups.map(l => new Writer().u16(l.type, 0, 1, 8).put(l.subtable).done()));
  else {
    const w = new Writer().u16(lookups.length), start = 2 + 2 * lookups.length; lookups.forEach((_, i) => w.u16(start + 16 * i));
    let data = start + 16 * lookups.length; lookups.forEach((l, i) => { w.u16(extension, 0, 1, 8).u16(1, l.type).u32(data - (start + 16 * i + 8)); data += l.subtable.length; });
    lookups.forEach(l => w.put(l.subtable)); lookupList = w.done();
  }
  return new Writer().u16(1, 0, 10, 10 + scripts.length, 10 + scripts.length + list.length).put(scripts).put(list.data).put(lookupList).done();
}
const lookup = (type, subtable) => ({ type, subtable });

const permutations = list => list.length < 2 ? [list] : list.flatMap((item, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map(rest => [item, ...rest]));
// Mọi cách gõ rời của một chữ Việt: o+râu+hỏi, ơ+hỏi, ê+nặng, ẹ+mũ… → chữ dựng sẵn.
function decompositions(char) {
  const [root, ...marks] = [...char.normalize('NFD')], out = new Map();
  for (let mask = 0; mask < 2 ** marks.length - 1; mask++) {
    const taken = marks.filter((_, i) => mask & (1 << i)), rest = marks.filter((_, i) => !(mask & (1 << i)));
    const base = (root + taken.join('')).normalize('NFC');
    if ([...base].length !== 1) continue;
    for (const order of permutations(rest)) {
      const text = base + order.join('');
      // "a + sắc + mũ" theo Unicode là chữ khác (á có mũ bên trên), chỉ nhận chuỗi thật sự tương đương.
      if (text.normalize('NFC') === char) out.set(text, [base, ...order]);
    }
  }
  return [...out.values()];
}
function composeLookup(map) {
  const sets = new Map();
  for (const char of accentedVietnamese) {
    const target = map.get(char.codePointAt(0));
    if (!target) continue;
    for (const sequence of decompositions(char)) {
      const ids = sequence.map(c => map.get(c.codePointAt(0)));
      if (ids.some(id => !id)) continue;
      if (!sets.has(ids[0])) sets.set(ids[0], new Map());
      sets.get(ids[0]).set(ids.slice(1).join(), { rest: ids.slice(1), target });
    }
  }
  const firsts = [...sets.keys()].sort((a, b) => a - b);
  if (!firsts.length) return null;
  const bodies = firsts.map(first => withOffsets(num(sets.get(first).size), [...sets.get(first).values()].sort((a, b) => b.rest.length - a.rest.length)
    .map(l => num(l.target, l.rest.length + 1, ...l.rest))));
  const headLength = 6 + 2 * firsts.length, cover = coverage(firsts), w = new Writer().u16(1, headLength, firsts.length);
  let at = headLength + cover.length;
  for (const body of bodies) { if (at > 0xFFFF) throw new Error('Bảng ghép dấu quá lớn.'); w.u16(at); at += body.length; }
  w.put(cover); bodies.forEach(b => w.put(b));
  return lookup(4, w.done());
}
// Kerning: mỗi lookup dưới 60 KB; các cặp của một chữ trái luôn nằm trọn trong một lookup.
function kernLookups(pairs) {
  const byLeft = new Map();
  for (const [left, right, value] of pairs) { if (!byLeft.has(left)) byLeft.set(left, new Map()); byLeft.get(left).set(right, value); }
  const chunks = [[]]; let size = 0;
  for (const left of [...byLeft.keys()].sort((a, b) => a - b)) {
    const cost = 6 + 4 * byLeft.get(left).size;
    if (size + cost > 30000 && chunks.at(-1).length) { chunks.push([]); size = 0; }
    chunks.at(-1).push(left); size += cost;
  }
  return chunks.filter(c => c.length).map(lefts => {
    const bodies = lefts.map(left => { const rows = [...byLeft.get(left)].sort((a, b) => a[0] - b[0]); return num(rows.length, ...rows.flat()); });
    const cover = coverage(lefts), headLength = 10 + 2 * lefts.length, w = new Writer().u16(1, headLength, 4, 0, lefts.length);
    let at = headLength + cover.length;
    for (const body of bodies) { w.u16(at); at += body.length; }
    w.put(cover); bodies.forEach(b => w.put(b));
    return lookup(2, w.done());
  });
}
// Dấu rời trên chữ không có mã dựng sẵn (b̉, m̃…): gắn vào giữa đỉnh hoặc giữa chân chữ gốc.
function markLookup(marks, bases) {
  if (!marks.length || !bases.length) return null;
  const anchor = (x, y) => num(1, Math.round(x), Math.round(y));
  const markCover = coverage(marks.map(m => m.glyph)), baseCover = coverage(bases.map(b => b.glyph));
  const markArray = new Writer().u16(marks.length); let at = 2 + 4 * marks.length;
  for (const m of marks) { markArray.u16(m.below ? 1 : 0, at); at += 6; }
  marks.forEach(m => markArray.put(anchor(m.x, m.y)));
  const baseArray = new Writer().u16(bases.length); at = 2 + 4 * bases.length;
  for (const b of bases) { baseArray.u16(at, at + 6); at += 12; void b; }
  bases.forEach(b => baseArray.put(anchor(b.x, b.top)).put(anchor(b.x, b.bottom)));
  const o1 = 12, o2 = o1 + markCover.length, o3 = o2 + baseCover.length, o4 = o3 + markArray.length;
  if (o4 > 0xFFFF || baseArray.length > 0xFFFF) return null;
  return lookup(4, new Writer().u16(1, o1, o2, 2, o3, o4).put(markCover).put(baseCover).put(markArray.data).put(baseArray.data).done());
}
function readKern(bytes) {
  const v = viewOf(bytes), pairs = [];
  if (v.getUint16(0) !== 0) return pairs;
  let at = 4;
  for (let i = 0; i < v.getUint16(2); i++) {
    const length = v.getUint16(at + 2), cover = v.getUint16(at + 4);
    // Lệch 0: định dạng 0, chỉnh ngang.
    if (cover >> 8 === 0 && cover & 1) for (let n = 0; n < v.getUint16(at + 6); n++) { const p = at + 14 + 6 * n; if (p + 6 <= v.byteLength) pairs.push([v.getUint16(p), v.getUint16(p + 2), v.getInt16(p + 4)]); }
    if (!length) break;
    at += length;
  }
  return pairs;
}

// Kerning trong GPOS (định dạng cặp và định dạng nhóm): phần lớn font hiện đại không còn bảng kern cũ.
function readGposKern(bytes, wanted) {
  const v = viewOf(bytes), u = p => v.getUint16(p), pairs = [], done = new Set(), size = f => { let n = 0; for (let b = f; b; b >>= 1) n += b & 1; return 2 * n; };
  const cover = at => { const ids = []; if (u(at) === 1) for (let i = 0; i < u(at + 2); i++) ids.push(u(at + 4 + 2 * i)); else for (let i = 0; i < u(at + 2); i++) for (let g = u(at + 4 + 6 * i); g <= u(at + 6 + 6 * i); g++) ids.push(g); return ids; };
  const classes = at => { const map = new Map(); if (u(at) === 1) for (let i = 0; i < u(at + 4); i++) map.set(u(at + 2) + i, u(at + 6 + 2 * i)); else for (let i = 0; i < u(at + 2); i++) for (let g = u(at + 4 + 6 * i); g <= u(at + 6 + 6 * i); g++) map.set(g, u(at + 8 + 6 * i)); return map; };
  const features = u(6), lookups = u(8), list = new Set();
  for (let i = 0; i < u(features); i++) { const p = features + 2 + 6 * i; if (v.getUint32(p) !== 0x6B65726E) continue; const f = features + u(p + 4); for (let k = 0; k < u(f + 2); k++) list.add(u(f + 4 + 2 * k)); }
  const all = [...wanted];
  for (const index of [...list].sort((a, b) => a - b)) {
    const look = lookups + u(lookups + 2 + 2 * index), settled = new Set();
    for (let s = 0; s < u(look + 4); s++) {
      let at = look + u(look + 6 + 2 * s), type = u(look);
      if (type === 9) { type = u(at + 2); at += v.getUint32(at + 4); }
      if (type !== 2) continue;
      const f1 = u(at + 4), f2 = u(at + 6), step = size(f1) + size(f2), x = size(f1 & 3), firsts = cover(at + u(at + 2));
      const put = (l, r, p) => { const key = l * 65536 + r; if (settled.has(key)) return; settled.add(key); const value = f1 & 4 ? v.getInt16(p + x) : 0; if (value && !done.has(key)) { done.add(key); pairs.push([l, r, value]); } };
      if (u(at) === 1) firsts.forEach((l, i) => { if (!wanted.has(l)) return; const set = at + u(at + 10 + 2 * i); for (let k = 0; k < u(set); k++) { const p = set + 2 + k * (2 + step); if (wanted.has(u(p))) put(l, u(p), p + 2); } });
      else if (u(at) === 2) { const c1 = classes(at + u(at + 8)), c2 = classes(at + u(at + 10)), n2 = u(at + 14); for (const l of firsts) if (wanted.has(l)) for (const r of all) put(l, r, at + 16 + ((c1.get(l) || 0) * n2 + (c2.get(r) || 0)) * step); }
    }
  }
  return pairs;
}
// Mọi cặp kerning của một file: ưu tiên GPOS (bảng ứng dụng thật sự dùng), không có thì bảng kern cũ.
function fontKernPairs(input, tables = parseSfnt(input)) {
  // Chỉ chữ Latin, tiếng Việt, dấu câu, tiền tệ: Calibri đủ mọi hệ chữ có hơn 150.000 cặp.
  const wanted = new Set([...readCmap(tables.get('cmap'))].filter(([c]) => c < 0x250 || c >= 0x1E00 && c < 0x20D0).map(([, id]) => id));
  if (tables.has('GPOS')) try { const pairs = readGposKern(tables.get('GPOS'), wanted); if (pairs.length) return pairs; } catch { /* GPOS hỏng: dùng bảng kern */ }
  return tables.has('kern') ? readKern(tables.get('kern')) : [];
}

// ---------- tên ----------
const asciiName = text => text.replace(/Đ/g, 'D').replace(/đ/g, 'd').normalize('NFD').replace(/[^A-Za-z0-9]/g, '');
function readNames(bytes) {
  const v = viewOf(bytes), names = {}, base = v.getUint16(4);
  for (let i = 0; i < v.getUint16(2); i++) {
    const at = 6 + 12 * i, id = v.getUint16(at + 6), length = v.getUint16(at + 8), offset = base + v.getUint16(at + 10);
    if (v.getUint16(at) !== 3 || v.getUint16(at + 4) !== 0x409) continue;
    let text = ''; for (let k = 0; k + 1 < length; k += 2) text += String.fromCharCode(v.getUint16(offset + k));
    names[id] = text;
  }
  return names;
}
// Mã do bộ đóng gói thêm, đọc từ tên ID 5: "Version 1.000; Xuong Font release 1; +a0+300+301".
const addedByPacker = (version = '') => version.includes(FINISH_MARK) ? (version.split(FINISH_MARK)[1].match(/[0-9a-f]+/g) || []).map(code => parseInt(code, 16)) : [];
function writeNames(names) {
  const rows = Object.entries(names).filter(([, text]) => text).map(([id, text]) => ({ id: +id, bytes: new Writer().u16(...Array.from({ length: text.length }, (_, i) => text.charCodeAt(i))).data })).sort((a, b) => a.id - b.id);
  const w = new Writer().u16(0, rows.length, 6 + 12 * rows.length); let at = 0;
  for (const r of rows) { w.u16(3, 1, 0x409, r.id, r.bytes.length, at); at += r.bytes.length; }
  rows.forEach(r => w.put(r.bytes)); return w.done();
}
// Word, Office cũ chỉ hiểu bốn kiểu Regular/Italic/Bold/Bold Italic trong một family (ID 1, 2); family đầy đủ ở ID 16, 17.
function styleNames(family, style, { version = '1.000' } = {}) {
  const italic = /italic|oblique/i.test(style), upright = style.replace(/\s*(italic|oblique)\s*/i, '').trim() || 'Regular';
  const ribbi = upright === 'Regular' || upright === 'Bold', tail = '-' + (asciiName(style) || 'Regular').slice(0, 30), postscript = (asciiName(family) || 'XuongFont').slice(0, 63 - tail.length) + tail;   // cắt tên family, không cắt tên kiểu
  // Word trên Windows đổi sang font dự phòng ở vài chữ có dấu khi tên ID 1 dài quá 31 ký tự: viết tắt độ đậm như các hãng font.
  const short = { ExtraLight: 'XLight', SemiBold: 'SemBd', ExtraBold: 'XBold', Medium: 'Med', Black: 'Blk' }, linked = [upright, short[upright]].filter(Boolean).map(name => family + ' ' + name);
  const names = { 1: ribbi ? family : linked.find(name => name.length <= 31) || linked.at(-1),
    2: (upright === 'Bold' ? 'Bold' : italic ? '' : 'Regular') + (italic ? (upright === 'Bold' ? ' Italic' : 'Italic') : ''),
    3: version + ';XFVN;' + postscript, 4: style === 'Regular' ? family : family + ' ' + style, 5: 'Version ' + version + '; ' + FINISH_MARK, 6: postscript };
  if (!ribbi) { names[16] = family; names[17] = style; if (!names[4].startsWith(names[1])) names[4] = names[1] + (italic ? ' Italic' : ''); }   // tên đầy đủ luôn mở đầu bằng ID 1
  return names;
}

// ---------- đóng gói ----------
/**
 * @param {Uint8Array|ArrayBuffer} input TTF
 * @param {{family?:string,style?:string,weight?:number,italic?:boolean,angle?:number,ascent?:number,descent?:number,version?:string,fsType?:number,legal?:Object}} options
 *   ascent/descent: thông số dòng dùng chung cho cả family (đơn vị font).
 */
function finishFont(input, options = {}) {
  const tables = parseSfnt(input);
  if (tables.has('fvar') || tables.has('gvar')) throw new Error('Font biến thiên chưa đóng gói được: hãy xuất từng kiểu tĩnh trước.');
  for (const tag of ['head', 'hhea', 'maxp', 'OS/2', 'hmtx', 'cmap', 'loca', 'glyf', 'name', 'post']) if (!tables.has(tag)) throw new Error('Font thiếu bảng ' + tag + '.');
  const head = tables.get('head').slice(), hv = viewOf(head), hhea = tables.get('hhea').slice(), hh = viewOf(hhea);
  const oldOs2 = tables.get('OS/2'), oldPost = viewOf(tables.get('post')), upm = hv.getUint16(18);
  const count = viewOf(tables.get('maxp')).getUint16(4), long = hv.getInt16(50), loca = viewOf(tables.get('loca')), glyf = tables.get('glyf');
  const offset = i => long ? loca.getUint32(4 * i) : 2 * loca.getUint16(2 * i);
  const hmtx = viewOf(tables.get('hmtx')), metricCount = hh.getUint16(34);
  const glyphs = [], hinted = tables.has('fpgm');
  for (let i = 0; i < count; i++) {
    const raw = glyf.slice(offset(i), offset(i + 1)), contours = readGlyph(raw), advance = hmtx.getUint16(4 * Math.min(i, metricCount - 1));
    glyphs.push({ advance, contours, raw });
  }
  // Glyph ghép neo theo số thứ tự điểm và lệnh hinting cũng gọi theo số điểm: có chúng thì giữ nguyên byte glyph, không dọn điểm trùng.
  const keepPoints = hinted || glyphs.some(g => !g.contours);
  for (const g of glyphs) if (keepPoints) g.keep = g.raw.length > 0; else g.contours = cleanContours(g.contours);
  const map = readCmap(tables.get('cmap')), at = char => glyphs[map.get(char.codePointAt(0))], idOf = char => map.get(char.codePointAt(0));
  const add = (code, glyph) => { glyphs.push(glyph); map.set(code, glyphs.length - 1); };

  // Ô "thiếu chữ" phải nhìn thấy được, không để trống.
  if (glyphs[0].contours && !glyphs[0].contours.length) {
    const w = Math.round(.5 * upm), h = Math.round(.7 * upm), t = Math.round(.05 * upm), s = Math.round(.06 * upm);
    const p = (x, y) => ({ x, y, on: true });
    glyphs[0] = { advance: w, raw: null, contours: [[p(s, 0), p(s, h), p(w - s, h), p(w - s, 0)], [p(s + t, t), p(w - s - t, t), p(w - s - t, h - t), p(s + t, h - t)]] };
  }
  // Ghi lại mã nào do bộ đóng gói thêm (trong tên ID 5) để khi mở lại chỉ bỏ đúng các mã đó, không bỏ dấu của nhà thiết kế.
  const addedCodes = new Set(addedByPacker(readNames(tables.get('name'))[5]).filter(code => map.has(code)));
  // Khoảng trắng không ngắt dòng: Word và trình duyệt chèn thường xuyên; thiếu thì rơi sang font khác.
  if (idOf(' ') && !map.has(0xA0)) { map.set(0xA0, idOf(' ')); addedCodes.add(0xA0); }

  // Dấu ba chấm: Word, macOS tự đổi "..." thành một ký tự U+2026; ghép từ đúng dấu chấm của font.
  if (at('.')?.contours?.length && !map.has(0x2026)) { const dot = at('.'); add(0x2026, { advance: 3 * dot.advance, raw: null, contours: [0, 1, 2].flatMap(n => dot.contours.map(c => c.map(p => ({ ...p, x: p.x + n * dot.advance })))) }); addedCodes.add(0x2026); }
  // Dấu rời để gõ/dán chữ phân rã (NFD: file từ macOS, một số bộ gõ).
  for (const code of COMBINING) {
    if (map.has(code)) continue;
    const mark = String.fromCharCode(code), below = code === DOT_BELOW;
    for (const root of 'oaeuiyOAEUIY') {
      const base = at(root), donor = at((root + mark).normalize('NFC'));
      if ((root + mark).normalize('NFC').length !== 1 || !base?.contours?.length || !donor?.contours?.length) continue;
      const b = boundsOf(base.contours), key = c => c.map(p => p.x + ',' + p.y).sort().join();
      const own = new Set(base.contours.map(key));
      const picked = donor.contours.filter(c => { const m = boundsOf([c]);
        if (code === HORN) return !own.has(key(c)) && m.x0 > (b.x0 + b.x1) / 2 && m.x1 - m.x0 < .7 * (b.x1 - b.x0);
        return below ? m.y1 <= b.y0 + .02 * upm : m.y0 >= b.y1 - (root === 'i' ? .35 * (b.y1 - b.y0) : .02 * upm); });
      if (!picked.length || picked.length === donor.contours.length) continue;
      // Độ rộng 0, nằm lùi về bên trái: đứng ngay trên chữ vừa gõ.
      add(code, { advance: 0, raw: null, contours: picked.map(c => c.map(p => ({ ...p, x: p.x - donor.advance }))) });
      addedCodes.add(code); break;
    }
    // Râu liền khối với thân (không tách được nét riêng): dấu râu rời dùng dấu phẩy của chính font, chỉ hiện khi đứng lẻ.
    if (code === HORN && !map.has(code) && at(',')?.contours?.length && at('o')?.contours?.length) {
      const o = boundsOf(at('o').contours), comma = boundsOf(at(',').contours);
      add(code, { advance: 0, raw: null, contours: at(',').contours.map(c => c.map(p => ({ ...p, x: Math.round(p.x - comma.x0 - .05 * upm), y: Math.round(p.y - comma.y1 + o.y1 + .1 * upm) }))) });
      addedCodes.add(code);
    }
  }
  for (const code of COMBINING) if (map.has(code)) glyphs[map.get(code)].advance = 0;
  if (glyphs.length > 0xFFFE) throw new Error('Quá nhiều glyph.');

  // glyf, loca, hmtx
  const body = [], locations = [0], bounds = [], hm = new Writer();
  let cursor = 0, maxPoints = 0, maxContours = 0;
  for (const g of glyphs) {
    let data = g.contours && !g.keep ? writeGlyph(g.contours) : g.raw;
    if (data.length % 2) data = Uint8Array.from([...data, 0]);
    const b = g.contours ? boundsOf(g.contours) : { x0: viewOf(g.raw).getInt16(2), y0: viewOf(g.raw).getInt16(4), x1: viewOf(g.raw).getInt16(6), y1: viewOf(g.raw).getInt16(8) };
    bounds.push(b); body.push(data); locations.push(cursor += data.length); hm.u16(g.advance, b ? b.x0 : 0);
    if (g.contours) { maxPoints = Math.max(maxPoints, g.contours.flat().length); maxContours = Math.max(maxContours, g.contours.length); }
  }
  const glyfOut = new Uint8Array(cursor); body.forEach((data, i) => glyfOut.set(data, locations[i]));
  const inked = bounds.filter(Boolean), box = { x0: Math.min(...inked.map(b => b.x0)), y0: Math.min(...inked.map(b => b.y0)), x1: Math.max(...inked.map(b => b.x1)), y1: Math.max(...inked.map(b => b.y1)) };
  const maxp = tables.get('maxp').slice(), mv = viewOf(maxp);
  mv.setUint16(4, glyphs.length); mv.setUint16(6, Math.max(maxPoints, mv.getUint16(6))); mv.setUint16(8, Math.max(maxContours, mv.getUint16(8)));
  mv.setUint16(14, Math.max(1, mv.getUint16(14))); mv.setUint16(24, Math.max(256, mv.getUint16(24)));

  // Tên, độ đậm, kiểu
  const previous = readNames(tables.get('name')), ov = viewOf(oldOs2);
  const weight = options.weight ?? ov.getUint16(4), italic = options.italic ?? !!(ov.getUint16(62) & 1);
  const family = (options.family ?? previous[16] ?? previous[1] ?? 'Xuong Font').trim(), style = (options.style ?? previous[17] ?? previous[2] ?? 'Regular').trim();
  const version = options.version ?? '1.000', bold = weight === 700;
  const legal = Object.fromEntries(Object.entries({ 0: options.legal?.copyright, 7: options.legal?.trademark, 8: options.legal?.manufacturer, 9: options.legal?.designer, 13: options.legal?.license, 14: options.legal?.licenseURL }).filter(([, v]) => v));
  const kept = Object.fromEntries([0, 7, 8, 9, 10, 11, 12, 13, 14].filter(id => previous[id]).map(id => [id, previous[id]]));
  const names = { ...kept, ...legal, ...styleNames(family, style, { version }) };
  if (addedCodes.size) names[5] += '; +' + [...addedCodes].sort((a, b) => a - b).map(code => code.toString(16)).join('+');

  // Thông số dòng: hhea = typo, không lineGap; win ôm hết nét để Windows không cắt dấu.
  const ascent = Math.round(options.ascent ?? hh.getInt16(4)), descent = Math.round(options.descent ?? hh.getInt16(6));
  hh.setInt16(4, ascent); hh.setInt16(6, descent); hh.setInt16(8, 0);
  hh.setUint16(10, Math.max(...glyphs.map(g => g.advance)));
  hh.setInt16(12, Math.min(...inked.map(b => b.x0)));
  hh.setInt16(14, Math.min(...glyphs.flatMap((g, i) => bounds[i] ? [g.advance - bounds[i].x1] : [])));
  hh.setInt16(16, box.x1); hh.setUint16(34, glyphs.length);
  const angle = italic ? options.angle ?? Math.abs(oldPost.getInt32(4) / 65536) : 0;
  hh.setInt16(18, italic ? 1000 : 1); hh.setInt16(20, italic ? Math.round(Math.tan(angle * Math.PI / 180) * 1000) : 0);

  const os2 = new Uint8Array(96); os2.set(oldOs2.subarray(0, 96)); const o2 = viewOf(os2), widths = glyphs.map(g => g.advance).filter(Boolean);
  o2.setUint16(0, 4); o2.setInt16(2, Math.round(widths.reduce((a, b) => a + b, 0) / widths.length)); o2.setUint16(4, weight);
  if (options.fsType != null) o2.setUint16(8, options.fsType);
  const codes = [...map.keys()], within = (a, b) => codes.some(c => c >= a && c <= b), ranges = [0, 0, 0, 0];
  for (const [bit, a, b] of [[0, 0x20, 0x7E], [1, 0xA0, 0xFF], [2, 0x100, 0x17F], [3, 0x180, 0x24F], [6, 0x300, 0x36F], [7, 0x370, 0x3FF], [9, 0x400, 0x4FF], [29, 0x1E00, 0x1EFF], [31, 0x2000, 0x206F], [32, 0x2070, 0x209F], [33, 0x20A0, 0x20CF], [35, 0x2100, 0x214F], [36, 0x2150, 0x218F], [37, 0x2190, 0x21FF], [38, 0x2200, 0x22FF]])
    if (within(a, b)) ranges[bit >> 5] |= 1 << (bit & 31);
  ranges.forEach((r, i) => o2.setUint32(42 + 4 * i, r >>> 0));
  [...'XFVN'].forEach((c, i) => o2.setUint8(58 + i, c.charCodeAt(0)));
  o2.setUint16(62, 128 | (italic ? 1 : 0) | (bold ? 32 : 0) | (!italic && !bold ? 64 : 0));
  o2.setUint16(64, Math.min(0xFFFF, ...codes)); o2.setUint16(66, Math.min(0xFFFF, Math.max(...codes)));
  o2.setInt16(68, ascent); o2.setInt16(70, descent); o2.setInt16(72, 0);
  o2.setUint16(74, Math.max(ascent, box.y1)); o2.setUint16(76, Math.max(-descent, -box.y0));
  const vietnamese = accentedVietnamese.concat('Đ', 'đ').every(c => idOf(c));
  o2.setUint32(78, 1 | (vietnamese ? 1 << 8 : 0)); o2.setUint32(82, 0);
  const topOf = (...chars) => { for (const c of chars) { const b = idOf(c) && bounds[idOf(c)]; if (b) return b.y1; } return 0; };
  o2.setInt16(86, topOf('x', 'z', 'u')); o2.setInt16(88, topOf('H', 'E', 'I'));
  o2.setUint16(90, 0); o2.setUint16(92, 32); o2.setUint16(94, 4);

  // post: tên glyph chuẩn uniXXXX, gạch chân hợp lệ
  const first = new Map(); for (const [code, id] of [...map].sort((a, b) => a[0] - b[0])) if (!first.has(id)) first.set(id, code);
  const labels = glyphs.map((_, id) => { const code = first.get(id); return !id ? '.notdef' : code == null ? 'glyph' + String(id).padStart(5, '0') : code === 32 ? 'space' : code > 0xFFFF ? 'u' + code.toString(16).toUpperCase() : 'uni' + code.toString(16).toUpperCase().padStart(4, '0'); });
  const post = new Writer().u32(0x20000, Math.round(-angle * 65536) >>> 0).u16(oldPost.getInt16(8) || Math.round(-.1 * upm), oldPost.getInt16(10) || Math.round(.05 * upm)).u32(oldPost.getUint32(12), 0, 0, 0, 0).u16(glyphs.length);
  let custom = 258; labels.forEach((name, id) => post.u16(!id ? 0 : name === 'space' ? 3 : custom++));
  labels.forEach((name, id) => { if (id && name !== 'space') post.u8(name.length, ...[...name].map(c => c.charCodeAt(0))); });

  // Dàn chữ: ccmp ghép chữ gõ rời, kern, mark
  const markIds = COMBINING.filter(c => map.has(c)).map(c => ({ code: c, glyph: map.get(c) })).sort((a, b) => a.glyph - b.glyph);
  const compose = composeLookup(map), kern = (options.kerning ? options.kerning.map(([l, r, v]) => [idOf(l) ?? 0xFFFF, idOf(r) ?? 0xFFFF, v]) : fontKernPairs(null, tables)).filter(([l, r, v]) => v && l < glyphs.length && r < glyphs.length);
  const o = idOf('o') && bounds[idOf('o')];
  const attach = markIds.filter(m => bounds[m.glyph] && m.code !== HORN && o).map(m => { const b = bounds[m.glyph], below = m.code === DOT_BELOW; return { glyph: m.glyph, below, x: (b.x0 + b.x1) / 2, y: below ? o.y0 : o.y1 }; });
  const bases = [...first].filter(([id, code]) => bounds[id] && /\p{L}/u.test(String.fromCodePoint(code))).sort((a, b) => a[0] - b[0]).map(([id]) => ({ glyph: id, x: (bounds[id].x0 + bounds[id].x1) / 2, top: bounds[id].y1, bottom: bounds[id].y0 }));
  const kernBlocks = kernLookups(kern), markBlock = markLookup(attach, bases);
  const gpos = [kernBlocks.length && { tag: 'kern', lookups: kernBlocks }, markBlock && { tag: 'mark', lookups: [markBlock] }].filter(Boolean);
  if (compose) tables.set('GSUB', layoutTable([{ tag: 'ccmp', lookups: [compose] }], 7)); else tables.delete('GSUB');
  if (gpos.length) tables.set('GPOS', layoutTable(gpos, 9)); else tables.delete('GPOS');
  if (markIds.length) {
    const marks = new Set(markIds.map(m => m.glyph)), classes = [];
    for (let id = 1; id < glyphs.length; id++) { const c = marks.has(id) ? 3 : 1, last = classes.at(-1); if (last?.c === c) last.end = id; else classes.push({ start: id, end: id, c }); }
    const gdef = new Writer().u16(1, 0, 12, 0, 0, 0).u16(2, classes.length); classes.forEach(r => gdef.u16(r.start, r.end, r.c)); tables.set('GDEF', gdef.done());
  } else tables.delete('GDEF');

  // Không có hinting: khử răng cưa mọi cỡ, bật dropout để nét mảnh không đứt khi in/hiện cỡ nhỏ.
  if (!hinted) tables.set('gasp', num(1, 1, 0xFFFF, 15));
  if (!hinted) tables.set('prep', Uint8Array.from([0xB8, 0x01, 0xFF, 0x85, 0xB0, 0x04, 0x8D]));
  hv.setUint32(4, Math.round(parseFloat(version) * 65536) || 65536); hv.setInt16(36, box.x0); hv.setInt16(38, box.y0); hv.setInt16(40, box.x1); hv.setInt16(42, box.y1);
  hv.setUint16(44, (bold ? 1 : 0) | (italic ? 2 : 0)); hv.setUint16(16, (hv.getUint16(16) | 0b1011)); hv.setInt16(50, 1); hv.setUint32(8, 0);
  tables.set('head', head); tables.set('hhea', hhea); tables.set('maxp', maxp); tables.set('OS/2', os2); tables.set('hmtx', hm.done());
  tables.set('glyf', glyfOut); tables.set('loca', new Writer().u32(...locations).done()); tables.set('cmap', writeCmap(map)); tables.set('post', post.done()); tables.set('name', writeNames(names));
  return writeSfnt(tables);
}

function checksum(bytes) {
  let total = 0; const v = viewOf(bytes), whole = bytes.length & ~3;
  for (let i = 0; i < whole; i += 4) total = (total + v.getUint32(i)) >>> 0;
  if (whole < bytes.length) { let last = 0; for (let k = 0; k < 4; k++) last = last * 256 + (bytes[whole + k] ?? 0); total = (total + last) >>> 0; }
  return total;
}
function writeSfnt(tables) {
  const list = [...tables].sort(([a], [b]) => a < b ? -1 : 1), n = list.length, sel = Math.floor(Math.log2(n)), head = 12 + 16 * n;
  const size = list.reduce((sum, [, b]) => sum + ((b.length + 3) & ~3), head), out = new Uint8Array(size), v = viewOf(out);
  v.setUint32(0, 0x10000); v.setUint16(4, n); v.setUint16(6, 16 * 2 ** sel); v.setUint16(8, sel); v.setUint16(10, 16 * n - 16 * 2 ** sel);
  let at = head, headAt;
  list.forEach(([tag, bytes], i) => {
    const r = 12 + 16 * i; for (let k = 0; k < 4; k++) out[r + k] = tag.charCodeAt(k);
    v.setUint32(r + 4, checksum(bytes)); v.setUint32(r + 8, at); v.setUint32(r + 12, bytes.length); out.set(bytes, at);
    if (tag === 'head') headAt = at; at += (bytes.length + 3) & ~3;
  });
  v.setUint32(headAt + 8, (0xB1B0AFBA - checksum(out)) >>> 0);
  return out;
}

module.exports = { finishFont, addedByPacker, styleNames, asciiName, FINISH_MARK, COMBINING, accentedVietnamese, decompositions, parseSfnt, readCmap, readNames, readGlyph, fontKernPairs, readKern, checksum };
