"""Draw the two test images the spike uses: a picture for a question text and a drag-and-drop background."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)

cell = Image.new("RGB", (240, 140), "#FBF3D9")
d = ImageDraw.Draw(cell)
d.ellipse((10, 10, 230, 130), fill="#CDEFE8", outline="#263B52", width=4)
d.ellipse((90, 45, 150, 95), fill="#F86137", outline="#263B52", width=3)
cell.save(out / "cell.png")

bg = Image.new("RGB", (400, 260), "#FFFCF2")
d = ImageDraw.Draw(bg)
d.ellipse((20, 20, 380, 240), fill="#CDEFE8", outline="#263B52", width=4)
d.ellipse((160, 90, 240, 170), fill="#F4B02C", outline="#263B52", width=3)
d.rectangle((40, 110, 70, 140), outline="#263B52", width=3)
d.rectangle((300, 60, 330, 90), outline="#263B52", width=3)
bg.save(out / "dd-background.png")
print("wrote", out / "cell.png", out / "dd-background.png")
