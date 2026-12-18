#!/usr/bin/env python3
"""
Converts a hypsometric-tint relief image (green lowlands -> tan -> brown peaks, light -> dark blue sea)
into raw TerriFront map data: <out>.tiles.bin (uint16 LE), <out>.types.json, <out>-preview.png.
Then run:  node --experimental-strip-types scripts/encode-raw-map.ts <out> <out>.map

usage: terrain-image-to-raw.py <image> <out-prefix> [size=768] [crop=x0,y0,x1,y1]
"""
import sys, json
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

src, out = sys.argv[1], sys.argv[2]
size = int(sys.argv[3]) if len(sys.argv) > 3 else 768
img = Image.open(src).convert("RGB")
if len(sys.argv) > 4:
    img = img.crop(tuple(int(v) for v in sys.argv[4].split(",")))
a = np.asarray(img).astype(np.float32)
r, g, b = a[..., 0], a[..., 1], a[..., 2]
lum = (r + g + b) / 3

# 1. land / water. Dark coast outlines count as land.
water = (b - r > 30) & (b > g - 14)
water &= ~((lum < 85) & (b - r < 70))

# 2. depth band from the red channel (lighter = shallower), elevation band from green-minus-red
WATER_EDGES = [37, 50, 67, 85, 125]          # r below edge -> deeper; 6 bands, 0 = shallowest ... 5 = deepest
def water_band(rv):
    band = np.zeros(rv.shape, np.int8)
    for i, e in enumerate(sorted(WATER_EDGES, reverse=True)):
        band[rv < e] = i + 1
    return band
LAND_EDGES = [56, 38, 18, 2, -10]             # g-r below edge -> higher
def land_band(gr):
    band = np.zeros(gr.shape, np.int8)
    for i, e in enumerate(LAND_EDGES):
        band[gr < e] = i + 1
    return band

# 3. downscale: mask by area average, class values by masked average of a smoothed feature
def box(arr):
    return np.asarray(Image.fromarray(arr.astype(np.float32), "F").resize((size, size), Image.BOX))
wf = water.astype(np.float32)
w_s = box(wf)
water_s = w_s >= 0.5
gr = ndi.median_filter(g - r, size=5)
land_w = (~water).astype(np.float32)
gr_s = box(gr * land_w) / np.maximum(box(land_w), 1e-3)
lum_s = box(lum * land_w) / np.maximum(box(land_w), 1e-3)
rr_s = box(r * wf) / np.maximum(w_s, 1e-3)

def fill_nearest(values, valid):
    idx = ndi.distance_transform_edt(~valid, return_distances=False, return_indices=True)
    return values[tuple(idx)]
gr_s = fill_nearest(gr_s, ~water_s & (box(land_w) > 0.2))
lum_s = fill_nearest(lum_s, ~water_s & (box(land_w) > 0.2))
rr_s = fill_nearest(rr_s, water_s & (w_s > 0.2))

# 4. clean up: drop tiny islands and tiny ponds
def drop_small(mask, min_size):
    lab, n = ndi.label(mask)
    if n == 0: return mask
    sizes = ndi.sum(mask, lab, range(1, n + 1))
    keep = np.zeros(n + 1, bool); keep[1:] = sizes >= min_size
    return keep[lab]
land = ~water_s
land = drop_small(land, 20)
land = ~drop_small(~land, 20)

# 5. classes -> tile types
dband = water_band(rr_s)                      # 0..5
lband = land_band(gr_s)                       # 0..5
peak = (lband == 5) & (lum_s > 150) & (gr_s > -30)
lband = np.where(peak, 6, lband)              # 6 = peak
# light smoothing so single-pixel noise does not make confetti
def mode_filter(cls, n_classes, mask):
    best, bestc = None, None
    for c in range(n_classes):
        cnt = ndi.uniform_filter(((cls == c) & mask).astype(np.float32), 3)
        if best is None: best, bestc = cnt, np.full(cls.shape, c)
        else:
            upd = cnt > best; best = np.where(upd, cnt, best); bestc = np.where(upd, c, bestc)
    return np.where(mask, bestc, cls)
dband = mode_filter(dband, 6, ~land); lband = mode_filter(lband, 7, land)

WATER_VARIANTS = [1, 3, 5, 8, 11, 14]         # shallow -> deep (deeper = higher variant)
water_types = [dict(name="Water", colorBase="water", colorVariant=v, conquerable=False, navigable=True, expansionTime=0, expansionCost=0) for v in WATER_VARIANTS]
LAND = [("Lowland","grass",1,50),("Plains","grass",5,52),("Upland","grass",9,56),("Hills","mountain",2,62),
        ("Highland","mountain",6,70),("Mountain","mountain",10,78),("Peak","mountain",15,88)]
land_types = [dict(name=n, colorBase=c, colorVariant=v, conquerable=True, navigable=False, expansionTime=e, expansionCost=e) for n,c,v,e in LAND]
types = water_types + land_types
tiles = np.where(land, 6 + lband, dband).astype(np.uint16)

open(out + ".tiles.bin", "wb").write(tiles.astype("<u2").tobytes())
json.dump({"width": size, "height": size, "types": types}, open(out + ".types.json", "w"), indent=1)

# preview (pastel-like colours, depth/elevation shaded)
wcol = np.array([(190,226,246),(165,212,238),(140,198,230),(112,180,216),(86,158,200),(60,132,178)], np.uint8)
lcol = np.array([(128,184,112),(160,196,118),(196,204,128),(206,190,132),(184,156,110),(150,120,90),(236,232,226)], np.uint8)
prev = np.where(land[..., None], lcol[np.clip(lband, 0, 6)], wcol[np.clip(dband, 0, 5)])
Image.fromarray(prev.astype(np.uint8)).save(out + "-preview.png")
print("land %.1f%%" % (land.mean() * 100), "water bands", np.bincount(dband[~land], minlength=6).tolist(), "land bands", np.bincount(lband[land], minlength=7).tolist())
