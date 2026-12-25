// Kiểm & và @ do Xưởng dựng (skill: references/complex-symbols.md) trên nhiều loại font: hẹp, rộng, có chân, thanh-đậm,
// đơn cách, siêu mảnh, Black, nghiêng, chỉ có chữ hoa, viết tay. Font trên máy chỉ dùng để đo, không nhúng, không sao chép.
// Chạy: npm run check:symbols
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), esbuild = require('esbuild'), opentype = require('opentype.js'), svgpath = require('svgpath');
const dir = path.join(__dirname, '../.qa'); fs.mkdirSync(dir, { recursive: true });
const load = (name, file) => { const out = path.join(dir, name + '.cjs'); esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', file)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', external: ['wawoff2', 'esm-potrace-wasm'], inject: [path.join(__dirname, 'lib', 'dom-bbox-shim.mjs')] }); return require(out); };
const M = load('check-complex-symbols', 'site/complex-symbols.js'), { deriveSymbols } = load('check-derive-symbols', 'site/derive-symbols.js'), { outlineDefects } = load('check-outline-quality', 'site/outline-quality.js');
const W = 'C:/Windows/Fonts/', U = path.join(process.env.LOCALAPPDATA || '', 'Microsoft/Windows/Fonts/'), K = path.join(process.env.USERPROFILE || '', 'Downloads/Su-Viet-Kieu-Hung-2.120/Fonts/XFVNSuVietKieuHung-');
const chars = [...'ABCDEFGHIKLMOPQRSTUVWXYZabcdefghiklmnopqrstuvwxyz0123456789&@.'];
function open(file) {
  const buf = fs.readFileSync(file), font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)), k = 1000 / font.unitsPerEm, all = new Map();
  for (const char of chars) { const g = font.charToGlyph(char); if (g?.index && g.path.commands.length) all.set(char, { char, d: svgpath(g.path.toPathData(3)).scale(k).toString(), advance: g.advanceWidth * k, source: 'Font gốc' }); }
  return { all, bare: new Map([...all].filter(([c]) => !'&@'.includes(c))) };
}
const size = p => { const x = p.flat().map(v => v.X / 16), y = p.flat().map(v => v.Y / 16); return { x0: Math.min(...x), x1: Math.max(...x), y0: Math.min(...y), y1: Math.max(...y) }; };
const width = r => r[1] - r[0];
// Khe thật giữa hai chữ đứng cạnh nhau, chưa kerning.
function gap(left, right) { const a = M.toPolygons(left.d), b = M.toPolygons(right.d); let best = Infinity; for (let y = -200; y < 800; y += 6) { const p = M.inkRuns(a, y).at(-1), q = M.inkRuns(b, y)[0]; if (p && q) best = Math.min(best, left.advance - p[1] + q[0]); } return best; }
function ring(map, polys) { const m = M.measureForSymbols(map), b = size(polys), row = M.inkRuns(polys, (b.y0 + b.y1) / 2), col = M.inkRuns(polys, (b.x0 + b.x1) / 2, 1); return { side: width(row[0]), top: width(col.at(-1)), stem: m.s, m }; }
// Đi qua một file TTF thật: đường cong bậc ba thành bậc hai, tọa độ làm tròn.
function throughFile(g) {
  const path = new opentype.Path(); svgpath(g.d).abs().round(0).iterate(([c, ...v]) => { if (c === 'M') path.moveTo(...v); if (c === 'L') path.lineTo(...v); if (c === 'C') path.curveTo(...v); if (c === 'Z') path.close(); });
  const font = new opentype.Font({ familyName: 'T', styleName: 'Regular', unitsPerEm: 1000, ascender: 900, descender: -200, glyphs: [new opentype.Glyph({ name: '.notdef', advanceWidth: 500, path: new opentype.Path() }), new opentype.Glyph({ name: 'x', unicode: 120, advanceWidth: Math.round(g.advance), path })] });
  return opentype.parse(font.toArrayBuffer()).charToGlyph('x').path.toPathData(3);
}
const make = map => { M.deriveComplexSymbols.trace = {}; const result = M.deriveComplexSymbols(map); return { ...result, polys: M.deriveComplexSymbols.trace }; };
const done = [], skip = [];

const kinds = { 'hẹp': K + 'Regular.ttf', 'hẹp nghiêng': K + 'Italic.ttf', 'hẹp rất đậm': W + 'impact.ttf', 'không chân': W + 'arial.ttf', 'không chân đậm': W + 'arialbd.ttf', 'không chân nghiêng': W + 'ariali.ttf', Black: W + 'ariblk.ttf',
  'siêu mảnh': U + 'SVN-Gilroy Thin.otf', 'hình học đậm': U + 'SVN-Gilroy Heavy.otf', 'thanh-đậm': W + 'times.ttf', 'thanh-đậm đậm': W + 'timesbd.ttf', 'có chân': W + 'georgia.ttf', 'có chân nghiêng': W + 'constani.ttf', 'đơn cách': W + 'consola.ttf', 'đơn cách có chân': W + 'courbd.ttf' };
for (const [kind, file] of Object.entries(kinds)) {
  if (!fs.existsSync(file)) { skip.push(kind); continue; }
  const { all, bare } = open(file), r = make(bare), at = c => r.glyphs.find(g => g.char === c), m = M.measureForSymbols(bare);
  assert.deepEqual(r.skipped, [], kind + ': phải dựng được cả & và @');
  for (const g of r.glyphs) {
    assert.ok(!/NaN|Infinity/.test(g.d), kind + ' ' + g.char + ': tọa độ hỏng');
    assert.equal(outlineDefects(g.d).total, 0, kind + ' ' + g.char + ': viền có lỗi ' + JSON.stringify(outlineDefects(g.d)).slice(0, 200));
    assert.ok((g.d.match(/[LC]/g) || []).length < 90, kind + ' ' + g.char + ': quá nhiều điểm neo');
    if (m.mono) assert.equal(g.advance, Math.round(m.mono), kind + ': font đơn cách giữ đúng bề rộng');
    // Khe với chữ thường gặp ít nhất 6 đơn vị; với chữ chân chéo (X, K, R) không chật hơn cặp chéo của chính font quá 3 đơn vị.
    if (!m.mono) for (const c of 'HEOSLnoetuXKR') for (const [a, b] of [[bare.get(c), g], [g, bare.get(c)]]) { const mine = gap(a, b), own = Math.min(...[...'KXR'].map(x => a === g ? gap(bare.get(x), b) : gap(a, bare.get(x)))); assert.ok(mine >= 6 || ('XKR'.includes(c) && mine >= own - 3), `${kind}: ${a.char}${b.char} khe ${mine.toFixed(1)}, cặp chéo của font ${own.toFixed(1)}`); }
  }
  // Nét đứng của & so với thân (bụng trái, lát 25% cao hoa).
  const bowl = width(M.inkRuns(r.polys['&'], .25 * m.T)[0]) / m.s; assert.ok(bowl > .74 && bowl < 1.03, `${kind}: nét & bằng ${bowl.toFixed(2)} thân`);
  const v = ring(bare, r.polys['@']); assert.ok(v.side / v.stem > .28 && v.side / v.stem < .86, `${kind}: vành @ bằng ${(v.side / v.stem).toFixed(2)} thân`);
  // Đưa vào Xưởng: điền ô trống, không đè nét có sẵn; nhận ra đúng hình mình dựng.
  assert.ok(['&', '@'].every(c => deriveSymbols(bare).some(g => g.char === c)), kind + ': bước dựng ký hiệu phải có & @');
  assert.ok(!deriveSymbols(all).some(g => '&@'.includes(g.char) && all.has(g.char)), kind + ': không được thay & @ có sẵn');
  const filed = new Map([...bare, ...r.glyphs.map(g => [g.char, { ...g, d: throughFile(g) }])]);
  for (const c of '&@') { assert.ok(M.isDerivedSymbol(c, filed), kind + ': phải nhận ra ' + c + ' do Xưởng dựng'); if (all.has(c)) assert.ok(!M.isDerivedSymbol(c, all), kind + ': ' + c + ' của nhà thiết kế không được coi là Xưởng dựng'); }
  // Khoét một khấc nhỏ là sửa tay: không được dựng đè.
  const amp = filed.get('&'), base = M.toPolygons(amp.d)[0], top = base.reduce((q, v) => v.Y > q.Y ? v : q), x = top.X / 16, y = top.Y / 16;
  assert.ok(!M.isDerivedSymbol('&', new Map([...filed, ['&', { ...amp, d: amp.d + ` M${x - 6} ${y - 1} L${x + 6} ${y - 1} L${x + 6} ${y + 6} L${x - 6} ${y + 6} Z` }]])), kind + ': & sửa tay không được coi là Xưởng dựng');
  done.push(kind);
}
// Cả family: nét tăng qua từng độ đậm; vành kiểu mảnh không đậm hơn 1.15 lần tỷ lệ của Regular.
for (const [name, files, regular] of [['Sử Việt Kiêu Hùng', ['Thin', 'ExtraLight', 'Light', 'Regular', 'Medium', 'SemiBold', 'Bold'].map(s => K + s + '.ttf'), 3], ['Segoe', ['segoeuil', 'segoeuisl', 'segoeui', 'seguisb', 'segoeuib', 'seguibl'].map(s => W + s + '.ttf'), 2]]) {
  if (!files.every(f => fs.existsSync(f))) { skip.push('family ' + name); continue; }
  const rows = files.map(f => { const { bare } = open(f), r = make(bare); assert.deepEqual(r.skipped, [], path.basename(f)); return ring(bare, r.polys['@']); }), base = rows[regular];
  rows.forEach((row, i) => { if (i) assert.ok(row.side > rows[i - 1].side && row.top > rows[i - 1].top, `${name}: vành @ phải dày dần (bậc ${i}: ${row.side.toFixed(1)}/${row.top.toFixed(1)})`); const rel = row.side / row.stem / (base.side / base.stem); assert.ok(rel <= 1.15, `${name}: vành bậc ${i} lệch ${rel.toFixed(2)} lần tỷ lệ Regular`); });
  done.push('family ' + name);
}
// Không đủ điều kiện thì bỏ qua và nói lý do, không trả hình xấu.
for (const [kind, file, want] of [['chỉ có chữ hoa', U + 'UTM Bebas.ttf', { '@': /chữ hoa/ }], ['viết tay', W + 'MISTRAL.TTF', { '&': /viết tay/, '@': /viết tay/ }]]) {
  if (!fs.existsSync(file)) { skip.push(kind); continue; }
  const r = make(open(file).bare); for (const [c, why] of Object.entries(want)) assert.match(r.skipped.find(x => x.char === c)?.reason || '', why, kind + ': phải bỏ qua ' + c);
  done.push('từ chối ' + kind);
}
assert.ok(make(new Map()).skipped.length === 2, 'bộ chữ trống phải có lý do');
console.log('PASS: & và @ —', done.join(', ') + (skip.length ? '. Bỏ qua (máy không có font): ' + skip.join(', ') : ''));
