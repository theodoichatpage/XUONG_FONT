// Tờ duyệt bằng mắt của một file font: đủ 146 chữ Việt, chuỗi dễ lỗi, thang cỡ chữ và hai dòng sát nhau.
// Dựng trên đúng file sẽ phát hành. Chạy: node scripts/proof-font.cjs <font.ttf> <ảnh.png>
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas'), fs = require('node:fs'), path = require('node:path');
function proofFont(file, output) {
  const family = 'proof-' + path.basename(file).replace(/\W/g, '') + '-' + Date.now();
  if (!GlobalFonts.register(fs.readFileSync(file), family)) throw new Error('Không nạp được font: ' + file);
  const W = 1500, canvas = createCanvas(W, 2140), c = canvas.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, W, canvas.height);
  let y = 0;
  const note = text => { y += 30; c.font = '15px Arial'; c.fillStyle = '#a33'; c.fillText(text, 24, y); c.fillStyle = '#111'; y += 6; };
  const row = (text, size, leading = 1.25) => { c.font = size + 'px "' + family + '"'; let line = ''; const words = text.split(' ');
    const flush = () => { y += size * leading; c.fillText(line, 24, y); line = ''; };
    for (const w of words) { if (line && c.measureText(line + ' ' + w).width > W - 48) flush(); line += (line ? ' ' : '') + w; } if (line) flush(); };
  note(path.basename(file) + ' · Chữ thường có dấu');
  const tones = ['', '\u0300', '\u0301', '\u0309', '\u0303', '\u0323'], set = v => [...v].map(b => tones.map(t => (b + t).normalize('NFC')).join('')).join(' ');
  row(set('aăâeêioôơuưy') + ' đ', 50); note('Chữ hoa có dấu'); row(set('AĂÂEÊIOÔƠUƯY') + ' Đ', 50, 1.35);
  note('Chữ cái, số, dấu câu'); row('ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 .,:;!?“”‘’()-–/%&@₫', 50);
  note('Chuỗi dễ va dấu, râu, kerning'); row('Bất đồng Vì Kỳ Tù ƯT ƠT ưt ơt ƯƠNG ương Dĩ Chí Vĩ Tuổi đã buồn Hãy cố chờ KHỞI NGHĨA TRƯỜNG SƠN NGUYỄN HUỆ', 58);
  note('Hai dòng sát nhau (dấu trên và nặng dưới)'); row('Nhật ký của những người lặng lẽ', 58, 1.1); row('ẤM ÁP NGÀY XUÂN Ở HUẾ', 58, 1.15);
  note('Thang cỡ chữ'); for (const s of [12, 14, 18, 24, 34, 48]) row('Đường về quê hương đẹp tựa bức tranh thủy mặc, gió thổi nhẹ qua hàng tre xanh.', s);
  const cut = createCanvas(W, Math.min(canvas.height, Math.ceil(y + 40))); cut.getContext('2d').drawImage(canvas, 0, 0);
  fs.writeFileSync(output, cut.toBuffer('image/png'));
}
module.exports = { proofFont };
if (require.main === module) { const [, , file, output] = process.argv; if (!file || !output) { console.error('Cách dùng: node scripts/proof-font.cjs <font.ttf> <ảnh.png>'); process.exit(2); } proofFont(file, output); console.log('Đã dựng', output); }
