"""快讯聚合:源函数 mock 掉,验证归一化与单源容错。"""
from __future__ import annotations

import radar.feed as F


def test_telegraph_merges_and_sorts(monkeypatch):
    monkeypatch.setattr(F, "_cls_rows", lambda n: [
        {"source": "财联社电报", "id": None, "time": "2026-11-27 10:00:00", "title": "早的", "content": "", "importance": None},
        {"source": "财联社电报", "id": None, "time": "2026-11-27 15:00:00", "title": "晚的", "content": "内容", "importance": None}])
    monkeypatch.setattr(F, "_wscn_rows", lambda n: [
        {"source": "华尔街见闻", "id": "9", "time": "2026-11-27 12:00:00", "title": "中间", "content": "", "importance": 2}])
    out = F.telegraph()
    assert out["count"] == 3 and out["errors"] == []
    assert [r["title"] for r in out["rows"]] == ["晚的", "中间", "早的"]


def test_telegraph_tolerates_one_source_down(monkeypatch):
    def boom(n):
        raise RuntimeError("cls 挂了")
    monkeypatch.setattr(F, "_cls_rows", boom)
    monkeypatch.setattr(F, "_wscn_rows", lambda n: [
        {"source": "华尔街见闻", "id": "9", "time": "2026-11-27 12:00:00", "title": "中间", "content": "", "importance": 1}])
    out = F.telegraph()
    assert out["count"] == 1 and "财联社电报没取到" in out["errors"][0]


def test_telegraph_both_down_raises(monkeypatch):
    monkeypatch.setattr(F, "_cls_rows", lambda n: (_ for _ in ()).throw(RuntimeError("x")))
    monkeypatch.setattr(F, "_wscn_rows", lambda n: (_ for _ in ()).throw(RuntimeError("y")))
    try:
        F.telegraph()
        raise AssertionError("应当抛错")
    except RuntimeError as e:
        assert "都没取到" in str(e)
