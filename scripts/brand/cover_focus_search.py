"""封面裁切参数搜索：目标是让车内人物的脸落在通栏横幅里、不被底部压暗的文字区吃掉。

做法：先用 OpenCV 人脸检测拿到脸框，然后按「对象定位百分比 focus」模拟 CSS object-fit: cover,
枚举 focus 与容器宽高，挑一个能让人脸完整落在安全区(避开底部渐变压暗带)里的组合。

只在开发机上跑，不参与构建 —— 参数最终手写进 HomeCover.tsx。
"""
from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np

SRC = Path(__file__).resolve().parents[2] / "assets" / "brand" / "cover.jpg"

img = cv2.imread(str(SRC))
h, w = img.shape[:2]
print(f"image: {w}x{h}")

gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

# 脸框手工标定(开发机上对着原图裁出 380,400-700,720 后对位得到)。
# 头像范围:x 430~660, y 455~700(含下颌与白色硬领)。手在 y 780~930。
face = (430, 455, 660, 700)
print(f"face box: {face}  center=({(face[0]+face[2])/2:.0f},{(face[1]+face[3])/2:.0f})")


def cover_crop(iw: int, ih: int, cw: int, ch: int, fx: float, fy: float, mean: float):
    """按 CSS object-fit: cover + object-position: fx% fy% 算实际可见窗口(像素)。"""
    scale = max(cw / iw, ch / ih)
    sw, sh = iw * scale, ih * scale
    ox = (sw - cw) * fx / 100.0  # 左边缘裁掉多少
    oy = (sh - ch) * fy / 100.0
    # 图片坐标下可见区域
    left, top = ox / scale, oy / scale
    right, bottom = left + cw / scale, top + ch / scale
    return left, top, right, bottom


# 常见容器尺寸(桌面内容区宽度取 1100~1650)与高度
cases = [(1440, 360), (1280, 340), (1100, 360), (760, 280), (390, 220)]
for cw, ch in cases:
    print(f"\n== container {cw}x{ch}")
    best = []
    for fx in range(0, 101, 5):
        for fy in range(0, 101, 5):
            l, t, r, b = cover_crop(w, h, cw, ch, fx, fy, 1.0)
            # 人脸完整可见
            if l <= face[0] and t <= face[1] and r >= face[2] and b >= face[3]:
                # 脸在容器里的相对位置(底部 28% 是压暗+文字带)
                vis_h = b - t
                bottom_frac = (face[3] - t) / vis_h
                cx_frac = ((face[0] + face[2]) / 2 - l) / (r - l)
                best.append((bottom_frac, cx_frac, fx, fy, l, t, r, b))
    # 偏好脸偏右、偏上(bottom_frac 小)
    best.sort(key=lambda v: (v[1] < 0.45, v[0]))
    for row in best[:6]:
        bf, cxf, fx, fy = row[0], row[1], row[2], row[3]
        print(f"  fx={fx:3d} fy={fy:3d}  face cx={cxf:.2f} bottom={bf:.2f}  vis_y={row[5]:.0f}~{row[7]:.0f}")


# 反向验证:选定一组参数后,它在各断点下把脸放在哪儿(写进组件注释)
print("\n=== chosen: focus 50% 40% (把脸放在上半区,避开底部文字带) ===")
for cw, ch in cases:
    l, t, r, b = cover_crop(w, h, cw, ch, 50, 40, 1.0)
    vis_h = b - t
    print(
        f"  {cw}x{ch}: 可见 y {t:.0f}~{b:.0f}(原图), 脸 cx={(((face[0]+face[2])/2 - l) / (r - l)):.2f},"
        f" 脸顶 {((face[1] - t) / vis_h):.2f} 脸底 {((face[3] - t) / vis_h):.2f}"
    )
