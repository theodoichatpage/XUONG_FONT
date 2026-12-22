"""Cổng phát hành bằng công cụ chuẩn nghề, chạy trên đúng file sẽ giao.
  uv run --python 3.12 --with "fontbakery[googlefonts]" --with opentype-sanitizer --with uharfbuzz scripts/release-check.py <thư mục hoặc file .ttf>...
OTS (bộ lọc font của Chrome/Firefox), HarfBuzz (chữ dựng sẵn và chữ gõ rời phải ra cùng glyph), FontBakery universal (cả family),
độ đều nét và canh hàng (scripts/balance-stems.py).
Thoát mã 1 khi còn lỗi. Lỗi được bỏ qua phải nằm trong ALLOW kèm lý do."""
import collections, glob, importlib, json, os, subprocess, sys, tempfile, unicodedata as u
ALLOW = {
    'opentype/STAT/ital_axis': 'STAT chỉ cần cho font biến thiên; family tĩnh gom kiểu bằng tên ID 16/17.',
    'typoascender_exceeds_Agrave': 'Chỉ là khuyến nghị của trình duyệt.',
}
os.environ['PYTHONUTF8'] = '1'
sys.stdout.reconfigure(encoding='utf8')
import ots, uharfbuzz as hb
from fontTools.ttLib import TTFont
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
V, T = 'aăâeêioôơuưyAĂÂEÊIOÔƠUƯY', ['', '\u0300', '\u0301', '\u0309', '\u0303', '\u0323']
CHARS = [c for c in dict.fromkeys(u.normalize('NFC', v + t) for v in V for t in T) if len(u.normalize('NFD', c)) > 1]
def shape(font, text, features=None):
    b = hb.Buffer(); b.add_str(text); b.guess_segment_properties(); b.language = 'vi'; hb.shape(font, b, features or {})
    return [(g.codepoint, p.x_advance, p.x_offset, p.y_offset) for g, p in zip(b.glyph_infos, b.glyph_positions)]
files = sorted(f for a in sys.argv[1:] for f in (glob.glob(os.path.join(a, '**', '*.ttf'), recursive=True) if os.path.isdir(a) else [a]))
if not files: sys.exit(__doc__)
bad = 0
for path in files:
    r = ots.sanitize(path, capture_output=True); font = hb.Font(hb.Face(hb.Blob.from_file_path(path))); wrong = []
    for c in CHARS:
        ready, d = shape(font, c), u.normalize('NFD', c)
        forms = {d} | ({d[0] + d[2] + d[1], u.normalize('NFC', d[:2]) + d[2]} if len(d) == 3 else set())
        if ready[0][0] == 0 or any(u.normalize('NFC', f) == c and shape(font, f) != ready for f in forms): wrong.append(c)
    ok = r.returncode == 0 and not wrong; bad += not ok
    print(('ĐẠT ' if ok else 'LỖI ') + os.path.basename(path), '· OTS', 'đạt' if r.returncode == 0 else (r.stderr or b'').decode(errors='replace')[:200], '· NFC/NFD', f'{len(CHARS) - len(wrong)}/{len(CHARS)}', ' '.join(wrong[:12]))
# Độ đều nét và canh hàng: so với tiêu chuẩn tuyệt đối (H, n), không so với bản gốc, vì bản gốc cũng có thể lệch.
stems = importlib.import_module('balance-stems')
for path in files:
    f = TTFont(path); u8, off = stems.uneven(f), stems.misaligned(f); ok = not u8 and not off; bad += not ok
    print(('ĐẠT ' if ok else 'LỖI ') + os.path.basename(path), '· nét lệch chuẩn quá 8%:', len(u8), ' '.join(f'{c}{a}/{w}' for c, a, w in u8[:10]), '· lệch hàng:', ' '.join(f'{c}{t}/{l}' for c, t, l in off) or '0')
out = os.path.join(tempfile.mkdtemp(), 'fb.json')
run = subprocess.run([sys.executable, '-m', 'fontbakery', 'check-universal', '--skip-network', '-n', '-C', '-q', '-J', '3', '--json', out, *files], capture_output=True)
if not os.path.exists(out): sys.exit('FontBakery không chạy được: ' + run.stderr.decode(errors='replace')[-400:])
found = collections.defaultdict(list)
for section in json.load(open(out, encoding='utf8'))['sections']:
    for check in section['checks']:
        if check['result'] not in ('FAIL', 'ERROR', 'FATAL', 'WARN'): continue
        key = check['key'][1] if isinstance(check['key'], list) else check['key']; name = str(key).replace('<FontBakeryCheck:', '').rstrip('>')
        text = next((l['message']['message'] if isinstance(l['message'], dict) else str(l['message']) for l in check['logs'] if l['status'] == check['result']), '')
        found[(check['result'], name)].append(' '.join(text.split())[:200])
for (level, name), texts in sorted(found.items()):
    allowed = ALLOW.get(name); fail = level != 'WARN' and not allowed; bad += fail
    print('LỖI ' if fail else 'BỎ QUA' if level != 'WARN' else 'Nhắc ', f'FontBakery {name} ({len(texts)} file)', '· ' + (allowed or texts[0]))
print('KẾT LUẬN:', 'CHƯA ĐẠT, còn %d lỗi' % bad if bad else f'ĐẠT cổng phát hành, {len(files)} file')
sys.exit(1 if bad else 0)
