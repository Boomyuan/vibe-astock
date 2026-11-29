"""cli 的 JSON 协议:不联网,取数函数全部 mock。"""
from __future__ import annotations

import io
import json
import sys

import pytest

import radar.cli as cli


def run_cli(body: dict, monkeypatch: pytest.MonkeyPatch) -> tuple[dict, int]:
    out = io.StringIO()
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps(body, ensure_ascii=False)))
    monkeypatch.setattr(sys, "stdout", out)
    monkeypatch.setattr(cli, "force_utf8_stdio", lambda: None)   # StringIO 重配不了编码,协议测试不需要它
    code = 0
    try:
        cli.main()
    except SystemExit as e:
        code = int(e.code or 0)
    text = out.getvalue().strip()
    assert text, "stdout 必须有一份 JSON"
    return json.loads(text), code


def test_bad_action_reports_error(monkeypatch):
    result, _ = run_cli({"action": "nope"}, monkeypatch)
    assert result["ok"] is False and "action" in result["error"]


def test_banker_requires_code(monkeypatch):
    result, _ = run_cli({"action": "banker"}, monkeypatch)
    assert result["ok"] is False and "code" in result["error"]


def test_seats_rejects_bad_date(monkeypatch):
    result, _ = run_cli({"action": "seats", "date": "2026/11/27"}, monkeypatch)
    assert result["ok"] is False and "YYYY-MM-DD" in result["error"]


def test_banker_batch_caps_and_isolates_failures(monkeypatch):
    calls: list[str] = []

    def fake_run_banker(code: str) -> dict:
        calls.append(code)
        if code == "999999":
            raise RuntimeError("连日 K 都没取到,扫描无从谈起")
        return {"code": code, "stage": "无明显特征", "control_score": 0}

    monkeypatch.setattr(cli, "run_banker", fake_run_banker)
    codes = ["999999"] + [f"60000{i}" for i in range(20)]     # 失败的那只放最前,确保不因截断被丢掉
    result, _ = run_cli({"action": "banker_batch", "codes": codes}, monkeypatch)
    assert result["ok"] is True
    assert result["result"]["requested"] == cli.MAX_BATCH      # 超出上限的截断
    assert len(result["result"]["scanned"]) == cli.MAX_BATCH - 1
    assert result["result"]["failed"] and result["result"]["failed"][0]["code"] == "999999"
    assert calls[0] == "999999"


def test_error_hides_local_paths(monkeypatch):
    # seats 在 main() 里延迟 import,补丁要打在真正的来源模块上
    import radar.seats as seats_mod
    monkeypatch.setattr(seats_mod, "seats_with_premium", lambda d: (_ for _ in ()).throw(RuntimeError("boom at C:\\Users\\x\\y z token=abc")))
    result, _ = run_cli({"action": "seats", "date": "2026-11-27"}, monkeypatch)
    assert result["ok"] is False
    assert "C:\\Users" not in result["error"] and "token" not in result["error"]


def test_catalog_ok_and_neutral(monkeypatch):
    """任何 python 环境都要能答 catalog;说明文字要过产品红线(由 orchestrator 的 gate 测试整体兜底)。"""
    result, _ = run_cli({"action": "catalog", "catalog": True}, monkeypatch)
    assert result["ok"] is True
    cat = result["catalog"]
    assert set(cat["actions"]) >= {"banker", "seats", "regime", "telegraph"}
    text = json.dumps(cat, ensure_ascii=False)
    for banned in ("建议", "推荐", "介入位置", "低吸", "目标价", "止损"):
        assert banned not in text, f"catalog 出现红线词:{banned}"
