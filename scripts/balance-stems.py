"""Cân nét đứng của một font TrueType: kéo nét trái, nét phải của mọi chữ về gần một độ dày chung của nhóm (hoa, thường, số).

  python scripts/balance-stems.py vào.ttf ra.ttf [--report] [--carve]     (--carve: kiểu mảnh, khoét đáy góc V W N v y)

Chỉ thêm hoặc bớt mực trong thân nét. Lòng chữ, đầu nét, dấu, khoảng trống hai bên giữ nguyên; bề ngang chữ đổi đúng bằng phần mực đổi.
Không ghi đè file vào: font gốc của người thiết kế luôn còn.
"""
import math, statistics, sys, unicodedata
from fontTools.ttLib import TTFont

# Tiêu chuẩn: H định nét chữ hoa, n định nét chữ thường, nét thẳng trong nhóm bằng nhau (Design With FontForge, Microsoft
# Character Design Standards). Các nguồn đó không ghi số; số dưới đây đo ngày 22/12/2026 trên Noto Sans, Source Code Pro,
# Bebas Neue (Google Fonts), đối chiếu Arial, Arial Narrow, Segoe UI, Calibri, Franklin Gothic, Impact:
#   nét thẳng E F I J L T B D K P R U / H = 1,00; nét cong O C Q / H = 1,00 (kiểu cạnh phẳng: Bebas, Impact) đến 1,08;
#   nét đứng M N / H = 0,92–1,00; nét xiên = 0,88–1,00; số / H = 0,93–1,03; hoa / thường = 1,03–1,08.
ROUND, UPRIGHT_MN, SLANT, FIGURE = (1, 1.08), (.92, 1), (.88, 1), (.93, 1.03)
clamp = lambda v, band: min(band[1], max(band[0], v))


def contours(glyph, table):
    xy, ends, flags = glyph.getCoordinates(table)
    out, start = [], 0
    for end in ends:
        out.append((start, end + 1)); start = end + 1
    return [tuple(p) for p in xy], flags, out


def flatten(points, on):
    n, full = len(points), []
    for i in range(n):
        a, b = points[i], points[(i + 1) % n]
        full.append((a, on[i]))
        if not on[i] and not on[(i + 1) % n]: full.append((((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), 1))
    first = next((i for i, p in enumerate(full) if p[1]), 0)
    full = full[first:] + full[:first] + [full[first]]
    out, i = [full[0][0]], 1
    while i < len(full):
        p, o = full[i]
        if o: out.append(p); i += 1; continue
        a, b = out[-1], full[i + 1][0]
        out += [((1 - t) ** 2 * a[0] + 2 * t * (1 - t) * p[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * t * (1 - t) * p[1] + t * t * b[1]) for t in (.125, .25, .375, .5, .625, .75, .875, 1)]
        i += 2
    return out


def runs(polys, y):
    edges = []
    for p in polys:
        for a, b in zip(p, p[1:] + p[:1]):
            if (a[1] <= y) != (b[1] <= y): edges.append((a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]), 1 if b[1] > a[1] else -1))
    edges.sort(); out, w, s = [], 0, 0
    for x, d in edges:
        if not w: s = x
        w += d
        if not w and x - s > .5: out.append((s, x))
    return out


def strips(polys, height, em):
    """Nét chạy suốt: các đoạn mực nối hàng này sang hàng kia, gần như cùng bề dày. Trả về (x giữa ở y=0, độ xiên, bề ngang, số hàng)."""
    rows = [height * (i + .37) / 60 for i in range(8, 53)]
    chains = []
    for index, y in enumerate(rows):
        for a, b in runs(polys, y):
            m, w = (a + b) / 2, b - a
            chain = next((c for c in chains if c[-1][0] == index - 1 and abs(c[-1][2] - m) < .012 * em and abs(c[-1][3] - w) < .008 * em), None)
            (chain.append if chain else lambda v: chains.append([v]))((index, y, m, w))
    lines = []
    for c in sorted(chains, key=len, reverse=True):
        if len(c) < 5: continue
        width = statistics.median(v[3] for v in c)
        for line in lines:       # nét bị thanh ngang cắt đôi (H, B, E): nối lại
            if abs(line['w'] - width) < .02 * em and statistics.median(abs(line['m'] + line['s'] * v[1] - v[2]) for v in c) < .012 * em:
                line['rows'] += c; break
        else:
            lines.append({'rows': list(c), 'w': width, 'm': 0, 's': 0}); line = lines[-1]
        ys, ms = [v[1] for v in line['rows']], [v[2] for v in line['rows']]
        y0, m0 = statistics.mean(ys), statistics.mean(ms)
        line['s'] = sum((y - y0) * (m - m0) for y, m in zip(ys, ms)) / sum((y - y0) ** 2 for y in ys)
        line['m'] = m0 - line['s'] * y0; line['w'] = statistics.median(v[3] for v in line['rows'])
    return sorted((l['m'], l['s'], l['w'], len(l['rows']) / len(rows)) for l in lines if len(l['rows']) >= .3 * len(rows))


def kind(char):
    if char in 'Đ': return 'hoa'
    if char in 'đ': return 'thường'
    base = unicodedata.normalize('NFD', char)[0]
    return 'hoa' if 'A' <= base <= 'Z' else 'thường' if 'a' <= base <= 'z' else 'số' if '0' <= base <= '9' else None


def read(font):
    table, em, names, out = font['glyf'], font['head'].unitsPerEm, {}, {}
    lean = math.tan(math.radians(-font['post'].italicAngle))      # bản nghiêng: dựng thẳng lại rồi mới đo
    for code, name in font.getBestCmap().items(): names.setdefault(name, chr(code))
    tall = {'hoa': 'H', 'thường': 'x', 'số': '1'}
    cmap = font.getBestCmap(); top = {k: table[cmap[ord(c)]].yMax for k, c in tall.items()}
    for name, char in names.items():
        group, glyph = kind(char), table[name]
        if not group or glyph.numberOfContours <= 0: continue
        xy, flags, parts = contours(glyph, table); height = top[group]
        xy = [(x - lean * y, y) for x, y in xy]
        # Thân: mọi mảnh chạm vùng giữa chân chữ và đỉnh chữ. Dấu nằm hẳn phía trên hoặc phía dưới thì chỉ dời theo.
        body = [p for p in parts if min(y for _, y in xy[p[0]:p[1]]) < .97 * height and max(y for _, y in xy[p[0]:p[1]]) > .03 * height]
        polys = [flatten(xy[a:b], [f & 1 for f in flags[a:b]]) for a, b in body]
        found = strips(polys, height, em)
        out[name] = dict(char=char, group=group, xy=xy, parts=parts, body=body, strips=found)
    return out


upright = lambda s: abs(s) < .06
def targets(glyphs):
    """Nét chuẩn từng nhóm: H cho chữ hoa, n cho chữ thường; nét cong và số theo tỷ lệ của chính font, kẹp trong khoảng chuẩn."""
    by = {g['char']: g for g in glyphs.values()}
    of = lambda chars: [w for c in chars if c in by for m, s, w, n in by[c]['strips'] if upright(s)]
    cap, low = statistics.mean(of('H')), statistics.mean(of('n'))
    return {'hoa': cap, 'thường': low, 'số': cap * clamp(statistics.median(of('0123456789') or [cap]) / cap, FIGURE),
            'cong hoa': cap * clamp(statistics.median(of('OCGQ') or [cap]) / cap, ROUND), 'cong thường': low * clamp(statistics.median(of('oce') or [low]) / low, ROUND)}


def aimed(g, slope, real, aim):
    """Bề dày (vuông góc với nét) mà nét này phải có."""
    t = aim[g['group']]
    if not upright(slope): return clamp(real, ((.82 if g['char'] in 'Ww' else SLANT[0]) * t, SLANT[1] * t))      # W chật bốn nét: nét giữa 0,82–0,9
    root = {'Đ': 'D', 'đ': 'd'}.get(g['char']) or unicodedata.normalize('NFD', g['char'])[0]
    if root in 'MN': return clamp(real, (UPRIGHT_MN[0] * t, UPRIGHT_MN[1] * t))
    if root in 'OCGQ': return aim['cong hoa']
    if root in 'oce': return aim['cong thường']
    return t


def misaligned(font):
    """Chữ hoa, chữ thường có đỉnh lệch vạch quá 2,5% (Y treo cao, p tụt thấp): [(chữ, đỉnh, vạch)]."""
    table, cmap = font['glyf'], font.getBestCmap(); out = []
    for chars, ref in ((FLAT_TOP + ROUND_TOP, 'H'), (LOW_FLAT + LOW_ROUND, 'x')):
        line = table[cmap[ord(ref)]].yMax
        out += [(c, table[cmap[ord(c)]].yMax, line) for c in chars if ord(c) in cmap and abs(table[cmap[ord(c)]].yMax - line) > .025 * line]
    return out


def uneven(font, slack=.08):
    """Nét lệch chuẩn quá mức cho phép: [(chữ, bề dày, bề dày chuẩn)]. Cổng phát hành gọi hàm này."""
    glyphs = read(font); aim = targets(glyphs); out = []
    for g in glyphs.values():
        for m, s, w, share in g['strips']:
            real = w / math.hypot(1, s)
            if real > 1.35 * aim[g['group']] or (not upright(s) and share < .5): continue
            want = aimed(g, s, real, aim)
            if abs(real / want - 1) > slack: out.append((g['char'], round(real), round(want)))
    return out


def root_of(char):
    return char if char in 'Đđ' else unicodedata.normalize('NFD', char)[0]


# Đỉnh và chân: chữ phẳng chạm đúng vạch, chữ tròn nhô 1% (Bebas Neue 1,1%; Noto Sans 1,4%; Source Code Pro 1,8%).
FLAT_TOP, ROUND_TOP = 'ABDĐEFHIJKLMNPRTUVWXYZ', 'OCGSQ02369' + '8'
LOW_FLAT, LOW_ROUND = 'xmnpqruvwyzg', 'aceos'
FLAT_BOTTOM, ROUND_BOTTOM = 'BDĐEHILPTVWXYZ' + 'xnruvwza' + '1247', 'OCGSUJ' + 'ceos' + '035689'
OVER = .01


def level(font, name_of, lean):
    """Đưa đỉnh, chân chữ về đúng vạch. Lệch cả chữ (Y, Q treo cao) thì dời cả chữ; lệch chút ở một đầu thì kéo đầu đó."""
    table, em = font['glyf'], font['head'].unitsPerEm
    box = lambda c: table[name_of[c]]
    cap, low = box('H').yMax, box('x').yMax
    shifts, notes = {}, []
    for c in dict.fromkeys(FLAT_TOP + ROUND_TOP + LOW_FLAT + LOW_ROUND + FLAT_BOTTOM + ROUND_BOTTOM):
        if c not in name_of: continue
        line = low if c in LOW_FLAT + LOW_ROUND else cap
        g = box(c)
        top = (line * (1 + (OVER if c in ROUND_TOP + LOW_ROUND else 0)) - g.yMax) if c in FLAT_TOP + ROUND_TOP + LOW_FLAT + LOW_ROUND else 0
        bottom = (-(OVER * line if c in ROUND_BOTTOM else 0) - g.yMin) if c in FLAT_BOTTOM + ROUND_BOTTOM else None
        whole = abs(top) > .02 * em and (bottom is None or abs(bottom - top) < .02 * em)
        if whole: shifts[c] = (top, top, True); notes.append(f'{c} dời {top:+.0f}')
        else:
            if abs(top) > .03 * em or abs(bottom or 0) > .03 * em: continue      # chân có gai, đuôi: hình riêng của chữ
            if max(abs(top), abs(bottom or 0)) >= 1: shifts[c] = (top, bottom or 0, False)
    dot = {}
    for c in 'Ạạ':
        if c in name_of:
            xy, _, parts = contours(box(c), table); dot[c == 'Ạ'] = min(min(y for _, y in xy[a:b]) for a, b in parts)
    for char, name in name_of.items():
        c = root_of(char); glyph = table[name]
        if c not in shifts or glyph.numberOfContours <= 0: continue
        top, bottom, whole = shifts[c]; line = low if c in LOW_FLAT + LOW_ROUND else cap
        own = max if char == c else None
        xy, _, parts = contours(glyph, table)
        for a, b in parts:
            ys = [y for _, y in xy[a:b]]
            below = max(ys) < .1 * line and '\u0323' in unicodedata.normalize('NFD', char)
            for i in range(a, b):
                x, y = xy[i]
                if below: d = dot.get(char.isupper(), min(ys)) - min(ys) if whole else 0
                else: d = bottom + (top - bottom) * min(1, max(0, (y / line - .25) / .5))
                glyph.coordinates[i] = (round(x + lean * d), round(y + d))
        glyph.recalcBounds(table)
    return notes


def wedges(polys, height, stem):
    """Kiểu mảnh: góc trong của V W N v y khép quá sớm nên đáy góc đặc mực. Mỗi góc: nối thẳng tiếp hai mép nét tới khi gặp nhau
    hoặc còn 1,25 nét mực. Trả về các hình nêm phải cắt đi."""
    step = height / 240; rows = [height * .01 + step * k + .13 for k in range(int(.98 * 240))]
    gaps = []                                   # khoảng trắng giữa hai nét, lần theo từng hàng
    for index, y in enumerate(rows):
        cells = runs(polys, y)
        for (a, b), (c, d) in zip(cells, cells[1:]):
            g = next((g for g in gaps if g[-1][0] == index - 1 and min(g[-1][3], c) - max(g[-1][2], b) > 0), None)
            (g.append if g else lambda v: gaps.append([v]))((index, y, b, c))
    out = []
    for g in gaps:
        if len(g) * step < 6 * stem: continue
        for ordered, way in ((g, 1), (g[::-1], -1)):
            end = ordered[-1][1]
            if min(end - rows[0], rows[-1] - end) < 1.5 * stem: continue          # hở ra ngoài: không phải góc
            part = [v for v in ordered if 1.2 * stem < abs(v[1] - end) < 6 * stem]
            if len(part) < 8: continue
            def line(k):
                y0, x0 = statistics.mean(v[1] for v in part), statistics.mean(v[k] for v in part)
                t = sum((v[1] - y0) * (v[k] - x0) for v in part) / sum((v[1] - y0) ** 2 for v in part)
                return lambda y: x0 + t * (y - y0)
            left, right = line(2), line(3)
            if right(end) - left(end) >= right(end - way * 3 * stem) - left(end - way * 3 * stem): continue     # hai mép phải chụm lại
            y = end
            while right(y) - left(y) > 2:
                mid, ahead = (left(y) + right(y)) / 2, y + way * 1.25 * stem
                if not any(a < mid < b for a, b in runs(polys, ahead)): break
                y += way
            if abs(y - end) < .5 * stem: continue
            start = end - way * 1.3 * stem
            out.append([(left(start), start), (left(y), y), (right(y), y), (right(start), start)])
    return out


def carve(font, name_of, aim, lean):
    import pathops
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    from fontTools.pens.reverseContourPen import ReverseContourPen
    table, done = font['glyf'], []
    signed = lambda p: sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(p, p[1:] + p[:1]))
    for char, name in name_of.items():
        if root_of(char) not in 'VWNvy': continue
        glyph, group = table[name], kind(char)
        if glyph.numberOfContours <= 0: continue
        top = table[name_of['H' if group == 'hoa' else 'x']].yMax
        xy, flags, parts = contours(glyph, table)
        flat = [flatten([(x - lean * y, y) for x, y in xy[a:b]], [f & 1 for f in flags[a:b]]) for a, b in parts]
        cuts = wedges([p for p in flat if min(y for _, y in p) < .5 * top < max(y for _, y in p)], top, aim[group])
        if not cuts: continue
        ink, knife = pathops.Path(), pathops.Path()
        glyph.draw(ink.getPen(), table)
        for cut in cuts:
            pen = knife.getPen(); pts = [(x + lean * y, y) for x, y in cut]
            pen.moveTo(pts[0]); [pen.lineTo(q) for q in pts[1:]]; pen.closePath()
        result = pathops.op(ink, knife, pathops.PathOp.DIFFERENCE, fix_winding=True)
        for flip in (False, True):
            pen = TTGlyphPen(None); result.draw(ReverseContourPen(pen) if flip else pen); made = pen.glyph(); made.recalcBounds(table)
            new, _, ends = contours(made, table)
            if signed(max((new[a:b] for a, b in ends), key=lambda q: abs(signed(q)))) * signed(max((xy[a:b] for a, b in parts), key=lambda q: abs(signed(q)))) > 0: break
        table[name] = made; done.append(char)
    return done


def balance(font, lean):
    glyphs = read(font); aim = targets(glyphs); table = font['glyf']; changed = []
    for name, g in glyphs.items():
        t, steps = aim[g['group']], []
        for m, s, w, share in g['strips']:
            real = w / math.hypot(1, s)
            # Chỗ hai nét nhập làm một (giữa x, đáy W) không phải bề dày của một nét.
            if real > 1.35 * aim[g['group']] or (not upright(s) and share < .5): continue
            want = aimed(g, s, real, aim) * math.hypot(1, s)
            if abs(want - w) > .8: steps.append((m, s, w, want - w))
        if not steps: continue
        def move(x, y):
            return x + sum(d * min(1, max(0, (x - (m + s * y - w / 2)) / w)) for m, s, w, d in steps)
        total, body, new = sum(d for *_, d in steps), {i for a, b in g['body'] for i in range(a, b)}, []
        for i, (x, y) in enumerate(g['xy']): new.append((round((move(x, y) if i in body else x + total / 2) + lean * y), y))
        glyph = table[name]
        for i, p in enumerate(new): glyph.coordinates[i] = p
        glyph.recalcBounds(table)
        if hasattr(glyph, 'program'): glyph.removeHinting()
        advance, _ = font['hmtx'][name]; font['hmtx'][name] = (round(advance + total), glyph.xMin)
        changed.append((g['char'], [(round(w), round(w + d)) for m, s, w, d in steps], round(total)))
    return glyphs, aim, changed


def main():
    source, output = sys.argv[1:3]
    assert source != output, 'không ghi đè font gốc'
    font = TTFont(source); lean = math.tan(math.radians(-font['post'].italicAngle))
    glyphs, aim, changed = balance(font, lean)
    for _ in range(3):
        if not uneven(font, .03): break
        balance(font, lean)
    name_of = {chr(code): name for code, name in font.getBestCmap().items() if kind(chr(code))}
    moved = level(font, name_of, lean)
    carved = carve(font, name_of, aim, lean) if '--carve' in sys.argv else []
    for _ in range(3):                      # khoét xong mới tách được nét giữa của W, N: cân thêm một lượt
        if not carved or not uneven(font, .03): break
        balance(font, lean)
    for name in name_of.values(): font['hmtx'][name] = (font['hmtx'][name][0], font['glyf'][name].xMin if font['glyf'][name].numberOfContours else 0)
    font.save(output)
    if moved: print('Canh hàng:', ', '.join(moved))
    if carved: print('Khoét góc:', ' '.join(c for c in carved if c.isascii()))
    print('Nét chung:', {k: round(v) for k, v in aim.items()}, '| đổi', len(changed), '/', len(glyphs), 'chữ')
    if '--report' in sys.argv:
        for char, steps, total in changed:
            if char.isascii() or char in 'ĐđƠơƯư': print(char, ' '.join(f'{a}→{b}' for a, b in steps), f'(bề ngang {total:+d})')


if __name__ == '__main__': main()
