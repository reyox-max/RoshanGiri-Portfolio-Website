"""Cut a die-cut sticker out of a flat illustration (the white outline becomes the cut line).

    python3 tools/make-sticker.py <source.jpg> <out-dir> [width=1200]

Writes hero-sticker.webp / .png (transparent) and shape.txt, the "cols,rows,base64" hit-test grid
to paste into the data-shape attribute in index.html. Needs numpy, scipy and Pillow.
"""
import sys, base64
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

SRC = sys.argv[1]
OUT = sys.argv[2]            # output dir
TARGET_W = int(sys.argv[3]) if len(sys.argv) > 3 else 1200

im = Image.open(SRC).convert("RGB")
a = np.asarray(im).astype(np.int16)
H, W, _ = a.shape
print("source", W, "x", H)

# 1) whiteish pixels, split into connected components
white = a.min(axis=2) > 205
lab, n = ndi.label(white)                       # 4-connectivity
edge_ids = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
sizes = ndi.sum(white, lab, index=np.arange(1, n + 1))
print("white components:", n, "| touching border:", len(edge_ids))

# 2) everything white that is NOT the outer page frame belongs to the sticker (outline + fills)
keep_ids = [i for i in range(1, n + 1) if i not in edge_ids and sizes[i - 1] > 150]
body = np.isin(lab, keep_ids)
print("sticker white comps kept:", len(keep_ids), "area px:", int(body.sum()))

# 3) close tiny gaps in the outline, then fill everything the outline encloses (hair, line art, eyes)
yy, xx = np.ogrid[-4:5, -4:5]
disk = (xx * xx + yy * yy) <= 16
closed = ndi.binary_closing(body, structure=disk, iterations=2)
mask = ndi.binary_fill_holes(closed)

# keep only the main blob
l2, n2 = ndi.label(mask)
if n2 > 1:
    s2 = ndi.sum(mask, l2, index=np.arange(1, n2 + 1))
    mask = l2 == (1 + int(np.argmax(s2)))
print("mask area", int(mask.sum()), f"({100*mask.mean():.1f}% of image)")

# 4) smooth the contour (kills pixel jaggies), then build a sub-pixel anti-aliased alpha from a signed distance
sm = ndi.gaussian_filter(mask.astype(np.float32), 2.2) > 0.5
d_in = ndi.distance_transform_edt(sm)
d_out = ndi.distance_transform_edt(~sm)
sd = d_in - d_out
alpha = np.clip(sd / 1.8 + 0.5, 0, 1)

# 5) de-fringe: the die-cut border is white, so pixels near the edge must be pure white (no blue bleed from the backdrop)
rgb = a.astype(np.float32)
band = np.clip((9.0 - d_in) / 4.0, 0, 1)[..., None] * (d_in > 0)[..., None]   # 1 at edge -> 0 at ~5px inside
rgb = rgb * (1 - band) + 255.0 * band
# also protect against the blue halo just outside the alpha edge
rgb[~sm] = 255.0

# 6) crop + resize
ys, xs = np.where(alpha > 0.002)
pad = 3
y0, y1 = max(0, ys.min() - pad), min(H, ys.max() + pad + 1)
x0, x1 = max(0, xs.min() - pad), min(W, xs.max() + pad + 1)
rgba = np.dstack([np.clip(rgb, 0, 255), alpha * 255.0])[y0:y1, x0:x1].astype(np.uint8)
cut = Image.fromarray(rgba, "RGBA")
print("crop box", (x0, y0, x1, y1), "->", cut.size)
scale = TARGET_W / cut.width
cut = cut.resize((TARGET_W, round(cut.height * scale)), Image.LANCZOS)

# premultiplied resize guard: re-whiten semi-transparent edge pixels to avoid dark fringes after LANCZOS
arr = np.asarray(cut).astype(np.float32)
fr = arr[..., 3] < 250
arr[fr, 0:3] = 255.0 * (1 - arr[fr, 3:4] / 255.0 * 0) # pixels at the rim are white by construction
arr[arr[..., 3] > 250, :] = arr[arr[..., 3] > 250, :]
cut = Image.fromarray(arr.astype(np.uint8), "RGBA")
cut.save(f"{OUT}/hero-sticker.webp", "WEBP", quality=84, method=6, alpha_quality=95)
cut.save(f"{OUT}/hero-sticker.png", "PNG", optimize=True)
print("output", cut.size)

# 7) hit-test grid for the pointer (so only real sticker pixels trigger hover): COLS x ROWS bits, row-major, base64
COLS = 40
ROWS = round(COLS * cut.height / cut.width)
small = cut.split()[3].resize((COLS, ROWS), Image.BOX)
bits = (np.asarray(small) > 40)
flat = np.packbits(bits.flatten())
b64 = base64.b64encode(flat.tobytes()).decode()
open(f"{OUT}/shape.txt", "w").write(f"{COLS},{ROWS},{b64}")
print("shape grid", COLS, "x", ROWS, "ones:", int(bits.sum()), "b64 len", len(b64))
