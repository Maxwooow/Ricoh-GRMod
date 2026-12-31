# SPDX-License-Identifier: GPL-2.0-only
"""The letters of the Modern theme's badge of Cross Processing (icon 58): prints CROSS_LETTERS of core/src/fw/theme/neutral-icons.ts.

Development tool, not part of the program (needs Pillow and numpy). The theme's other look badges are Inter Medium 13 px ("Retro") and, for
Simplified Chinese, Noto Sans CJK SC Bold 16 px: found by drawing "Retro" and 留银冲洗 again and comparing. Both fonts are under
the SIL Open Font License. Each value is how much of a pixel the letters cover (the theme's colour times its opacity).

    python3 tools/theme/cross_badge.py INTER-MEDIUM.otf NOTOSANSCJK-BOLD.ttc
"""
import base64
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

SS = 16


def letters(text, font, index, size, x, baseline, width, height=40):
    im = Image.new('L', (width * SS, height * SS))
    ImageDraw.Draw(im).text((x * SS, baseline * SS), text, fill=255, font=ImageFont.truetype(font, size * SS, index=index), anchor='ls')
    c = np.asarray(im, float).reshape(height, SS, width, SS).mean((1, 3)) / 255
    a = np.where(c > 0.02, np.round(255 * c), 0).astype(np.uint8)
    y, x = np.nonzero(a)
    return x.min(), y.min(), a[y.min():y.max() + 1, x.min():x.max() + 1]


for name, args in (('latin', ('Cross', sys.argv[1], 0, 13, 9.5, 24.75, 80)), ('chinese', ('正负逆冲', sys.argv[2], 2, 16, 5.25, 27.5, 80))):
    x, y, a = letters(*args)
    print(f"  {name}: {{ x: {x}, y: {y}, w: {a.shape[1]}, h: {a.shape[0]}, ink: '{base64.b64encode(a.tobytes()).decode()}' }},")
