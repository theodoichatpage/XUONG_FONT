import opentype from 'opentype.js';
import { glyphBounds } from './glyph-review.js';
import { toneSamples } from './vietnamese.js';
import svgpath from 'svgpath';
import { addedByPacker, fontKernPairs } from '../src/finish-font.js';

export async function importFontFile(record) {
  const buffer = await record.blob.arrayBuffer(), font = opentype.parse(buffer);
  if (font.tables.fvar) throw new Error('Hãy xuất một kiểu chữ tĩnh từ variable font rồi nhập lại.');
  const scale = 1000 / font.unitsPerEm;
  const glyphs = new Map();
  // File đã qua bộ đóng gói của Xưởng: dấu rời (rộng 0) và khoảng trắng U+00A0 do bộ đóng gói thêm, không phải nét thiết kế.
  const added = new Set(addedByPacker(font.getEnglishName('version') || ''));
  const indexChars = new Map();
  const aliases = new Map();
  for (const [code,index] of Object.entries(font.tables.cmap.glyphIndexMap)) {
    if (!aliases.has(index)) aliases.set(index,[]);
    aliases.get(index).push(Number(code));
  }
  for (let i = 0; i < font.glyphs.length; i++) {
    const glyph = font.glyphs.get(i);
    const d = svgpath(glyph.path.toPathData(3)).scale(scale).round(3).toString();
    for (const code of aliases.get(i) || []) {
      if (code < 32 || code > 0x10ffff || code >= 0xd800 && code <= 0xdfff) continue;
      const char = String.fromCodePoint(code);
      if (added.has(code)) continue;
      glyphs.set(char, { char, d, advance: Math.round(glyph.advanceWidth * scale), source: 'Font gốc' });
      if (!indexChars.has(i)) indexChars.set(i, char);
    }
  }
  if (!glyphs.size) throw new Error('Font không có bảng mã Unicode đọc được.');
  // Kerning gốc: GPOS trước (font hiện đại chỉ còn GPOS), rồi mới tới bảng kern cũ.
  const pairs = /^OTTO|^\0\x01\0\0|^true/.test(String.fromCharCode(...new Uint8Array(buffer, 0, 4))) ? fontKernPairs(buffer) : [];
  const kerning = (pairs.length ? pairs : Object.entries(font.kerningPairs).map(([pair, amount]) => [...pair.split(',').map(Number), amount])).flatMap(([a, b, amount]) => {
    return indexChars.has(a) && indexChars.has(b)
      ? [[indexChars.get(a), indexChars.get(b), Math.round(amount * scale)]] : [];
  });
  // File do Xưởng xuất (src/assemble.js ghi mô tả "Made with draw-your-font" vào bảng name): nét là của người dùng tự dựng.
  const madeByXuong = /draw-your-font/i.test(font.getEnglishName('description') || '');
  return { glyphs, madeByXuong, styleMetrics: { familyName: record.family || font.getEnglishName('preferredFamily') || font.getEnglishName('fontFamily'), fsType: font.tables.os2?.fsType, legal: Object.fromEntries(['copyright', 'trademark', 'manufacturer', 'designer', 'license', 'licenseURL'].map(name => [name, font.getEnglishName(name)])), styleName: record.style || font.getEnglishName('preferredSubfamily') || font.getEnglishName('fontSubfamily') || 'Regular', weight: font.tables.os2?.usWeightClass || 400, italic: !!(font.tables.os2?.fsSelection & 1), angle: Math.abs(font.tables.post?.italicAngle || 12) }, metrics: { ascent: Math.ceil(font.ascender * scale),
    descent: Math.floor(font.descender * scale), wordSpace: glyphs.get(' ')?.advance, kerning } };
}

export function importAccentSamples(glyphs, { vietnamese = false } = {}) {
  for (const mark of toneSamples.keys()) {
    if (glyphs.has(mark)) continue;
    // Mẫu dấu lấy từ chữ thường Latin do nhà thiết kế vẽ (ã õ ñ ũ...), theo thứ tự cố định; bỏ khối chữ tiếng Việt
    // U+1EA0–1EF9 vì trong font đã Việt hóa rồi lưu lại, các chữ đó có thể do Xưởng ghép.
    const rank = glyph => { const root = glyph.char.normalize('NFD')[0], i = 'aoeuiynAOEUIYN'.indexOf(root); return i < 0 ? 99 : i; };
    const donor = [...glyphs.values()].filter(glyph => {
      const code = glyph.char.codePointAt(0);
      if (!vietnamese && code >= 0x1EA0 && code <= 0x1EF9) return false;   // vietnamese: font của chính người dùng khi tạo family
      const [root, ...marks] = glyph.char.normalize('NFD');
      return marks.length === 1 && marks[0] === mark && glyphs.has(root);
    }).sort((a, b) => rank(a) - rank(b) || a.char.codePointAt(0) - b.char.codePointAt(0))[0];
    if (!donor) continue;
    const root = glyphs.get(donor.char.normalize('NFD')[0]);
    const rootBox = glyphBounds(root);
    const contours = [];
    for (const segment of svgpath(donor.d).abs().unshort().unarc().segments) {
      if (segment[0] === 'M') contours.push([]);
      contours.at(-1)?.push(segment);
    }
    const paths = contours.map(contour => contour.map(segment => segment.join(' ')).join(' ')).filter(d => {
      const box = glyphBounds({ d });
      return mark === '\u0323' ? box.y + box.height < rootBox.y
        : box.y >= rootBox.y + rootBox.height - 8 && box.height < rootBox.height * .5;
    });
    if (paths.length) glyphs.set(mark, { char: mark, d: paths.join(' '), advance: donor.advance, source: 'Font gốc' });
  }
  for (const [root, target] of [['D', 'Đ'], ['d', 'đ']]) {
    if (glyphs.has(target) || !glyphs.has(root)) continue;
    const base = glyphs.get(root);
    const { x, y, width, height } = glyphBounds(base);
    const barY = y + height * (root === 'D' ? .52 : .78);
    const thickness = height * .07;
    const left = x - width * .12, right = x + width * (root === 'D' ? .52 : 1.1);
    glyphs.set(target, { ...base, char: target, source: 'Ghép dấu', base: root,
      d: base.d + ` M${left} ${barY} H${right} V${barY + thickness} H${left} Z` });
  }
}
