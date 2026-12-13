"""Glue proof frames into one grid PNG: montage.py [--scale S] <out.png> <columns> <frame.png>... (label = file stem)."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

args = sys.argv[1:]
scale = 0.5
if len(args) >= 2 and args[0] == '--scale':
    scale = float(args[1])
    args = args[2:]

out, cols, frames = args[0], int(args[1]), args[2:]
images = [Image.open(f).convert('RGB') for f in frames]
w, h = images[0].size
tw, th = int(round(w * scale)), int(round(h * scale))
rows = (len(images) + cols - 1) // cols
sheet = Image.new('RGB', (cols * tw, rows * th), 'white')
draw = ImageDraw.Draw(sheet)
for i, (img, f) in enumerate(zip(images, frames)):
    x, y = (i % cols) * tw, (i // cols) * th
    tile = img if (tw, th) == (w, h) else img.resize((tw, th))
    sheet.paste(tile, (x, y))
    draw.rectangle([x, y, x + tw - 1, y + th - 1], outline='#3b3355', width=2)
    draw.text((x + 8, y + 6), Path(f).stem, fill='#3b3355')
sheet.save(out)
print(f'montage {out}: {len(images)} frames ({tw}x{th} tiles)')
