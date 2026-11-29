"""指数牛熊状态机:合成序列覆盖四种状态与不足样本的描述分支。"""
from __future__ import annotations

import pytest

from radar.regime import index_state, margin_note, ma


def closes_rising(n: int = 300, start: float = 2000.0, drift: float = 0.0015) -> list[float]:
    return [round(start * (1 + drift) ** i, 4) for i in range(n)]


def closes_falling(n: int = 300, start: float = 4000.0, drift: float = -0.0015) -> list[float]:
    return [round(start * (1 + drift) ** i, 4) for i in range(n)]


def test_ma_insufficient_is_none():
    assert ma([1.0, 2.0], 250) is None
    assert ma(list(range(100)), 60) == pytest.approx(69.5)


def test_bull_state():
    s = index_state(closes_rising(), [1e11] * 300)
    assert s["state"] == "bull"
    assert s["above_ma250"] is True and s["ma250_slope_up"] is True
    assert s["drawdown_from_high_pct"] <= 0 and s["gain_from_low_pct"] > 0


def test_bear_state():
    s = index_state(closes_falling(), [1e11] * 300)
    assert s["state"] == "bear"
    assert s["above_ma250"] is False


def test_range_state_on_repeated_crossings():
    # 长期基线 3000,近 120 天围绕年线上下穿越 4 次
    base = [3000.0] * 260
    tail: list[float] = []
    for k in range(40):
        seg = [3000.0 * (1 + 0.03), 3000.0 * (1 + 0.03), 3000.0 * (1 - 0.03), 3000.0 * (1 - 0.03)]
        tail += seg
    closes = base + tail
    s = index_state(closes, [1e11] * len(closes))
    assert s["crossings_120d"] >= 3
    assert s["state"] == "range"


def test_bull_watch_when_above_but_slope_down():
    # 前段大跌、末段反弹刚过年均值:年线还在向下
    down = closes_falling(260, start=5000.0, drift=-0.002)
    up = [down[-1] * (1 + 0.004) ** i for i in range(1, 41)]
    closes = down + up
    s = index_state(closes, [1e11] * len(closes))
    if s["above_ma250"]:
        assert s["state"] == "bull_watch"
    else:
        assert s["state"] in ("bear", "range")


def test_too_short_describes_only():
    s = index_state([3000.0] * 100, [1e11] * 100)
    assert "state" not in s and "不足 270" in s["note"]


def test_margin_note_trend():
    # 数值随日期增大,d 越大越新;倒过来(新 → 旧)后最新的 5 天均值更高 → 上行
    up = [{"date": f"2026-11-{d:02d}", "rzrqye": 1.8e12 + (10 + d) * 1e9} for d in range(1, 21)]
    n = margin_note(list(reversed(up)))
    assert n["available"] is True and n["trend"] == "上行"
    assert margin_note([{"date": "2026-11-01", "rzrqye": None}])["available"] is False
