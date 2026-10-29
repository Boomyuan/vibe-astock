"""把封面裁切成首页横幅要用的横图,并生成启动器窗口的底图。

原图 970x1306(竖构图,人物在车内偏中下)。通栏横幅是横的,直接 object-fit: cover
只能露出中间一条,人会被切。所以在构建前先把「要露出来的那块」真正裁出来:

  cover-wide.jpg  1470x600  首页通栏横幅(2.45:1)
  cover-open.jpg  1200x760  启动器 .cmd 控制的控制台窗口底图(横向带留白,给字留位置)

裁切框按人像位置定(标定见 scripts/brand/cover_focus_search.py),不是随手取中间。
换图重跑本脚本即可,页面和启动器都读同名文件。
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "assets" / "brand" / "cover.jpg"
PUB = ROOT / "desktop" / "public"

img = Image.open(SRC).convert("RGB")
W, H = img.size
print(f"source: {W}x{H}")

# 原图里人像所在(带刻度量过):头 x 430~660 y 440~730,手 x 120~430 y 790~930。
# 横幅从车顶线条下方切到手腕:上边留一线车顶,下边留到手指,脸在画面偏右上。
WIDE = (0, 370, 970, 935)          # 970x565 ≈ 1.72:1 的取景,输出再拉成 2.45:1 的显示比例
WIDE_OUT = (1470, 600)
wide = img.crop(WIDE).resize(WIDE_OUT, Image.LANCZOS)
wide.save(PUB / "cover-wide.jpg", quality=88, optimize=True, progressive=True)
print(f"cover-wide.jpg: {wide.size}  from {WIDE}")

# 启动器窗口底图:窗口里是 100 列 x 24 行的半块字符,字符格高宽比 ≈ 2:1,
# 所以可用画幅 ≈ 100 : 48 ≈ 2.08:1。按这个比例取景,缩进去才不会被裁掉头。
OPEN = (0, 360, 970, 800)          # 970x440 ≈ 2.2:1,留一点余量
OPEN_OUT = (1260, 572)
open_img = img.crop(OPEN).resize(OPEN_OUT, Image.LANCZOS)
open_img = ImageEnhance.Brightness(open_img).enhance(0.8)
open_img = ImageEnhance.Color(open_img).enhance(1.1)
# 圆角 + 四边轻微压暗:窗口贴在桌面上不像一块硬切的矩形
rounded = Image.new("L", open_img.size, 0)
ImageDraw.Draw(rounded).rounded_rectangle(
    (0, 0, open_img.size[0] - 1, open_img.size[1] - 1), radius=16, fill=255
)
rounded = rounded.filter(ImageFilter.GaussianBlur(1.2))
bg = Image.new("RGB", open_img.size, (6, 4, 3))
bg.paste(open_img, (0, 0), rounded)
bg.save(PUB / "cover-open.jpg", quality=90, optimize=True, progressive=True)
print(f"cover-open.jpg: {bg.size}  from {OPEN}")

# 1:1 头像块,给 .cmd 生成 ico(桌面/任务栏小图标用这个,不是整张竖图缩成方片)
FACE = (400, 420, 700, 720)
icon = img.crop(FACE).resize((256, 256), Image.LANCZOS)
icon.save(ROOT / "assets" / "brand" / "icon-cover.png")
icon.save(
    ROOT / "assets" / "brand" / "icon-cover.ico",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
print("icon-cover.png / icon-cover.ico: 256x256")
