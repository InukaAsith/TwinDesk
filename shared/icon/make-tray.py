# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Usage: python make-tray.py  -> tray / menu bar icons from the app icon's mark (teindesk-dark.png: a front
# window, a window behind it, one cursor where they overlap).
# Fluent, in the logo's blue and violet, for dark and light taskbars alike; every size
# drawn for itself (tray.ico: 16 to 64 px), never one scaled. macOS menu bar: the same; its plain one is a black template (macOS tints it).
# Needs Pillow.
import os
from PIL import Image, ImageDraw, ImageFilter

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.join(here, '..', '..')

# The mark in teindesk-dark.png's 1024 px coordinates.
FRONT = (152, 212, 632, 632)
BACK = (392, 352, 872, 772)
RADIUS = 44
CURSOR = [(443, 418), (443, 640), (497, 588), (532, 664), (572, 648), (538, 574), (610, 574)]
BOX = (140, 200, 884, 784)  # the mark's extent, with a little room for the strokes
SS = 8  # supersampling


def glyph(px, color, line):
    """The mark at px × px; line = stroke width in output pixels."""
    w, h = BOX[2] - BOX[0], BOX[3] - BOX[1]
    side = max(w, h)
    scale = (px * SS) / side
    ox = (side - w) / 2 - BOX[0]
    oy = (side - h) / 2 - BOX[1]
    T = lambda x, y: ((x + ox) * scale, (y + oy) * scale)
    R = lambda r: tuple(v for p in (T(r[0], r[1]), T(r[2], r[3])) for v in p)
    sw = max(1, round(line * SS))
    m = Image.new('L', (px * SS, px * SS), 0)
    d = ImageDraw.Draw(m)
    rad = RADIUS * scale
    d.rounded_rectangle(R(BACK), radius=rad, outline=255, width=sw)
    d.rounded_rectangle(R(FRONT), radius=rad, fill=0)  # the back window goes behind the front one
    d.rounded_rectangle(R(FRONT), radius=rad, outline=255, width=sw)
    # The cursor, with a gap around it so it reads over the outlines.
    pts = [T(x, y) for x, y in CURSOR]
    gap = Image.new('L', m.size, 0)
    ImageDraw.Draw(gap).polygon(pts, fill=255)
    gap = gap.filter(ImageFilter.MaxFilter(2 * sw + 1))
    m.paste(0, (0, 0), gap)
    d.polygon(pts, fill=255)
    m = m.resize((px, px), Image.LANCZOS)
    out = Image.new('RGBA', (px, px), color + (0,))
    out.putalpha(m)
    return out


def save(img, *parts):
    p = os.path.join(*parts)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    img.save(p)


def mix(a, b, u): return tuple(round(a[i] + (b[i] - a[i]) * u) for i in range(3))


def fluent(px, plain=None, connected=False):
    """The mark in colour (plain: in that one colour, the back window lighter) at px x px, on a 16-unit grid whose window edges fall on whole pixels."""
    n = px * SS
    u = n / 16
    snap = lambda v: round(v * px / 16) * SS
    front = (0, snap(1), snap(11), snap(10))
    back = (snap(5), snap(5), n, snap(15))
    r = 2.3 * u
    out = Image.new('RGBA', (n, n), (0, 0, 0, 0))

    def mask(box, grow=0):
        m = Image.new('L', (n, n), 0)
        ImageDraw.Draw(m).rounded_rectangle((box[0] - grow, box[1] - grow, box[2] + grow - 1, box[3] + grow - 1), radius=r + grow, fill=255)
        return m

    def window(box, c0, c1, bar):
        """A window: its gradient from the top left, a darker title bar, as the mark's."""
        w, h = box[2] - box[0], box[3] - box[1]
        g = Image.new('RGBA', (n, n))
        d = ImageDraw.Draw(g)
        for i in range(w + h):
            d.line((box[0] + i, box[1], box[0] + i - h, box[1] + h), fill=mix(c0, c1, i / (w + h)) + (255,), width=2)
        top = Image.new('RGBA', (n, n), (0, 0, 0, 0))
        ImageDraw.Draw(top).rectangle((box[0], box[1], box[2], box[1] + snap(2.5)), fill=(0, 0, 0, bar))
        return Image.alpha_composite(g, top)

    out.paste(window(back, (0x9c, 0x5c, 0xff), (0x92, 0x44, 0xf2), 48), (0, 0), mask(back))
    out.paste((0, 0, 0, 0), (0, 0), mask(front, max(SS, round(0.8 * u))))  # a gap, so the two read apart
    out.paste(window(front, (0x46, 0xa2, 0xff), (0x2a, 0x74, 0xff), 38), (0, 0), mask(front))
    d = ImageDraw.Draw(out)
    if px >= 32:  # its three buttons, where there's room for them
        for i, c in enumerate(((0xff, 0x5f, 0x57), (0xfe, 0xbc, 0x2e), (0x28, 0xc8, 0x40))):
            cx, cy, k = (1.9 + i * 1.5) * u, front[1] + snap(2.5) / 2, 0.5 * u
            d.ellipse((cx - k, cy - k, cx + k, cy + k), fill=c + (255,))
    if px >= 40:  # the Windows window's: minimise, maximise, close
        y, k, lw = back[1] + snap(2.5) / 2, 0.42 * u, max(1, round(0.3 * u))
        for i, x in enumerate((12.1, 13.45, 14.8)):
            x *= u
            if i == 0: d.line((x - k, y, x + k, y), fill=(255, 255, 255, 255), width=lw)
            elif i == 1: d.rectangle((x - k, y - k, x + k, y + k), outline=(255, 255, 255, 255), width=lw)
            else:
                d.line((x - k, y - k, x + k, y + k), fill=(255, 255, 255, 255), width=lw)
                d.line((x - k, y + k, x + k, y - k), fill=(255, 255, 255, 255), width=lw)
    # The cursor, white with a dark edge: it reads on both windows and on any taskbar.
    arrow = [(0, 0), (0, 21), (5.2, 16.2), (8.6, 24), (12.2, 22.4), (8.9, 14.8), (15.6, 14.8)]
    k = 0.37 * u
    pts = [(5.5 * u + x * k, 3.6 * u + y * k) for x, y in arrow]  # its middle in the icon's, where the windows meet
    m = Image.new('L', (n, n), 0)
    ImageDraw.Draw(m).polygon(pts, fill=255)
    edge = m.filter(ImageFilter.MaxFilter(2 * round(0.55 * u) + 1)) if px < 48 else m.filter(ImageFilter.MaxFilter(2 * round(0.45 * u) + 1))
    if plain:
        a = Image.new('L', (n, n), 0)
        a.paste(140, (0, 0), mask(back))
        a.paste(0, (0, 0), mask(front, max(SS, round(0.8 * u))))
        a.paste(255, (0, 0), mask(front))
        a.paste(0, (0, 0), edge)
        a.paste(255, (0, 0), m)
        out = Image.new('RGBA', (n, n), plain + (255,))
        out.putalpha(a)
    else:
        out.paste((0x1b, 0x17, 0x40, 255), (0, 0), edge)
        out.paste((255, 255, 255, 255), (0, 0), m)
    if connected:  # Windows: a green dot with a dark rim, clear on either taskbar
        d = ImageDraw.Draw(out)
        d.ellipse((10 * u, 10 * u, n - 1, n - 1), fill=(0x1b, 0x17, 0x40, 255))
        d.ellipse((11 * u, 11 * u, 15 * u - 1, 15 * u - 1), fill=(0x22, 0xc5, 0x5e, 255))
    return out.resize((px, px), Image.LANCZOS)


WHITE, BLACK = (255, 255, 255), (0, 0, 0)
win = os.path.join(root, 'windows', 'assets')
lin = os.path.join(root, 'linux', 'assets')
sizes = (16, 20, 24, 28, 32, 40, 48, 64)
# General > Appearance > Tray icon: in colour, or plain (white, black on a light taskbar).
looks = {}
for name, c in (('tray', None), ('tray-white', WHITE), ('tray-black', BLACK)):
    looks[name] = {n: fluent(n, c) for n in sizes}
    looks[name + '-connected'] = {n: fluent(n, c, connected=True) for n in sizes}
arts = looks['tray']
for name, a in looks.items():
    a[64].save(os.path.join(win, name + '.ico'), sizes=[(n, n) for n in sizes], append_images=[a[n] for n in sizes[:-1]])
# Linux panels: 24 px and @2x.
save(arts[24], lin, 'tray.png')
save(arts[48], lin, 'tray@2x.png')
save(looks['tray-white'][24], lin, 'tray-plain.png')
save(looks['tray-white'][48], lin, 'tray-plain@2x.png')
# macOS menu bar: the same in colour, 18 pt and @2x.
mac = os.path.join(root, 'mac', 'assets')
save(fluent(18), mac, 'tray.png')
save(fluent(36), mac, 'tray@2x.png')
# Its plain one: a template, 18 pt and @2x (for the Mac app: mac/assets/trayTemplate*.png).
save(glyph(18, BLACK, 1.5), here, 'trayTemplate.png')
save(glyph(36, BLACK, 2.6), here, 'trayTemplate@2x.png')

if os.environ.get('PREVIEW'):  # a picture of every size, on a dark and a light taskbar
    prev = Image.new('RGBA', (1420, 420), (32, 32, 36, 255))
    prev.paste((238, 240, 244, 255), (0, 210, 1420, 420))
    for row in (0, 210):
        x = 10
        for n in (16, 20, 24, 32, 48):
            prev.alpha_composite(arts[n], (x, row + 10))
            big = arts[n].resize((n * (128 // n),) * 2, Image.NEAREST)
            prev.alpha_composite(big, (x, row + 70))
            x += big.size[0] + 30
        prev.alpha_composite(arts[64].resize((190, 190), Image.LANCZOS), (x, row + 10))
        x += 210
        for n in (16, 24, 32):
            p = looks['tray-black' if row else 'tray-white'][n]
            prev.alpha_composite(p, (x, row + 10))
            prev.alpha_composite(p.resize((n * (128 // n),) * 2, Image.NEAREST), (x, row + 70))
            x += 140
    prev.save(os.environ['PREVIEW'])
print('done')
