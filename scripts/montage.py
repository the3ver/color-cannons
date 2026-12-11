"""Glue proof frames into one grid PNG: montage.py <out.png> <columns> <frame.png>... (label = file stem)."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

out, cols, frames = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
images = [Image.open(f).convert('RGB') for f in frames]
w, h = images[0].size
scale = 0.5
tw, th = int(w * scale), int(h * scale)
rows = (len(images) + cols - 1) // cols
sheet = Image.new('RGB', (cols * tw, rows * th), 'white')
draw = ImageDraw.Draw(sheet)
for i, (img, f) in enumerate(zip(images, frames)):
    x, y = (i % cols) * tw, (i // cols) * th
    sheet.paste(img.resize((tw, th)), (x, y))
    draw.rectangle([x, y, x + tw - 1, y + th - 1], outline='#3b3355', width=2)
    draw.text((x + 8, y + 6), Path(f).stem, fill='#3b3355')
sheet.save(out)
print(f'montage {out}: {len(images)} frames')
