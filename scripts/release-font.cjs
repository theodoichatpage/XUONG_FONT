// Đóng gói và duyệt một bộ font để giao: npm run release -- <thư mục nguồn> <thư mục ra> [--base Regular.ttf] [--family "Tên"] [--version 1.100] [--legal legal.json] [--allow-missing "&@"]
// Đóng gói từng file (không đổi hình chữ), duyệt bảng font, duyệt nét so với kiểu gốc, dựng tờ duyệt bằng mắt, ghi release-report.json.
// File không đạt nằm trong thư mục con NHAP, không lẫn với file giao. Sau đó chạy scripts/release-check.py trên thư mục ra.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), esbuild = require('esbuild'), opentype = require('opentype.js');
const { finishFont, readNames, parseSfnt } = require('../src/finish-font'), { proofFont } = require('./proof-font.cjs');
const args = process.argv.slice(2), option = name => { const i = args.indexOf('--' + name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const basePath = option('base'), family = option('family'), version = option('version'), legalPath = option('legal'), allowMissing = option('allow-missing') || '', [input, output] = args;
if (!input || !output) { console.error('Cách dùng: npm run release -- <thư mục nguồn> <thư mục ra> [--base Regular.ttf] [--family "Tên"] [--version 1.100] [--legal legal.json] [--allow-missing "&@"]'); process.exit(2); }
if (path.resolve(input) === path.resolve(output)) { console.error('Thư mục ra phải khác thư mục nguồn.'); process.exit(2); }
// Ký tự người mua font tiêu đề chắc chắn gõ tới; thiếu thì máy hiện bằng font khác ngay giữa mẫu thiết kế.
const SALE = [...'0123456789.,:;!?"\'()[]/\\&@#%*+-=–—…“”‘’₫$'];
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xuong-release-'));
const load = (name, file) => { const out = path.join(temp, name + '.cjs'); esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', file)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' }); return require(out); };
const parse = b => opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
(async () => {
  const { assessFont } = load('quality', 'site/font-quality.js'), { releaseBlockers } = load('release', 'site/release-check.js'), { compareStyle, measureStyle, missingParts } = load('even', 'site/style-evenness.js');
  const files = fs.readdirSync(input).filter(f => /\.ttf$/i.test(f)), legal = legalPath && JSON.parse(fs.readFileSync(legalPath, 'utf8'));
  const base = basePath && measureStyle(parse(fs.readFileSync(basePath))), report = [];
  // Thông số dòng chung cho cả bộ: cao nhất/thấp nhất trong các file.
  const raw = files.map(f => fs.readFileSync(path.join(input, f))), fonts = raw.map(parse), ascent = Math.max(...fonts.map(f => f.ascender)), descent = Math.min(...fonts.map(f => f.descender));
  fs.mkdirSync(path.join(output, 'Duyet'), { recursive: true });
  const written = new Set();
  for (const [i, file] of files.entries()) {
    const bytes = finishFont(raw[i], { ascent, descent, ...(family && { family }), ...(version && { version }), ...(legal && { legal }) }), names = readNames(parseSfnt(bytes).get('name')), name = names[6] + '.ttf';
    const evenness = base ? compareStyle(base, parse(bytes), { from: 400, to: parse(bytes).tables.os2.usWeightClass }) : null, result = await assessFont({ name, blob: new Blob([bytes]), quality: { evenness: evenness?.problems } }), blockers = releaseBlockers(result);
    const final = parse(bytes), missing = SALE.filter(c => !(final.charToGlyph(c).path?.commands.length)), refused = missing.filter(c => !allowMissing.includes(c));
    if (refused.length) blockers.push('Thiếu ký tự khi bán: ' + refused.join(' ') + ' (dựng thêm, hoặc chấp nhận bằng --allow-missing)');
    const partial = missingParts(final); if (partial.length) blockers.push('Ký tự thiếu bộ phận: ' + partial.join(' '));
    if (written.has(name.toLowerCase())) throw new Error('Hai file ra trùng tên ' + name + ' (nguồn ' + file + '): kiểm lại tên kiểu trong file nguồn.');
    written.add(name.toLowerCase());
    const folder = blockers.length ? path.join(output, 'NHAP') : output; fs.mkdirSync(folder, { recursive: true });
    // Lượt chạy trước xếp file này sang bên kia (giao/NHAP): bỏ bản cũ để không giao nhầm.
    fs.rmSync(path.join(blockers.length ? output : path.join(output, 'NHAP'), name), { force: true });
    fs.writeFileSync(path.join(folder, name), bytes); proofFont(path.join(folder, name), path.join(output, 'Duyet', names[6] + '.png'));
    report.push({ file: name, source: file, released: !blockers.length, blockers, warnings: result.counts.warning, missing: missing.join(' '), evenness: evenness && +evenness.uneven.toFixed(2) });
    console.log(blockers.length ? 'NHÁP ' : 'ĐẠT  ', name, evenness ? 'độ lệch nét so với gốc ×' + evenness.uneven.toFixed(2) : '', '· cảnh báo', result.counts.warning, blockers.length ? '· ' + blockers.join(' | ') : '');
  }
  fs.writeFileSync(path.join(output, 'Duyet', 'release-report.json'), JSON.stringify({ time: new Date().toISOString(), base: basePath || null, files: report }, null, 2));
  console.log(report.filter(r => r.released).length + '/' + report.length, 'file đạt. Xem tờ duyệt trong', path.join(output, 'Duyet'), 'rồi chạy scripts/release-check.py.');
  process.exitCode = report.every(r => r.released) ? 0 : 1;
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => fs.rmSync(temp, { recursive: true, force: true }));
