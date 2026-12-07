# SPDX-License-Identifier: AGPL-3.0-or-later
# 生成自有圖示並覆蓋原作者的品牌圖片。用法：make_icons.py <擴充目錄>
# 依「檔名」覆蓋，尺寸沿用原圖（找不到的檔名直接略過，並印出來）。
import sys, pathlib
from PIL import Image, ImageDraw, ImageFont
root = pathlib.Path(sys.argv[1])
FONT = next(p for p in ["/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc"] if pathlib.Path(p).exists())
BLUE1, BLUE2, INK = (77, 107, 254), (30, 60, 200), (30, 40, 90)

def grad(w, h):
    im = Image.new("RGB", (w, h)); px = im.load()
    for y in range(h):
        for x in range(w):
            t = (x / w + y / h) / 2; px[x, y] = tuple(int(BLUE1[i] + (BLUE2[i] - BLUE1[i]) * t) for i in range(3))
    return im
def icon(n):
    im = grad(n, n).convert("RGBA"); m = Image.new("L", (n, n), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, n - 1, n - 1], n // 5, fill=255); im.putalpha(m)
    d = ImageDraw.Draw(im); f = ImageFont.truetype(FONT, max(8, int(n * 0.62))); b = d.textbbox((0, 0), "智", font=f)
    d.text(((n - (b[2] - b[0])) / 2 - b[0], (n - (b[3] - b[1])) / 2 - b[1]), "智", font=f, fill="white")
    return im
def wordmark(w, h, text="智慧网课助手", with_icon=True):
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    pad = max(1, h // 12); x = pad
    if with_icon:
        s = h - 2 * pad; ic = icon(s); im.paste(ic, (pad, pad), ic); x = pad + s + max(3, h // 8)
    fs = int(h * 0.5)
    f = ImageFont.truetype(FONT, fs)
    while d.textlength(text, font=f) > w - x - 2 and fs > 6:
        fs -= 1; f = ImageFont.truetype(FONT, fs)
    b = d.textbbox((0, 0), text, font=f)
    d.text((x, (h - (b[3] - b[1])) / 2 - b[1]), text, font=f, fill=INK)
    return im
def blank(w, h): return Image.new("RGBA", (w, h), (0, 0, 0, 0))

PLAN = {
  # 圖示（工具列／側欄）
  "logo-icon.fa58795c.png": ("icon", 128),
  "step2-icon.ea2b106e.png": ("same", icon), "step2-icon.bee18a2b.png": ("same", icon),
  # 字標（含原 Q 形吉祥物）
  "logo.f20e4e95.png": ("same", wordmark), "logo.41395d1b.png": ("same", wordmark), "logo.c61b9c39.png": ("same", wordmark),
  "title-left.681b5d20.png": ("same", lambda w, h: wordmark(w, h, with_icon=False)),
  "title-right.db7185d6.png": ("same", blank),
  # 原作者的教學截圖、頭像、人像（對應頁面已移除）
  "step_1.1562ae02.png": ("same", blank), "step_2.71e275b7.png": ("same", blank), "step_3.127f8ed6.png": ("same", blank),
  "carouse1.69efbf1c.png": ("same", blank), "carouse3.e25904a7.png": ("same", blank), "carouse4.952099fb.png": ("same", blank), "carouse5.2b632519.png": ("same", blank),
  "invite-avatar-icon.5c9b2c3f.png": ("same", blank), "invite-avatar-icon.9588c41f.png": ("same", blank),
  "avatar.00e05259.png": ("same", blank), "step1-icon.d136168e.png": ("same", blank), "step1-icon.04f89ba5.png": ("same", blank),
  "invite-success-avatar-list2.0028ff6f.png": ("same", blank), "invite-success-avatar-list2.2766f441.png": ("same", blank),
}
for name, (kind, arg) in PLAN.items():
    p = root / name
    if not p.exists(): print("skip (not found):", name); continue
    if kind == "icon": img = icon(arg)
    else:
        w, h = Image.open(p).size
        img = arg(w, h) if arg is not icon else icon(min(w, h)).resize((w, h))
    img.save(p)
print("icons replaced")

# ---- 內嵌在 JS/CSS 裡的 data: 圖（側欄頂部 logo、懸浮按鈕、吉祥物）：用內容雜湊比對後整段替換 ----
import base64, hashlib, io, json, re
tab = json.loads((pathlib.Path(__file__).parent / "brand_uris.json").read_text())
def to_uri(img):
    buf = io.BytesIO(); img.save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode().replace("=", "%3D")
cache, hits = {}, 0
for p in [q for q in list(root.rglob("*.js")) + list(root.rglob("*.css")) + list(root.rglob("*.html")) if q.is_file()]:
    s = p.read_text(encoding="utf-8", errors="ignore"); changed = False
    def sub(m):
        global hits, changed
        u = m.group(0); k = hashlib.sha1(u.encode()).hexdigest()
        if k not in tab: return u
        e = tab[k]; hits += 1; changed = True
        if k not in cache:
            w, h = max(1, round(e["w"] or 64)), max(1, round(e["h"] or 64)); sc = 2
            if e["kind"] == "blank": img = blank(w, h)
            elif e["kind"] == "wordmark": img = wordmark(w * sc * 2, h * sc * 2)
            else: n = max(w, h) * sc; img = icon(max(n, 32))
            cache[k] = to_uri(img)
        return cache[k]
    s2 = re.sub(r"data:image/(?:png|jpeg|webp|gif|svg\+xml)[^\"'\)\s\\]+", sub, s)
    if s2 != s: p.write_text(s2, encoding="utf-8")
print("inline brand images replaced:", hits)
