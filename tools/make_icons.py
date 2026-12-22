#!/usr/bin/env python3
"""Generate Deal Wrider icons: price tag outline + red Wrider scanner.
    pip install Pillow && python3 tools/make_icons.py
"""
import os
from PIL import Image, ImageDraw, ImageFilter

def make(s):
    S = s * 8
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=(8, 8, 12, 255))
    d.rounded_rectangle([S*0.16, S*0.16, S*0.84, S*0.84], radius=S*0.10,
                        outline=(120, 125, 140, 255), width=max(2, int(S*0.03)))
    d.ellipse([S*0.24, S*0.24, S*0.34, S*0.34], fill=(120, 125, 140, 255))
    d.rounded_rectangle([S*0.14, S*0.44, S*0.86, S*0.58], radius=S*0.07, fill=(20, 4, 6, 255))
    n = 9; x0, x1 = S*0.18, S*0.82; seg = (x1 - x0) / n
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0)); gd = ImageDraw.Draw(glow)
    for i in range(n):
        t = 1 - abs(i - (n - 1) / 2) / ((n - 1) / 2)
        col = (int(90 + 165*t), int(8 + 30*t), int(12 + 26*t), 255)
        sx0 = x0 + i*seg + seg*0.12; sx1 = x0 + (i+1)*seg - seg*0.12
        d.rounded_rectangle([sx0, S*0.475, sx1, S*0.545], radius=S*0.03, fill=col)
        gd.rounded_rectangle([sx0, S*0.46, sx1, S*0.56], radius=S*0.05,
                             fill=(255, 30, 40, int(120*t)))
    im = Image.alpha_composite(im, glow.filter(ImageFilter.GaussianBlur(S*0.045)))
    return im.resize((s, s), Image.LANCZOS)

if __name__ == "__main__":
    out = os.path.join(os.path.dirname(__file__), "..", "icons")
    os.makedirs(out, exist_ok=True)
    for size in (16, 32, 48, 128):
        make(size).save(os.path.join(out, f"icon{size}.png"))
    print("icons written to", os.path.normpath(out))
