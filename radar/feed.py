"""盘中快讯聚合:财联社电报 + 华尔街见闻 7×24(两个源互备,一个挂了不拦另一个)。

输出归一化的 {source, time, title, content, importance}(importance 只有见闻给:1 普通 / 2 头条级),
按时间新 → 旧排序。去重与落盘由 orchestrator 的视图做(python 只管取)。
"""
from __future__ import annotations

from typing import Any, Optional

from common import TZ_SH, now_iso
from sources.astock_ported import wallstreetcn_lives
from sources.cls import cls_telegraph


def _cls_rows(limit: int) -> list[dict]:
    return [{"source": "财联社电报", "id": None, "time": str(r.get("time", "")), "title": str(r.get("title", "")).strip(),
             "content": str(r.get("content", "")).strip(), "importance": None} for r in cls_telegraph(limit)]


def _wscn_rows(limit: int) -> list[dict]:
    frame = wallstreetcn_lives(limit=limit)
    return [{"source": "华尔街见闻", "id": str(r.get("id", "")) or None, "time": str(r.get("time", "")), "title": str(r.get("title", "")).strip(),
             "content": str(r.get("content", "")).strip(), "importance": r.get("importance")} for r in frame.to_dict("records")]


def telegraph(cls_limit: int = 50, wscn_limit: int = 50) -> dict:
    """两个源的快讯合并。单源失败写进 errors,不拦整体;全失败才抛。"""
    rows: list[dict] = []
    errors: list[str] = []
    for name, fn, n in (("财联社电报", _cls_rows, cls_limit), ("华尔街见闻", _wscn_rows, wscn_limit)):
        try:
            rows.extend(fn(n))
        except Exception as e:  # noqa: BLE001  单源挂了记下来,另一源照常
            errors.append(f"{name}没取到({type(e).__name__}: {str(e)[:80]})")
    if not rows:
        raise RuntimeError("两个快讯源都没取到:" + ";".join(errors)[:300])
    rows.sort(key=lambda r: r.get("time", ""), reverse=True)
    return {"rows": rows, "errors": errors, "fetched_at": now_iso(), "count": len(rows)}
