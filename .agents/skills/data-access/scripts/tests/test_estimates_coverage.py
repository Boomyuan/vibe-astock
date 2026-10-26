"""一致预期取不到时，要说清是「这只票没人跟」还是「接口抽风」（2026-10-26 现场）。

海洋王 002724：同花顺无一致预期表、东财近一年研报为空 → fetch_estimates 失败。
但研报库里其实有 22 条，最后一篇是 2023-08-21 —— 是**覆盖中断**，不是从未覆盖，也不是源坏了。
原来只报「研报列表为空」，读的人分不清这两种情况，而处理方式完全不同。
"""
from __future__ import annotations

import json
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import fetch_estimates as E  # noqa: E402


class _Resp:
    def __init__(self, payload):
        self._payload = payload
        self.content = json.dumps(payload).encode("utf-8")

    def json(self):
        return self._payload


def test_coverage_note_says_how_long_uncovered(monkeypatch):
    monkeypatch.setattr(E, "em_get", lambda *a, **k: _Resp(
        {"data": [{"publishDate": "2023-08-21 00:00:00", "orgSName": "国信证券"}]}))
    note = E.coverage_note("002724", 10)
    assert "2023-08-21" in note and "国信证券" in note
    assert "个月无新覆盖" in note, "要说清断了多久，而不是只说「列表为空」"


def test_coverage_note_recent_report_is_not_called_uncovered(monkeypatch):
    from datetime import datetime
    from zoneinfo import ZoneInfo
    today = datetime.now(ZoneInfo("Asia/Shanghai")).date().isoformat()
    monkeypatch.setattr(E, "em_get", lambda *a, **k: _Resp(
        {"data": [{"publishDate": today, "orgSName": "某券商"}]}))
    note = E.coverage_note("600519", 10)
    assert "近一个月内还有研报" in note
    assert "无新覆盖" not in note, "最近还有研报就不能说没人覆盖"


def test_coverage_note_never_fabricates(monkeypatch):
    """查不到就返回空串 —— 不编「无机构覆盖」这种结论。"""
    def boom(*_a, **_k):
        raise RuntimeError("连不上")
    monkeypatch.setattr(E, "em_get", boom)
    assert E.coverage_note("002724", 10) == ""
    monkeypatch.setattr(E, "em_get", lambda *a, **k: _Resp({"data": []}))
    assert "一条记录都没有" in E.coverage_note("002724", 10)


def test_failure_path_attaches_coverage(monkeypatch, tmp_path, capsys):
    """两个源都失败时，要把覆盖度诊断挂进 errors / extra，不能只报「列表为空」。"""
    def no_ths(*_a, **_k):
        raise ValueError("同花顺页面无一致预期表(可能无机构覆盖)")
    def no_reports(*_a, **_k):
        raise ValueError("东财研报列表为空")
    monkeypatch.setattr(E, "src_ths", no_ths)
    monkeypatch.setattr(E, "src_em_reports", no_reports)
    monkeypatch.setattr(E, "coverage_note", lambda *a, **k: "最近一份研报:2023-08-21 国信证券,已 38 个月无新覆盖")
    monkeypatch.setattr(sys, "argv", ["fetch_estimates.py", "--symbol", "002724", "--out-dir", str(tmp_path)])
    try:
        E.main()
    except SystemExit:      # finish() 按 status 设退出码，这里只看 JSON
        pass
    d = json.loads(capsys.readouterr().out)
    assert d["status"] == "failed"
    assert d["extra"]["coverage"].startswith("最近一份研报:2023-08-21")
    assert any(e["source"] == "coverage" for e in d["errors"]), "诊断要进 errors，界面才看得见"
