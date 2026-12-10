#!/usr/bin/env python3
"""Generate client/src/icons/prtsGlyphs.ts by tracing curated Arknights PRTS domain icons with potrace."""

from __future__ import annotations

import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from PIL import Image

SRC = Path(os.environ.get('PRTS_ICONS_DIR', '/Users/miaopasi/Desktop/prts-icons/all'))
OUT = Path(__file__).resolve().parent.parent / 'src' / 'icons' / 'prtsGlyphs.ts'

# key -> (filename, mode, crop_box, pad_ratio)
SPECS: dict[str, tuple[str, str, tuple[int, int, int, int] | None, float]] = {
    # === 9 Primary Navigation ===
    'dashboard':        ('图标_预选阵容.png', 'white', None, 0.015),
    'automation':       ('图标_记录修复.png', 'black_crisp', None, 0.015),
    'combat':           ('图标_战斗.png', 'white_noshadow', None, 0.015),
    'roguelike':        ('图标_集成战略.png', 'white', (0, 0, 45, 43), 0.015),
    'training':         ('精英_2_大图.png', 'white_noshadow', None, 0.015),
    'tools':            ('图标_机械零件_白.png', 'white', None, 0.015),
    'logs':             ('图标_主题曲.png', 'white', (0, 0, 45, 43), 0.015),
    'statistics':       ('图标_卫戍协议_终端.png', 'white', (0, 0, 45, 43), 0.015),
    'config':           ('图标_寻访参数模型_白.png', 'white', None, 0.015),

    # === Arknights Domain & Feature Icons ===
    'mastery':          ('专精_3_角标.png', 'white', None, 0.04),
    'operator_dossier': ('档案A.png', 'white', None, 0.015),
    'store_cart':       ('图标_商店兑换.png', 'black_crisp', None, 0.015),
    'annihilation':     ('图标_剿灭击溃.png', 'white', None, 0.015),
    'credit':           ('图标_信用_白.png', 'white', None, 0.015),
    'sanity':           ('图标_理智.png', 'white_noshadow', None, 0.015),
    'protocol':         ('图标_行动协议_白.png', 'white', None, 0.015),
    'target':           ('次生预案_营建策略_先遣部队.png', 'white', None, 0.015),
    'star':             ('星级_0_黑.png', 'black_tight', None, 0.02),
    'star_filled':      ('星级_0.png', 'white_noshadow', None, 0.015),
    'crown':            ('图标_高级凭证_白.png', 'white', None, 0.015),
    'compass':          ('集成战略_选项_vision.png', 'white', None, 0.015),
    'package_box':      ('生息演算_统筹系统_精耕细作策略升级.png', 'white', None, 0.015),
    'package_open':     ('图标_光荣之路.png', 'alpha', None, 0.015),
    'gift':             ('图标_希望_白.png', 'white', None, 0.015),
    'users':            ('次生预案_营建策略_场地改造I.png', 'white', None, 0.015),
    'building':         ('次生预案_营建策略_岗哨图纸.png', 'white', None, 0.015),
    'shield_check':     ('集成战略_选项_shield.png', 'white', None, 0.015),
}


def extract_mask(fname: str, mode: str, crop_box: tuple[int, int, int, int] | None) -> Image.Image:
    im = Image.open(SRC / fname).convert('RGBA')
    if crop_box:
        w, h = im.size
        im = im.crop((crop_box[0], crop_box[1], min(w, crop_box[2]), min(h, crop_box[3])))
    w, h = im.size
    px = im.load()
    mask = Image.new('L', (w, h), 0)
    mpx = mask.load()

    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            lum = int(0.299 * r + 0.587 * g + 0.114 * b)
            if mode == 'white_noshadow':
                if lum >= 150:
                    mpx[x, y] = int(a * min(1.0, (lum - 140) / 75.0))
            elif mode == 'white':
                if lum >= 100 and a >= 45:
                    mpx[x, y] = a
            elif mode == 'black_tight':
                if lum <= 90 and a >= 165:
                    mpx[x, y] = 255
            elif mode == 'black_crisp':
                if lum <= 140 and a >= 120:
                    mpx[x, y] = a
            elif mode == 'alpha':
                if a >= 45:
                    mpx[x, y] = a

    bbox = mask.getbbox()
    if bbox:
        mask = mask.crop(bbox)
    return mask


def trace_to_path(mask: Image.Image, pad_ratio: float) -> str:
    target = 512
    pad = int(round(target * pad_ratio))
    avail = target - pad * 2
    mw, mh = mask.size
    scale = min(avail / mw, avail / mh)
    nw, nh = max(1, int(round(mw * scale))), max(1, int(round(mh * scale)))
    resized = mask.resize((nw, nh), Image.Resampling.BICUBIC)
    canvas = Image.new('L', (target, target), 0)
    canvas.paste(resized, ((target - nw) // 2, (target - nh) // 2))
    bw = canvas.point(lambda p: 0 if p >= 118 else 255, mode='1')

    with tempfile.NamedTemporaryFile(suffix='.pbm', delete=False) as f_in:
        pbm_path = f_in.name
        bw.save(pbm_path)
    svg_path = pbm_path + '.svg'
    try:
        subprocess.run(
            [
                'potrace',
                pbm_path,
                '-s',
                '--flat',
                '--width', '256pt',
                '--height', '256pt',
                '--turdsize', '12',
                '--alphamax', '0.55',
                '--opttolerance', '0.25',
                '-o', svg_path,
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        svg = Path(svg_path).read_text(encoding='utf-8')
    finally:
        for p in (pbm_path, svg_path):
            if os.path.exists(p):
                os.remove(p)

    match = re.search(r'<path d="([^"]+)"', svg)
    if not match:
        return ''
    return re.sub(r'\s+', ' ', match.group(1)).strip()


def main() -> int:
    if not SRC.is_dir():
        print(f'Missing PRTS icons directory: {SRC}', file=sys.stderr)
        return 1

    lines = [
        '// Generated by client/scripts/generate-prts-glyphs.py. Do not edit by hand.',
        '//',
        '// Curated monochrome Arknights PRTS navigation & domain vector glyphs.',
        '// Every glyph shares one 256x256 frame using potrace coordinates',
        '// (transform="translate(0 256) scale(0.05 -0.05)") and fills via currentColor.',
        '',
        'export const PRTS_GLYPH_VIEW_BOX = \'0 0 256 256\'',
        'export const PRTS_GLYPH_TRANSFORM = \'translate(0 256) scale(0.05 -0.05)\'',
        '',
        'export interface PrtsGlyph {',
        '  readonly name: string',
        '  readonly path: string',
        '}',
        '',
    ]

    empty: list[str] = []
    for key, (fname, mode, crop_box, pad_ratio) in SPECS.items():
        mask = extract_mask(fname, mode, crop_box)
        d = trace_to_path(mask, pad_ratio)
        if not d:
            empty.append(key)
        lines.append(f"export const {key}: PrtsGlyph = {{ name: '{key}', path: '{d}' }}")

    if empty:
        print(f'ERROR: Empty traced glyphs: {empty}', file=sys.stderr)
        return 1

    OUT.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(f'Generated {len(SPECS)} PRTS domain glyphs -> {OUT} ({OUT.stat().st_size // 1024} KB)')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
