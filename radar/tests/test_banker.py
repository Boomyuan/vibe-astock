"""庄股特征引擎:合成 K 线与合成输入,不联网。

构造手法:先平走 240 根(搭出年线与低位),再按场景拼最后一段 ——
低位横盘 / 放量突破 / 无量新高 / 高位放量滞涨各自有可预期的特征输出。
"""
from __future__ import annotations

import pytest

from radar.banker import (classify_stage, chip_features, control_score, dragon_feature, flow_feature, holder_feature,
                          kline_features, limit_pct_of, monster_score, scan)


def make_kline(closes: list[float], volumes: list[float], code: str = "600519") -> list[dict]:
    """由收盘价 / 量合成日 K:high=close×1.01, low=close×0.99(长上影场景单独另造)。"""
    assert len(closes) == len(volumes)
    rows = []
    for i, (c, v) in enumerate(zip(closes, volumes)):
        c = round(float(c), 4)
        rows.append({"date": f"2025-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}", "code": code, "open": c, "close": c,
                     "high": round(c * 1.01, 4), "low": round(c * 0.99, 4), "volume": v, "amount": c * v * 100})
    return rows


def flat_then(closes_tail: list[float], vols_tail: list[float], base: float = 10.0, n_flat: int = 240) -> list[dict]:
    """前 n_flat 根在 base 附近窄幅平走(量 100),后接给定段。"""
    closes = [base * (1 + (i % 5) * 0.0005) for i in range(n_flat)] + list(closes_tail)
    vols = [100.0] * n_flat + list(vols_tail)
    return make_kline(closes, vols)


# ---------------------------------------------------------------- 基础

def test_limit_pct_of_handles_prefixes():
    assert limit_pct_of("600519") == 10.0
    assert limit_pct_of("sh600519") == 10.0
    assert limit_pct_of("sz300750") == 20.0
    assert limit_pct_of("sh688981") == 20.0
    assert limit_pct_of("bj920002") == 30.0
    assert limit_pct_of("832000") == 30.0


def test_kline_needs_60_days():
    f = kline_features(make_kline([10.0] * 30, [100.0] * 30))
    assert f["days"] == 30 and "note" in f


def test_low_platform_detected():
    # 240 根窄幅平走 + 尾段继续平走 → 低位平台成立、位置贴地
    f = kline_features(flat_then([10.0] * 60, [100.0] * 60))
    assert f["low_platform"] is True
    assert f["position_250d"] is not None and f["position_250d"] <= 0.6


def test_breakout_on_volume_detected():
    # 平走后放量拉 12%(≥2×均量)
    up = [10.0 * (1 + 0.001 * i) for i in range(1, 13)]
    f = kline_features(flat_then(up, [300.0] * 12))
    assert f["breakout_on_volume"] >= 1


def test_new_high_on_shrinking_volume_detected():
    # 缓慢推升 70 根(天天创 60 日新高),后 20 根量缩到 30 → 无量新高
    n = 70
    up = [10.0 * (1 + 0.001 * i) for i in range(n)]
    vols = [500.0] * 50 + [30.0] * 20
    f = kline_features(flat_then(up, vols))
    assert f["new_high_on_shrinking_volume"] >= 1


def test_high_position_stall_and_shadow():
    # 平走后先拉到高位,再高位放量横盘(滞涨,量 600 ≥ 1.5×均量 300)且留 3% 上影
    base = 10.0
    up = [base * (1 + 0.008 * i) for i in range(1, 41)]      # 拉 38%
    tail = []
    for i in range(10):
        c = up[-1]
        tail.append({"date": f"2026-01-{i + 1:02d}", "code": "600519", "open": c, "close": round(c * 1.001, 4),
                     "high": round(c * 1.04, 4), "low": round(c * 0.98, 4), "volume": 600.0, "amount": c * 600 * 100})
    rows = flat_then(up, [300.0] * 40) + tail
    f = kline_features(rows)
    assert f["position_250d"] > 0.7
    assert f["high_position_volume_stall"] >= 2
    assert f["high_position_upper_shadows"] >= 2
    assert classify_stage(f, chip_features(None)) == "出货"


# ---------------------------------------------------------------- 阶段

def test_classify_stage_order():
    chip_low = {"low_dense": True, "high_scatter": False, "concentration_90": 0.2, "profit_ratio": 0.5}
    f = {"position_250d": 0.2, "low_platform": True, "platform_up_down_volume_ratio": 1.5,
         "breakout_on_volume": 0, "new_high_on_shrinking_volume": 0, "high_position_volume_stall": 0,
         "high_position_upper_shadows": 0, "pullback_on_light_volume": False}
    assert classify_stage(f, chip_low) == "吸筹"
    f_pull = {**f, "position_250d": 0.5, "low_platform": False, "pullback_on_light_volume": True}
    assert classify_stage(f_pull, chip_low) == "洗盘"
    f_break = {**f_pull, "pullback_on_light_volume": False, "breakout_on_volume": 1}
    assert classify_stage(f_break, chip_low) == "拉升"
    assert classify_stage({"position_250d": 0.9}, chip_low) == "高位警戒"
    assert classify_stage({"position_250d": 0.5}, {"low_dense": False}) == "无明显特征"


# ---------------------------------------------------------------- 打分

def _all_inputs():
    chip = {"profit_ratio": 0.5, "concentration_90": 0.2, "concentration_70": 0.12, "avg_cost": 10.0,
            "peak_price": 10.0, "price": 10.2, "days": 240, "low_dense": True, "high_scatter": False}
    dragon = {"records": [{"date": "2026-11-20", "reason": "日涨幅偏离值达7%的证券", "net_buy": 5000.0, "turnover": 11.0}],
              "seats": {"buy": [{"name": "华鑫证券有限责任公司上海分公司", "buy_amt": 8000.0, "sell_amt": None, "net": 8000.0}], "sell": []},
              "institution": {"buy_amt": 1000.0, "sell_amt": None, "net_amt": None}}
    fam = ["华鑫证券有限责任公司上海分公司"]
    dragon = dragon_feature(dragon, fam)
    holders = holder_feature([{"date": "2026-09-30", "holder_num": 30000, "change_ratio": -4.5}])
    flows = flow_feature([{"date": f"2026-{i // 30 + 1:02d}-{i % 30 + 1:02d}", "main_net": 2e6} for i in range(120)])
    return chip, dragon, holders, flows


def test_control_score_bounded_and_evidenced():
    f = kline_features(flat_then([10.0] * 60, [100.0] * 60))
    chip, dragon, holders, flows = _all_inputs()
    score, items = control_score(f, chip, holders, dragon, flows)
    assert 0 <= score <= 100
    assert len(items) == 7
    assert all(set(i) >= {"key", "label", "score", "max", "note"} for i in items)
    # 低位密集 + 户数下降 + 龙虎榜活跃(带知名席位) + 资金沉淀 → 至少给到一半
    assert score >= 50


def test_monster_score_components():
    f = kline_features(flat_then([10.0 * (1 + 0.005 * i) for i in range(20)], [300.0] * 20))
    _, dragon = None, _all_inputs()[1]
    score, items = monster_score(f, {"float_mcap_yi": 45.0, "price": 8.0, "turnover_pct": 22.0}, dragon)
    assert 0 <= score <= 100
    by_key = {i["key"]: i for i in items}
    assert by_key["small_cap"]["score"] == 30
    assert by_key["low_price"]["score"] == 15
    assert by_key["high_turnover"]["score"] == 25
    assert by_key["famous_seat"]["score"] == 20


# ---------------------------------------------------------------- 缺数据

def test_scan_tolerates_missing_inputs():
    rows = flat_then([10.0] * 60, [100.0] * 60)
    out = scan("600519", "贵州茅台", rows, None, None, None, None, None, None)
    assert out["code"] == "600519" and out["stage"] == "无明显特征"
    # 全部输入缺失时,唯一给分的是「低位横盘平台」这一项本身(10 分)
    assert out["control_score"] == 10
    assert out["monster_score"] == 0
    assert "筹码分布没取到" in "".join(out["notes"])
    assert out["disclaimer"]
    assert any(e["field"] == "as_of" and e["value"] for e in out["evidence"])


def test_chip_features_dense_and_scatter():
    dense = chip_features({"profit_ratio": 0.5, "concentration_90": 0.2, "avg_cost": 10.0, "price": 10.3, "days": 240})
    assert dense["available"] and dense["low_dense"] is True and dense["high_scatter"] is False
    scatter = chip_features({"profit_ratio": 0.9, "concentration_90": 0.6, "avg_cost": 10.0, "price": 18.0, "days": 240})
    assert scatter["low_dense"] is False and scatter["high_scatter"] is True
    assert chip_features(None)["available"] is False


def test_holder_and_flow_features():
    h = holder_feature([{"date": "2026-09-30", "holder_num": 30000, "change_ratio": -4.5}, {"date": "2026-06-30", "holder_num": 32000, "change_ratio": 2.0}])
    assert h["available"] and h["shrinking"] is True and h["change_ratio_pct"] == -4.5
    f = flow_feature(list(reversed([{"date": f"2026-{i // 30 + 1:02d}-{i % 30 + 1:02d}", "main_net": 2e6} for i in range(120)])))
    assert f["available"] and f["days"] == 120 and f["score"] == pytest.approx(0.48)
    assert flow_feature([{"date": "2026-01-01", "main_net": None}])["available"] is False
