// Cổng phát hành: kiểm bảng của đúng file TTF sẽ tải về. "fail" = chưa được phát hành (chỉ tải làm bản nháp).
// Chuẩn: OpenType spec, FontBakery universal, Google Fonts vertical metrics (skill: references/release-gate.md).
import { parseSfnt, readCmap, readNames, readGlyph, accentedVietnamese, decompositions, checksum, FINISH_MARK } from '../src/finish-font.js';
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
// Áp dụng bảng ghép chữ (GSUB ccmp, loại 4) như máy dàn chữ: trả danh sách glyph sau khi ghép.
function composer(gsub) {
  if (!gsub) return null;
  const v = view(gsub), features = v.getUint16(6), lookups = v.getUint16(8), rules = new Map();
  for (let i = 0; i < v.getUint16(features); i++) {
    const at = features + 2 + 6 * i, tag = String.fromCharCode(...gsub.subarray(at, at + 4)); if (tag !== 'ccmp') continue;
    const f = features + v.getUint16(at + 4);
    for (let k = 0; k < v.getUint16(f + 2); k++) {
      const l = lookups + v.getUint16(lookups + 2 + 2 * v.getUint16(f + 4 + 2 * k)); if (v.getUint16(l) !== 4) continue;
      for (let s = 0; s < v.getUint16(l + 4); s++) {
        const t = l + v.getUint16(l + 6 + 2 * s), c = t + v.getUint16(t + 2), glyphs = [];
        if (v.getUint16(c) === 1) for (let g = 0; g < v.getUint16(c + 2); g++) glyphs.push(v.getUint16(c + 4 + 2 * g));
        else for (let r = 0; r < v.getUint16(c + 2); r++) for (let g = v.getUint16(c + 4 + 6 * r); g <= v.getUint16(c + 6 + 6 * r); g++) glyphs.push(g);
        glyphs.forEach((first, i) => { const set = t + v.getUint16(t + 6 + 2 * i);
          for (let n = 0; n < v.getUint16(set); n++) { const lig = set + v.getUint16(set + 2 + 2 * n), size = v.getUint16(lig + 2); rules.set([first, ...Array.from({ length: size - 1 }, (_, q) => v.getUint16(lig + 4 + 2 * q))].join(), v.getUint16(lig)); } });
      }
    }
  }
  return ids => rules.get(ids.join());
}
export function checkRelease(buffer) {
  const bytes = Uint8Array.from(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)), out = [], add = (status, rule, message, chars = '') => out.push({ status, rule, chars, message });
  let tables;
  try { tables = parseSfnt(bytes); } catch { return []; }   // OTF/WOFF: chỉ kiểm phần chữ
  if (!tables.has('name') || !tables.has('OS/2') || !tables.has('cmap') || !tables.has('head') || !tables.has('hhea')) { add('fail', 'tables', 'File thiếu bảng bắt buộc.'); return out; }
  const names = readNames(tables.get('name')), packed = (names[5] || '').includes(FINISH_MARK), bad = packed ? 'fail' : 'warning';   // font người khác: chỉ nhắc
  const o = view(tables.get('OS/2')), h = view(tables.get('hhea')), head = view(tables.get('head')), map = readCmap(tables.get('cmap')), has = c => map.has(c.codePointAt(0));
  const whole = bytes.slice(), wv = view(whole); let headAt = 0;
  for (let i = 0; i < wv.getUint16(4); i++) if (wv.getUint32(12 + 16 * i) === 0x68656164) headAt = wv.getUint32(20 + 16 * i);
  const stored = wv.getUint32(headAt + 8); wv.setUint32(headAt + 8, 0);
  if (((0xB1B0AFBA - checksum(whole)) >>> 0) !== stored) add(bad, 'checksum', 'Mã kiểm của file không khớp: file có thể hỏng khi lưu.');
  const vietnamese = accentedVietnamese.every(has);
  if (vietnamese) {
    if (!(o.getUint32(42) >>> 29 & 1) || (o.getUint16(0) >= 1 && o.byteLength >= 82 && !(o.getUint32(78) >>> 8 & 1))) add(bad, 'vietnamese-flag', 'File chưa khai báo hỗ trợ tiếng Việt: Word, Office có thể đổi sang font khác ở chữ có dấu.');
    let compose = null; try { compose = composer(tables.get('GSUB')); } catch { add('fail', 'layout-table', 'Bảng ghép chữ (GSUB) trong file bị hỏng.'); }
    const broken = [];
    for (const char of accentedVietnamese) for (const parts of decompositions(char)) { const ids = parts.map(c => map.get(c.codePointAt(0))); if (ids.some(id => !id) || compose?.(ids) !== map.get(char.codePointAt(0))) { broken.push(char); break; } }
    add(broken.length ? packed ? 'fail' : 'manual' : 'pass', 'nfd', broken.length ? broken.length + ' chữ gõ rời (chữ + dấu, thường gặp khi dán từ macOS) chưa có quy tắc ghép trong file.' : 'Chữ gõ rời (NFD) ghép đúng thành chữ dựng sẵn, đủ ' + accentedVietnamese.length + ' chữ có dấu.', broken.slice(0, 20).join(' '));
  }
  if (!has('\u00a0')) add(bad, 'nbsp', 'Thiếu khoảng trắng không ngắt dòng (U+00A0): chèn từ Word hay web sẽ rơi sang font khác.');
  if (o.getInt16(68) !== h.getInt16(4) || o.getInt16(70) !== h.getInt16(6) || o.getInt16(72) !== h.getInt16(8)) add(bad, 'line-metrics', 'Thông số dòng của Windows và macOS lệch nhau: giãn dòng khác nhau giữa hai máy.');
  const yMax = head.getInt16(42), yMin = head.getInt16(38);
  if (o.getUint16(74) < yMax || o.getUint16(76) < -yMin) add('fail', 'win-clip', 'Vùng hiện chữ của Windows thấp hơn nét cao nhất/thấp nhất: dấu có thể bị cắt.');
  if (!names[6] || /[^A-Za-z0-9-]/.test(names[6]) || names[6].length > 63) add(bad, 'postscript-name', 'Tên PostScript phải là chữ không dấu, tối đa 63 ký tự: ' + (names[6] || 'trống') + '.');
  if (!['Regular', 'Italic', 'Bold', 'Bold Italic'].includes(names[2]) || (names[1] || '').length > 31) add(packed && (names[1] || '').length <= 31 ? 'fail' : 'warning', 'style-link', 'Tên gom kiểu cho Office: "' + names[1] + '" / "' + names[2] + '" (nên ≤ 31 ký tự, bốn kiểu chuẩn).');
  const sel = o.getUint16(62), mac = head.getUint16(44);
  if (!!(sel & 1) !== !!(mac & 2) || !!(sel & 32) !== !!(mac & 1) || (sel & 64 && sel & 33)) add('fail', 'style-bits', 'Cờ Đậm/Nghiêng trong file mâu thuẫn nhau.');
  if (o.byteLength >= 96 && o.getUint16(0) >= 2 && (has('x') && !o.getInt16(86) || has('H') && !o.getInt16(88))) add(bad, 'heights-declared', 'Chưa khai báo x-height và chiều cao chữ hoa.');
  if (tables.has('loca') && tables.has('glyf')) {
    const l = view(tables.get('loca')), long = head.getInt16(50), first = tables.get('glyf').slice(0, long ? l.getUint32(4) : 2 * l.getUint16(2)), box = readGlyph(first);
    if (box && !box.length) add(bad, 'notdef', 'Ô báo thiếu chữ đang trống: người dùng không biết chữ nào bị thiếu.');
  }
  if (tables.has('kern') && !tables.has('GPOS')) add(bad, 'gpos', 'Khoảng cách cặp chữ chỉ có ở bảng cũ (kern); nhiều phần mềm mới chỉ đọc GPOS.');
  if (!out.some(f => f.status === 'fail' || f.status === 'warning')) add('pass', 'release-tables', 'Bảng font đạt cổng phát hành: tên, cờ kiểu, thông số dòng, tiếng Việt, khoảng trắng.');
  return out;
}
// Mọi lý do chưa được phát hành (assessFont đã gồm cổng bảng font và kết quả duyệt nét lúc tạo family).
export function releaseBlockers(report) {
  return report.findings.filter(f => f.status === 'fail').map(f => f.message + (f.chars ? ' (' + String(f.chars).slice(0, 60) + ')' : ''));
}
