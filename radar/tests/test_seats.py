"""席位聚合与溢价加权:合成明细,不联网(tdx 盘后包 / 东财数据中心均 mock 掉)。"""
from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from radar import seats
from radar.seats import aggregate_seats, apply_premium, match_famous, seat_map

DETAILS = [
    # A 股票:知名席位净买 8000 万、普通席位买 2000 万;次日 +8%
    {"side": "buy", "date": "2026-11-27", "code": "300001", "name": "甲股", "seat": "华鑫证券有限责任公司上海分公司", "buy_wan": 8000.0, "sell_wan": None, "net_wan": 8000.0},
    {"side": "buy", "date": "2026-11-27", "code": "300001", "name": "甲股", "seat": "某某证券某某营业部", "buy_wan": 2000.0, "sell_wan": None, "net_wan": 2000.0},
    {"side": "sell", "date": "2026-11-27", "code": "300001", "name": "甲股", "seat": "某某证券另一营业部", "buy_wan": None, "sell_wan": 500.0, "net_wan": -500.0},
    # B 股票:普通席位净买,次日 -2%
    {"side": "buy", "date": "2026-11-27", "code": "600000", "name": "乙股", "seat": "某某证券某某营业部", "buy_wan": 3000.0, "sell_wan": None, "net_wan": 3000.0},
]


def test_seat_map_loads_and_matches_substring():
    m = seat_map()
    assert isinstance(m, dict) and m, "席位库文件应能加载且非空"
    assert "东财拉萨" in match_famous(["东方财富证券拉萨东城环路营业部"])
    assert "华鑫上海" in match_famous(["华鑫证券有限责任公司上海分公司", "其它"])
    assert match_famous(["完全不认识的席位"]) == []


def test_aggregate_seats_from_synthetic_details():
    out = aggregate_seats("2026-11-27", DETAILS)
    assert out["empty"] is False and out["date"] == "2026-11-27"
    by_seat = {s["seat"]: s for s in out["seats"]}
    huaxin = by_seat["华鑫证券有限责任公司上海分公司"]
    assert huaxin["buy_wan"] == 8000.0 and huaxin["net_wan"] == 8000.0 and huaxin["famous"]
    # 甲股的知名买方只有华鑫;乙股没有
    by_stock = {s["code"]: s for s in out["stocks"]}
    assert by_stock["300001"]["famous_buy_seats"] == ["华鑫证券有限责任公司上海分公司"]
    assert by_stock["600000"]["famous_buy_seats"] == []
    # 席位按净买从大到小
    nets = [s["net_wan"] for s in out["seats"]]
    assert nets == sorted(nets, reverse=True)


def test_apply_premium_weighted_by_net_buy():
    out = aggregate_seats("2026-11-27", DETAILS)
    rets = {"300001": 8.0, "600000": -2.0}
    apply_premium(out, DETAILS, rets)
    by_stock = {s["code"]: s for s in out["stocks"]}
    assert by_stock["300001"]["next_ret_pct"] == 8.0
    by_seat = {s["seat"]: s for s in out["seats"]}
    huaxin = by_seat["华鑫证券有限责任公司上海分公司"]
    assert huaxin["next_premium_pct"] == 8.0 and huaxin["premium_win_rate"] == 1.0
    ordinary = by_seat["某某证券某某营业部"]
    # 净买额加权:(2000×8 + 3000×(-2)) / 5000 = 2.0
    assert ordinary["next_premium_pct"] == pytest.approx(2.0)
    assert ordinary["premium_win_rate"] == pytest.approx(0.5)


def test_apply_premium_empty_rets_marks_null():
    out = aggregate_seats("2026-11-27", DETAILS)
    apply_premium(out, DETAILS, {})
    # 拿不到次日涨幅时如实标 null,不写 0
    assert all(s["next_ret_pct"] is None for s in out["stocks"])
    assert all("next_premium_pct" not in s for s in out["seats"])


def test_seat_map_note_mentions_caveat():
    assert "换席位" in seats.seat_map_note()


def test_seat_map_file_shape(tmp_path: Path):
    # 文件坏了返回空表,不抛
    bad = tmp_path / "broken.json"
    bad.write_text("{oops", encoding="utf-8")
    original = seats._MAP_PATH
    try:
        seats._MAP_PATH = str(bad)
        assert seat_map() == {}
    finally:
        seats._MAP_PATH = original
    assert os.path.exists(original)
