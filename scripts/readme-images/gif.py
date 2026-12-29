"""Joins the frames that capture.mjs took into one small GIF (needs Pillow)."""

import json
import sys
from pathlib import Path

from PIL import Image

folder, target = Path(sys.argv[1]), Path(sys.argv[2])
info = json.loads((folder / "list.json").read_text(encoding="utf-8"))
shots = info["frames"]
WIDTH = 840  # frames are taken at 2x; scaled down here for smooth text
size = (WIDTH, 360)

images, times = [], []
for index, shot in enumerate(shots):
    image = Image.open(shot["file"]).convert("RGB").resize(size, Image.Resampling.LANCZOS)
    if index == info["result"]:
        duration = 2600  # time to read the result
    elif index == info["result"] - 1:
        duration = 700
    else:
        duration = max(60, shots[index + 1]["at"] - shot["at"])
    # An unchanged screen only makes the frame before it stay longer.
    if images and image.tobytes() == images[-1].tobytes():
        times[-1] += duration
        continue
    images.append(image)
    times.append(duration)

# One palette for all frames, or the colours flicker.
sheet = Image.new("RGB", (size[0], size[1] * len(images)))
for index, image in enumerate(images):
    sheet.paste(image, (0, size[1] * index))
palette = sheet.quantize(colors=128, dither=Image.Dither.NONE)
indexed = [image.quantize(palette=palette, dither=Image.Dither.NONE) for image in images]
indexed[0].save(target, save_all=True, append_images=indexed[1:], duration=times, loop=0, optimize=True, disposal=1)
print(f"{target.name}: {len(images)} frames, {sum(times) / 1000:.1f} s, {target.stat().st_size / 1024:.0f} KB")
