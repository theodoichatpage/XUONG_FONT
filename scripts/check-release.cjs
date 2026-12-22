// Bài kiểm cổng phát hành: bộ đóng gói phải cho ra file đạt, và cổng phải bắt được từng loại file hỏng. Không cần font cài máy.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), esbuild = require('esbuild'), svg2ttf = require('svg2ttf'), opentype = require('opentype.js');
const { buildTTF } = require('../src/assemble'), { finishFont, parseSfnt, readNames, readCmap, readKern, decompositions, accentedVietnamese, styleNames } = require('../src/finish-font');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xuong-release-'));
const load = (name, file) => { const out = path.join(temp, name + '.cjs'); esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', file)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', external: ['wawoff2', 'esm-potrace-wasm'], inject: [path.join(__dirname, 'lib', 'dom-bbox-shim.mjs')] }); return require(out); };
const array = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), parse = b => opentype.parse(array(b)), view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
// Font mẫu: chữ là khung vuông, dấu là ô rời đúng tầng; đ Đ t có thanh ngang; ơ ư có râu.
function glyphs({ bar = 40, stem = 80, hook = 40 } = {}) {
  const box = (x, y, w, h) => `M${x} ${y}V${y + h}H${x + w}V${y}Z`;
  return [...new Set([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789Đđ.,', ...accentedVietnamese])].map(char => {
    const [root, ...marks] = char.normalize('NFD'), upper = /[A-Z0-9Đ]/.test(root), top = upper ? 700 : 500, off = /[A-Z]/.test(root) ? root.charCodeAt(0) % 5 : 0;
    let d = root === '.' || root === ',' ? box(20, 0, 60, 60) : box(20, 0, stem, top) + box(180, 0, stem, top) + box(20 + stem - 5, 0, 170 - stem, 60 + off), y = top + 60;
    if ('Đđt'.includes(root)) d += box(-40, top - 180, 340, bar);
    for (const m of marks) { if (m === '\u031b') d += box(255, top - 60, 70, 100); else if (m === '\u0323') d += box(110, -120, 60, 60); else { d += box(90, y, 100, hook); y += 90; } }
    return { char, d, advance: 330 };
  });
}
// Thay một bảng trong file (có thể đổi thẻ) mà không qua bộ đóng gói.
function replace(bytes, tag, data, name = tag) {
  const src = Uint8Array.from(bytes), v = view(src), n = v.getUint16(4), out = new Uint8Array(src.length + data.length + 4), end = (src.length + 3) & ~3; out.set(src); out.set(data, end); const o = view(out);
  for (let i = 0; i < n; i++) if (String.fromCharCode(...src.subarray(12 + 16 * i, 16 + 16 * i)) === tag) { [...name].forEach((c, k) => { out[12 + 16 * i + k] = c.charCodeAt(0); }); o.setUint32(20 + 16 * i, end); o.setUint32(24 + 16 * i, data.length); }
  return out;
}
(async () => {
  const { checkRelease, releaseBlockers } = load('release', 'site/release-check.js'), { assessFont } = load('quality', 'site/font-quality.js'), { importFontFile } = load('import', 'site/font-import.js'), { compareStyle } = load('even', 'site/style-evenness.js'), { xuongFontFile } = load('rename', 'site/font-rename.js');
  const kerning = [['T', 'u', -30], ['V', 'ì', -20]], make = (style, weight, extra = {}) => buildTTF('Sử Việt ' + style, glyphs(), { familyName: 'Sử Việt', styleName: style, weight, ascent: 1000, descent: -260, kerning, ...extra });
  // 1. Mọi kiểu xuất ra đều qua cổng; tên gom kiểu đúng.
  for (const [style, weight, italic, one, two] of [['Regular', 400, false, 'Sử Việt', 'Regular'], ['Bold Italic', 700, true, 'Sử Việt', 'Bold Italic'], ['Thin Italic', 100, true, 'Sử Việt Thin', 'Italic'], ['ExtraBold', 800, false, 'Sử Việt ExtraBold', 'Regular']]) {
    const bytes = make(style, weight, { italic }), found = checkRelease(bytes), names = readNames(parseSfnt(bytes).get('name'));
    assert.deepEqual(found.filter(f => f.status !== 'pass'), [], style + ' phải qua cổng');
    assert.equal(names[1], one); assert.equal(names[2], two); assert.match(names[6], /^SuViet-[A-Za-z]+$/);
    if (one !== 'Sử Việt') { assert.equal(names[16], 'Sử Việt'); assert.equal(names[17], style); }
    assert.deepEqual(finishFont(bytes), new Uint8Array(finishFont(finishFont(bytes))), style + ': đóng gói lại nhiều lần phải ra cùng một file');
  }
  assert.ok(styleNames('XFVN - Sử Việt Kiêu Hùng', 'ExtraLight')[1].length <= 31, 'tên ID 1 phải ≤ 31 ký tự');
  // 2. Không đổi hình chữ, độ rộng, kerning.
  const fixed = make('Regular', 400), raw = svg2ttf('<svg xmlns="http://www.w3.org/2000/svg"><defs><font id="R" horiz-adv-x="300"><font-face font-family="R" units-per-em="1000" ascent="1000" descent="-260"/><missing-glyph/>' + glyphs().map(g => `<glyph unicode="&#${g.char.codePointAt(0)};" horiz-adv-x="${g.advance}" d="${g.d}"/>`).join('') + '</font></defs></svg>').buffer;
  const a = parse(Buffer.from(raw)), b = parse(fixed);
  for (const g of glyphs()) { const p = a.charToGlyph(g.char), q = b.charToGlyph(g.char); assert.equal(p.advanceWidth, q.advanceWidth); assert.deepEqual(p.getBoundingBox(), q.getBoundingBox(), g.char + ' bị đổi hình'); }
  assert.equal(b.getKerningValue(b.charToGlyph('T'), b.charToGlyph('u')), -30); assert.equal(readKern(parseSfnt(fixed).get('kern')).length, 2);
  // 3. Mọi cách gõ rời; chuỗi khác nghĩa không bị ghép nhầm.
  assert.equal(accentedVietnamese.length, 132); assert.ok(decompositions('ậ').some(p => p.join('') === 'â\u0323') && decompositions('ậ').some(p => p.join('') === 'ạ\u0302'));
  assert.ok(!decompositions('ấ').some(p => p.join('') === 'á\u0302'), 'á + mũ là chữ khác ấ');
  // 4. Cổng bắt từng loại hỏng.
  const broken = edit => { const copy = Uint8Array.from(fixed), v = view(copy), at = {}; for (let i = 0; i < v.getUint16(4); i++) at[String.fromCharCode(...copy.subarray(12 + 16 * i, 16 + 16 * i))] = v.getUint32(20 + 16 * i); edit(v, at, copy); return checkRelease(copy).filter(f => f.status === 'fail').map(f => f.rule); };
  assert.deepEqual(broken(() => {}), []);
  assert.ok(broken((v, t) => v.setUint32(t['OS/2'] + 42, 0)).includes('vietnamese-flag'));
  assert.ok(broken((v, t) => v.setInt16(t['OS/2'] + 72, 113)).includes('line-metrics'));
  assert.ok(broken((v, t) => v.setUint16(t['OS/2'] + 74, 700)).includes('win-clip'));
  assert.ok(broken((v, t) => v.setUint16(t.head + 44, 1)).includes('style-bits'));
  assert.ok(broken((v, t) => v.setInt16(t['OS/2'] + 86, 0)).includes('heights-declared'));
  assert.ok(broken((v, t, bytes) => { bytes[t.GSUB + 60] ^= 255; }).includes('checksum'));
  assert.ok(checkRelease(Buffer.from(raw)).some(f => f.rule === 'nbsp' && f.status === 'warning'), 'font chưa đóng gói chỉ bị nhắc, không chặn');
  // 4b. Lỗi Codex tìm ra khi duyệt chéo (22/12/2026).
  const kept = Buffer.from(fixed), before = Buffer.from(kept); checkRelease(kept); finishFont(kept); assert.ok(kept.equals(before), 'kiểm và đóng gói không được sửa file người gọi đang giữ');
  const long = 'A'.repeat(63); assert.notEqual(styleNames(long, 'Regular')[6], styleNames(long, 'Bold')[6], 'tên dài không được làm hai kiểu trùng tên'); assert.ok(styleNames(long, 'ExtraBold Italic')[6].length <= 63);
  const pool = glyphs().map(g => g.char), many = pool.flatMap(l => pool.map(r => [l, r, -7])); assert.ok(many.length > 30000);
  const distinct = glyphs().map((g, i) => ({ ...g, d: g.d + `M0 ${i + 5}V${i + 25}H15V${i + 5}Z` })), heavy = parseSfnt(buildTTF('K', distinct, { kerning: many })), gpos = heavy.get('GPOS'); assert.ok(!heavy.has('kern'), 'kern cũ không chứa nổi thì không ghi dở dang'); assert.ok(gpos.length > many.length * 4, 'kerning lớn phải còn đủ trong GPOS');
  const v0 = parseSfnt(fixed), short = v0.get('OS/2').slice(0, 78); short[1] = 0; assert.doesNotThrow(() => checkRelease(replace(fixed, 'OS/2', short)));
  assert.throws(() => finishFont(replace(fixed, 'gasp', new Uint8Array(4), 'fvar')), /biến thiên/);
  // 5. Mở lại file: dấu rời do bộ đóng gói thêm không bị hiểu là dấu mẫu của nhà thiết kế; đổi tên giữ đủ bộ tên.
  const again = await importFontFile({ name: 'x', blob: new Blob([fixed]) }); assert.ok(!again.glyphs.has('\u0301') && !again.glyphs.has('\u00a0') && again.glyphs.has('ế'));
  const renamed = xuongFontFile(make('Thin Italic', 100, { italic: true }), 'Sử Việt Thin Italic'), names = readNames(parseSfnt(renamed.buffer).get('name'));
  assert.equal(names[16], 'XFVN - Sử Việt'); assert.equal(names[17], 'Thin Italic'); assert.equal(names[1], 'XFVN - Sử Việt Thin'); assert.equal(names[6], 'XFVNSuViet-ThinItalic'); assert.deepEqual(checkRelease(renamed.buffer).filter(f => f.status === 'fail'), []);
  // 6. Cổng duyệt nét: mất gạch đ và thanh t, dấu tan, nét không đều.
  const font = options => parse(buildTTF('T', glyphs(options), {})), base = font();
  assert.deepEqual(compareStyle(base, font()).problems, []);
  assert.ok(compareStyle(base, font({ bar: 3 })).problems.some(p => p.rule === 'lost-part' && p.chars.includes('đ')), 'mất gạch đ phải bị bắt');
  assert.ok(compareStyle(base, font({ hook: 4 })).problems.some(p => p.rule === 'faded-mark'), 'dấu mảnh như sợi tóc phải bị bắt');
  const uneven = glyphs().map(g => 'EKOR'.includes(g.char) ? glyphs({ stem: 130 }).find(x => x.char === g.char) : g);
  assert.ok(compareStyle(base, parse(buildTTF('T', uneven, {}))).problems.some(p => p.rule === 'even'), 'nét không đều phải bị bắt');
  // 7. Kerning chống dính: chân E đè chân T thì giãn; cặp vốn hở thì không đụng.
  const { collisionKerning } = load('collision', 'site/collision-kerning.js'), wide = glyphs().map(g => g.char === 'T' ? { ...g, d: g.d + 'M-60 640V700H390V640Z' } : g), pushed = collisionKerning(wide);
  assert.ok(pushed.some(([l, r, v]) => l === 'T' && r === 'T' && v > 40), 'T–T chồng nét phải được giãn'); assert.ok(!pushed.some(([l, r]) => l === 'H' && r === 'N'), 'cặp hở không được đụng');
  // 8. Font chỉ có kerning ở GPOS: đóng gói lại và nhập vào Xưởng đều phải còn kerning.
  { const { fontKernPairs } = require('../src/finish-font'), arial = 'C:/Windows/Fonts/arial.ttf', find = (bytes, l, r) => { const m = readCmap(parseSfnt(bytes).get('cmap')); return fontKernPairs(bytes).find(p => p[0] === m.get(l.codePointAt()) && p[1] === m.get(r.codePointAt()))?.[2]; };
    if (fs.existsSync(arial)) assert.equal(find(fs.readFileSync(arial), 'A', 'V'), -152, 'đọc GPOS của Arial (HarfBuzz: -152)');
    const tables = parseSfnt(fixed); assert.ok(tables.has('GPOS')); tables.delete('kern'); assert.equal(fontKernPairs(null, tables).length, 2, 'bỏ bảng kern vẫn đọc đủ cặp từ GPOS'); }
  const swap = glyphs().map(g => g.char === 'E' ? glyphs({ stem: 140 }).find(x => x.char === 'E') : g); assert.ok(compareStyle(base, parse(buildTTF('T', swap, {}))).problems.some(p => p.rule === 'even' && p.chars.includes('E')), 'một chữ đậm lạc loài phải bị bắt');
  const report = await assessFont({ name: 'x', blob: new Blob([fixed]), quality: { evenness: [{ rule: 'lost-part', chars: 'đ', message: 'Mất gạch' }] } });
  assert.ok(report.counts.fail >= 1 && releaseBlockers(report).some(text => text.includes('Mất gạch')), 'lỗi duyệt nét phải chặn trạng thái Hoàn thiện');
  console.log('PASS: đóng gói 4 kiểu qua cổng, giữ nguyên hình/độ rộng/kerning, 132 chữ NFD, bắt 7 loại file hỏng, mở lại và đổi tên, duyệt nét (đều nét, gạch đ, dấu tan), kerning chống dính, kerning GPOS');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => fs.rmSync(temp, { recursive: true, force: true }));
