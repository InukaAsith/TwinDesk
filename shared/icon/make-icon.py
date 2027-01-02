# TeinDesk — Copyright (C) 2026 TeinDesk contributors. GPL-3.0, see LICENSE.
# Usage: python make-icon.py [out_dir]  → TeinDesk app icons, light and dark (needs Pillow); without out_dir, also
# every app's own copy of them (place()).
# The mark: a blue macOS window in front of a violet Windows window, and one cursor where they overlap, on a
# near-black tile (dark) or a pale one (light). Five looks (General > Appearance > Logo): TwinDesk's own, glass/
# and flat/ (make-mark.js), in the apps and on the taskbar without a tile; first/, the first glass one, of 3.6.4, on its tile; classic/, before them: frosted windows on a blue-violet tile or a black one.
import base64
import importlib.util
import io
import os
import re
import sys
from PIL import Image, ImageChops, ImageDraw, ImageFilter

out = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))
SS = 4; S = 1024 * SS; k = SS


def P(*v): return [round(x * k) for x in v]
def hexc(h, a=255): return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5)) + (a,)
def solid(c): return Image.new('RGBA', (S, S), c)


def rounded(box, r):
    m = Image.new('L', (S, S), 0)
    ImageDraw.Draw(m).rounded_rectangle(P(*box), radius=round(r * k), fill=255)
    return m


def paint(im, mask, col):
    layer = solid(col)
    layer.putalpha(mask.point(lambda v: v * col[3] // 255))
    return Image.alpha_composite(im, layer)


def diag():
    """0 at the top-left corner, 255 at the bottom-right."""
    g = Image.linear_gradient('L').resize((S, S))
    return ImageChops.add(g.point(lambda v: v // 2), g.rotate(90).point(lambda v: (255 - v) // 2))


def gradient(stops):
    t = diag(); lut = []
    for i in range(256):
        x = i / 255
        for (a, ca), (b, cb) in zip(stops, stops[1:]):
            if x <= b:
                u = (x - a) / (b - a)
                lut.append(tuple(round(ca[j] + (cb[j] - ca[j]) * u) for j in range(3))); break
    chans = [t.point([lut[i][c] for i in range(256)]) for c in range(3)]
    return Image.merge('RGBA', chans + [Image.new('L', (S, S), 255)])


def glass(im, box, r, tint):
    m = rounded(box, r)
    backdrop = im.filter(ImageFilter.GaussianBlur(26 * k))       # before our own shadow
    sh = Image.new('L', (S, S), 0)
    ImageDraw.Draw(sh).rounded_rectangle(P(box[0], box[1] + 22, box[2], box[3] + 30), radius=r * k, fill=55)
    im = paint(im, sh.filter(ImageFilter.GaussianBlur(28 * k)), (20, 10, 70, 255))
    im = Image.composite(backdrop, im, m)
    im = paint(im, m, tint)
    sheen = Image.new('L', (S, S), 0)
    ImageDraw.Draw(sheen).ellipse(P(box[0] - 80, box[1] - 260, box[2] + 80, box[1] + 150), fill=110)
    im = paint(im, ImageChops.multiply(sheen.filter(ImageFilter.GaussianBlur(40 * k)), m), (255, 255, 255, 255))
    ring = ImageChops.subtract(m, rounded((box[0] + 6, box[1] + 6, box[2] - 6, box[3] - 6), r - 6))
    im = paint(im, ImageChops.multiply(ring, diag().point(lambda v: 255 - int(v * 0.75))), (255, 255, 255, 255))
    return im, m


def pane(im, box, r, stops, bar, clear):
    """A window of flat coloured glass (Apple's Liquid Glass): an even colour, `clear` of it what's behind, softened;
    a lighter title bar; the light on its edge, brightest at two opposite corners, and a little of it inside."""
    m = rounded(box, r)
    behind = im.filter(ImageFilter.GaussianBlur(9 * k))  # before our own shadow
    sh = Image.new('L', (S, S), 0)
    ImageDraw.Draw(sh).rounded_rectangle(P(box[0], box[1] + 18, box[2], box[3] + 24), radius=r * k, fill=105)
    im = paint(im, sh.filter(ImageFilter.GaussianBlur(24 * k)), (14, 8, 54, 255))
    w, h = (box[2] - box[0]) * k, (box[3] - box[1]) * k
    down = Image.linear_gradient('L').resize((w, h))
    chans = [down.point([round(stops[0][c] + (stops[1][c] - stops[0][c]) * i / 255) for i in range(256)]) for c in range(3)]
    face = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    face.paste(Image.merge('RGBA', chans + [Image.new('L', (w, h), 255)]), (box[0] * k, box[1] * k))
    behind = ImageChops.lighter(behind, face.point(lambda v: v * 3 // 4))  # a black tile behind it doesn't dull it
    behind.putalpha(255)
    im = Image.composite(Image.blend(face, behind, clear), im, m)
    top = Image.new('L', (S, S), 0)
    ImageDraw.Draw(top).rectangle(P(box[0], box[1], box[2], box[1] + 104), fill=255)
    im = paint(im, ImageChops.multiply(top, m), (255, 255, 255, bar))
    light = Image.new('L', (S, S), 0)  # along the diagonal of the window itself: bright, faint, bright
    a = ImageChops.add(down.point(lambda v: v // 2), Image.linear_gradient('L').rotate(90).transpose(Image.FLIP_LEFT_RIGHT).resize((w, h)).point(lambda v: v // 2))
    light.paste(a.point(lambda v: 60 + round(195 * (abs(v - 127.5) / 127.5) ** 1.4)), (box[0] * k, box[1] * k))
    inner = ImageChops.subtract(m, rounded((box[0] + 20, box[1] + 20, box[2] - 20, box[3] - 20), r - 18).filter(ImageFilter.GaussianBlur(9 * k)))
    im = paint(im, ImageChops.multiply(ImageChops.multiply(inner, light), m).point(lambda v: v * 95 // 255), (255, 255, 255, 255))
    ring = ImageChops.subtract(m, rounded((box[0] + 6, box[1] + 6, box[2] - 6, box[3] - 6), r - 6))
    return paint(im, ImageChops.multiply(ring, light), (255, 255, 255, 255))


def tile(dark):
    return gradient([(0, hexc('#26262c')), (1, hexc('#030304'))] if dark else [(0, hexc('#ffffff')), (1, hexc('#dfe3f1'))])


def mark(n, name='mark.png'):
    """The mark alone, n px, with nothing behind it."""
    return Image.open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name)).convert('RGBA').resize((n, n), Image.LANCZOS)


def icon(dark=False, look='', wide=0.74):
    if look == 'flat':
        im = tile(dark); n = round(S * wide)
        im.alpha_composite(mark(n, 'mark-flat.png'), ((S - n) // 2,) * 2)
        return im
    if look in ('', 'glass'):  # `wide`: the mark's part of the tile
        im = tile(dark); n = round(S * wide * 21 / 16.8); e = max(0, (n - S) // 2)  # mark-tile.png: the same mark, room around it for its shadow
        im.alpha_composite(mark(n, 'mark-glass-tile.png' if look else 'mark-tile.png').crop((e, e, n - e, n - e)), (max(0, (S - n) // 2),) * 2)
        return im
    if look == 'first':
        im = tile(dark)
        B = (392, 352, 872, 772)
        im = pane(im, B, 64, (hexc('#a878ff'), hexc('#a052f8')), 62, 0.1)
        buttons(ImageDraw.Draw(im), B, (255, 255, 255, 255), 11)
        A = (152, 212, 632, 632)
        im = pane(im, A, 64, (hexc('#5cc0ff'), hexc('#3385ff')), 74, 0.34)
        return finish(im, A)
    # Blue -> violet tile with soft cyan and pink light for the glass to blur. The dark
    # version is a plain black tile with smoked glass.
    if dark:
        im = gradient([(0, hexc('#26262c')), (1, hexc('#030304'))])
        glows = ()
    else:
        im = gradient([(0, hexc('#5ad1ff')), (0.5, hexc('#5b6cff')), (1, hexc('#a855f7'))])
        glows = (((560, 120, 980, 540), '#ff9ad5', 200), ((40, 560, 460, 980), '#7cf7e4', 170))
    for box, col, a in glows:
        blob = Image.new('L', (S, S), 0)
        ImageDraw.Draw(blob).ellipse(P(*box), fill=a)
        im = paint(im, blob.filter(ImageFilter.GaussianBlur(70 * k)), hexc(col))

    # Windows window, behind on the right.
    B = (392, 352, 872, 772)
    im, _ = glass(im, B, 64, (200, 210, 235, 70) if dark else (225, 240, 255, 105))
    buttons(ImageDraw.Draw(im), B, (255, 255, 255, 210) if dark else hexc('#1b1740', 200), 9)

    # macOS window in front, on the left.
    A = (152, 212, 632, 632)
    im, _ = glass(im, A, 64, (255, 255, 255, 95) if dark else (255, 255, 255, 130))
    return finish(im, A)


def buttons(d, B, g, line):
    """The Windows window's: minimise, maximise, close."""
    w = round(line * k); y = B[1] + 52
    d.line(P(B[2] - 190, y, B[2] - 160, y), fill=g, width=w)
    d.rectangle(P(B[2] - 128, y - 15, B[2] - 98, y + 15), outline=g, width=w)
    d.line(P(B[2] - 66, y - 15, B[2] - 36, y + 15), fill=g, width=w)
    d.line(P(B[2] - 66, y + 15, B[2] - 36, y - 15), fill=g, width=w)


def finish(im, A):
    """The macOS window's three buttons, and the cursor over both."""
    d = ImageDraw.Draw(im)
    for i, c in enumerate(('#ff5f57', '#febc2e', '#28c840')):
        cx, cy = A[0] + 58 + i * 52, A[1] + 52
        d.ellipse(P(cx - 17, cy - 17, cx + 17, cy + 17), fill=hexc(c))

    # The cursor, where the two windows overlap.
    u, ox, oy = 10, 446, 420
    arrow = [(0, 0), (0, 21), (5.2, 16.2), (8.6, 24), (12.2, 22.4), (8.9, 14.8), (15.6, 14.8)]
    pts = [(round((ox + x * u) * k), round((oy + y * u) * k)) for x, y in arrow]
    sh = Image.new('L', (S, S), 0)
    ImageDraw.Draw(sh).polygon([(x + 6 * k, y + 14 * k) for x, y in pts], fill=140)
    im = paint(im, sh.filter(ImageFilter.GaussianBlur(12 * k)), (20, 10, 60, 255))
    d = ImageDraw.Draw(im)
    d.polygon(pts, fill=(255, 255, 255, 255))
    d.line(pts + pts[:2], fill=hexc('#1b1740'), width=round(12 * k), joint='curve')
    return im


def framed(im, full):
    o = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    if full:
        o.paste(im, (0, 0), rounded((0, 0, 1023, 1023), 224))
        return o.resize((1024, 1024), Image.LANCZOS)
    sh = Image.new('L', (S, S), 0)
    a, b, r = 80, 944, 194  # the Dock's box: a little more than Apple's 824 of 1024
    ImageDraw.Draw(sh).rounded_rectangle(P(a, a + 12, b, b + 12), radius=r * k, fill=110)
    o = paint(o, sh.filter(ImageFilter.GaussianBlur(14 * k)), (0, 0, 0, 255))
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    layer.paste(im.resize(((b - a) * k,) * 2, Image.LANCZOS), (a * k, a * k))
    o.paste(layer, (0, 0), rounded((a, a, b, b), r))
    return o.resize((1024, 1024), Image.LANCZOS)


def make(out, look):
    os.makedirs(out, exist_ok=True)
    for name, dark in (('teindesk', False), ('teindesk-dark', True)):
        art = icon(dark, look)
        full, mac = framed(art, True), framed(art, False)
        full.save(os.path.join(out, f'{name}.png'))
        mac.save(os.path.join(out, f'{name}-mac.png'))
        if look: continue
        full.save(os.path.join(out, f'{name}.ico'),
                  sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
        mac.save(os.path.join(out, f'{name}.icns'))
        for n in (16, 32, 48, 64, 128, 256, 512):
            full.resize((n, n), Image.LANCZOS).save(os.path.join(out, f'{name}-{n}.png'))


def ico(path, ims): ims[-1].save(path, sizes=[i.size for i in ims], append_images=ims[:-1])


def windows_icons(root):
    """window.ico, the taskbar's: the mark without a box, the smallest sizes the tray's (make-tray.py), drawn for each of them.
    icon.ico, the program's own (a pinned taskbar button, Start, the desktop): the same, without a box."""
    spec = importlib.util.spec_from_file_location('tray', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'make-tray.py'))
    tray = importlib.util.module_from_spec(spec); spec.loader.exec_module(tray)
    small = {n: tray.fluent(n) if n < 24 else mark(n) for n in (16, 20, 24, 30, 32, 36, 40, 48, 64, 96, 256)}
    ico(os.path.join(root, 'windows', 'assets', 'window.ico'), list(small.values()))
    ico(os.path.join(root, 'windows', 'installer', 'icon.ico'), list(small.values()))


LOOKS = (('own', ''), ('glass', 'glass/'), ('flat', 'flat/'), ('first', 'first/'), ('classic', 'classic/'))


def place(out):
    """Each app's own sizes, from the 1024 px masters."""
    root = os.path.join(out, '..', '..')
    art = {n: Image.open(os.path.join(out, *n.split('/')) + '.png').convert('RGBA') for n in (
        'mark', 'mark-glass', 'mark-flat', 'teindesk', 'teindesk-dark', 'teindesk-mac', 'teindesk-dark-mac',
        *(f'{look}/teindesk{x}' for look in ('glass', 'flat', 'first', 'classic') for x in ('', '-dark', '-mac', '-dark-mac')))}

    def put(name, n, *path, **kw):
        art[name].resize((n, n), Image.LANCZOS).save(os.path.join(root, *path), **kw)

    for app in ('linux', 'windows', 'mac'):
        for i in (1, 2, 3, 4):
            put('mark', 60 * i, app, 'assets', f'sidebar-icon@{i}x.png', optimize=True)
        # The window's (the Dock's) with another logo picked: General > Appearance > Logo (shared/look.js).
        m = '-mac' if app == 'mac' else ''
        for logo, d in LOOKS:
            if logo in ('own', 'glass', 'flat') and not m:  # without a box (own: window.ico, icon.png); Dark and Light: on that one
                if logo != 'own': put('mark-' + logo, 256, app, 'assets', f'logo-{logo}.png', optimize=True)
                for x, t in (('-dark', 'teindesk-dark'), ('-light', 'teindesk')): put(d + t, 256, app, 'assets', f'logo-{logo}{x}.png', optimize=True)
                continue
            put(d + 'teindesk-dark' + m, 512 if m else 256, app, 'assets', f'logo-{logo}.png', optimize=True)
            put(d + 'teindesk' + m, 512 if m else 256, app, 'assets', f'logo-{logo}-light.png', optimize=True)
    put('mark', 288, 'shared', 'logo-own.webp', quality=92, method=6)
    put('mark-glass', 288, 'shared', 'logo-glass.webp', quality=92, method=6)
    put('mark-flat', 288, 'shared', 'logo-flat.webp', quality=92, method=6)
    for logo, d in LOOKS[:3]:
        for x, t in (('-dark', 'teindesk-dark'), ('-light', 'teindesk')): put(d + t, 288, 'shared', f'logo-{logo}{x}.webp', quality=92, method=6)
    for logo, d in LOOKS[3:]:
        put(d + 'teindesk-dark', 288, 'shared', f'logo-{logo}.webp', quality=92, method=6)  # the pages'
        put(d + 'teindesk', 288, 'shared', f'logo-{logo}-light.webp', quality=92, method=6)
    boot = io.BytesIO(); art['mark'].resize((236, 236), Image.LANCZOS).save(boot, 'webp', quality=88, method=6)
    css = os.path.join(root, 'shared', 'ui/boot.css')  # the start screen
    with open(css, encoding='utf-8') as f: text = f.read()
    with open(css, 'w', encoding='utf-8', newline='\n') as f: f.write(re.sub(r'(data:image/webp;base64,)[^"]*', lambda m: m[1] + base64.b64encode(boot.getvalue()).decode(), text))
    put('mark', 512, 'linux', 'assets', 'icon.png')
    put('mark', 256, 'windows', 'assets', 'icon.png')
    put('mark', 512, 'windows', 'installer', 'icon.png')
    windows_icons(root)
    put('mark', 256, '.github', 'assets', 'icon.png')
    put('mark', 512, 'web', 'icon.png')
    put('teindesk-dark', 180, 'web', 'touch-icon.png')
    # Microsoft Store tiles: the icon, on nothing.
    plate = (0, 0, 0, 0)
    for name, w, h, n in (('Square150x150Logo', 150, 150, 150), ('Square44x44Logo', 44, 44, 44), ('StoreLogo', 50, 50, 50), ('Wide310x150Logo', 310, 150, 120)):
        t = Image.new('RGBA', (w, h), plate)
        t.alpha_composite(art['mark'].resize((n, n), Image.LANCZOS), ((w - n) // 2, (h - n) // 2))
        t.save(os.path.join(root, 'windows', 'installer', 'appx', name + '.png'))
    # Phones and TVs.
    res = ('android', 'app', 'src', 'main', 'res')
    for d, n in (('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)):
        put('teindesk-dark', n, *res, f'mipmap-{d}', 'ic_launcher.png')
    put('mark', 512, *res, 'drawable-nodpi', 'twindesk_logo.png')
    tv = ('android-tv', 'app', 'src', 'main', 'res')
    put('mark', 240, *tv, 'drawable-nodpi', 'twindesk_logo.png')
    put('teindesk-dark', 96, *tv, 'mipmap-xhdpi', 'ic_launcher.png')
    banner(os.path.join(root, *tv, 'drawable-xhdpi', 'banner.png'))
    layer(os.path.join(root, *tv, 'drawable-nodpi', 'ic_launcher_fg.png'), 216, 'mark-tile.png')
    ios = os.path.join(root, 'ios', 'TwinDesk', 'Assets.xcassets')
    for logo in (*(l for l, _ in LOOKS), 'classic-light'):  # the phones' pickers: General > App icon
        light = logo.endswith('-light'); look = logo.split('-')[0]; end = '' if logo == 'own' else '_' + logo.replace('-', '_'); name = ''.join(p.capitalize() for p in logo.split('-'))
        if logo in ('own', 'glass', 'flat'): layer(os.path.join(root, *res, 'drawable-nodpi', f'ic_launcher_fg{end}.png'), 432, {'own': 'mark-tile.png', 'glass': 'mark-glass-tile.png', 'flat': 'mark-flat.png'}[logo])
        else: whole(icon(not light, look)).save(os.path.join(root, *res, 'drawable-nodpi', f'ic_launcher_fg{end}.png'), optimize=True)
        square = icon(not light, '' if logo == 'own' else look).resize((1024, 1024), Image.LANCZOS).convert('RGB')  # iOS rounds it itself
        app = 'AppIcon' + ('' if logo == 'own' else name)
        write(os.path.join(ios, app + '.appiconset'), square, 'icon-1024.png', '"idiom" : "universal", "platform" : "ios", "size" : "1024x1024"')
        write(os.path.join(ios, 'Icon' + name + '.imageset'), square.resize((240, 240), Image.LANCZOS), 'icon.png', '"idiom" : "universal"')
    art['mark'].save(os.path.join(ios, 'Mark.imageset', 'mark.png'), optimize=True)


def layer(path, n, name):
    """A launcher's front layer, 108 dp: the mark in the 66 that always show, with room around it in a round one."""
    fg = Image.new('RGBA', (n, n), (0, 0, 0, 0)); w = round(n * (0.44 if name == 'mark-flat.png' else 0.563))
    fg.alpha_composite(mark(w, name), ((n - w) // 2,) * 2)
    fg.save(path, optimize=True)


def whole(im, n=432, w=244):
    """A tile as a launcher's front layer: in the part every shape shows, its edges carried on to the 108 dp."""
    im = im.convert('RGB').resize((w, w), Image.LANCZOS); o = (n - w) // 2; out = Image.new('RGB', (n, n))
    for x, y, box, size in ((0, 0, (0, 0, 1, 1), (o, o)), (o + w, 0, (w - 1, 0, w, 1), (o, o)), (0, o + w, (0, w - 1, 1, w), (o, o)), (o + w, o + w, (w - 1, w - 1, w, w), (o, o)),
                            (o, 0, (0, 0, w, 1), (w, o)), (o, o + w, (0, w - 1, w, w), (w, o)), (0, o, (0, 0, 1, w), (o, w)), (o + w, o, (w - 1, 0, w, w), (o, w))):
        out.paste(im.crop(box).resize(size), (x, y))
    out.paste(im, (o, o))
    return out


def write(dir, im, name, what):
    os.makedirs(dir, exist_ok=True)
    im.save(os.path.join(dir, name), optimize=True)
    with open(os.path.join(dir, 'Contents.json'), 'w', newline='\n') as f:
        f.write('{\n  "images" : [ { "filename" : "%s", %s } ],\n  "info" : { "author" : "xcode", "version" : 1 }\n}\n' % (name, what))


def banner(path):
    """Android TV's home row: the mark and the name, the words from the banner there (white on any ground)."""
    im = tile(True).resize((640, 360), Image.LANCZOS)
    im.alpha_composite(mark(315, 'mark-tile.png'), (30, 22))
    im.alpha_composite(Image.open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'banner-words.png')).convert('RGBA'), (0, 0))
    im.convert('RGB').save(path)


if __name__ == '__main__':
    make(out, '')
    for look in ('glass', 'flat', 'first', 'classic'): make(os.path.join(out, look), look)
    if len(sys.argv) < 2:
        place(out)
    print('wrote', out)
