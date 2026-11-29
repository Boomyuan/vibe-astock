"""席位雷达:龙虎榜营业部(席位)聚合 + 席位库匹配 + 次日溢价统计。

口径与纪律:
- 席位 = 营业部,不是人。「呼家楼」这类称呼是市场对某几条营业部通道的俗称,来自公开报道,
  游资会换席位、同名席位也可能多人合用 —— seat_map.json 只是**公开报道口径的参考表**,要持续维护。
- 「席位溢价」= 该席位作为买入方上榜的股票,**次一交易日**的平均涨跌幅(按净买额加权)。
  它是统计描述,不是胜率承诺,更不是建议。
- 次日收盘价取通达信官网盘后包(一天一个包,一次取全市场),不逐只打东财接口。
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta
from typing import Any, Optional

from sources.astock_ported import tdx_daily_package
from sources.eastmoney import eastmoney_datacenter

_MAP_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "seat_map.json")
_PAGE = 500          # 一天买卖两侧合计几百条,500/页一般两页拿全
_MAX_PAGES = 8

# 龙虎榜数据中心:买方席位明细 / 卖方席位明细
_BUY_REPORT = "RPT_BILLBOARD_DAILYDETAILSBUY"
_SELL_REPORT = "RPT_BILLBOARD_DAILYDETAILSSELL"

# 席位名归一:东财的营业部名常带「有限责任公司 / 股份有限公司」分隔(如「华鑫证券有限责任公司上海分公司」),
# 席位库的键不写这两段,匹配前两边都剥掉再比对
_FILLERS = ("有限责任公司", "股份有限公司")


def norm_seat(name: str) -> str:
    for f in _FILLERS:
        name = name.replace(f, "")
    return name.strip()


def lookup_seat(name: str) -> Optional[dict]:
    """席位名 → 席位库条目(归一化后子串匹配;查不到给 None)。"""
    if not name:
        return None
    n = norm_seat(name)
    for key, val in seat_map().items():
        if key in n or n in key:
            return val
    return None


def famous_of(names: list[str]) -> list[str]:
    """一组席位名里命中席位库的(原样回显命中名字)。"""
    return [n for n in names if lookup_seat(n) is not None]


def seat_map() -> dict[str, dict]:
    """席位库:{营业部名: {tag 俗称, style 风格, note 备注}}。文件缺失或坏了返回空表(不编)。"""
    try:
        with open(_MAP_PATH, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    seats = data.get("seats")
    return seats if isinstance(seats, dict) else {}


def match_famous(seat_names: list[str]) -> list[str]:
    """一组席位名里命中席位库的,按库里 tag 回显(供庄股扫描的证据栏用)。"""
    tags: list[str] = []
    for n in seat_names:
        hit = lookup_seat(n)
        if hit and hit.get("tag") and hit["tag"] not in tags:
            tags.append(hit["tag"])
    return tags


def _paged(report: str, trade_date: str) -> list[dict]:
    out: list[dict] = []
    flt = f"(TRADE_DATE='{trade_date}')"
    for page in range(1, _MAX_PAGES + 1):
        rows = eastmoney_datacenter(report, filter_str=flt, page_size=_PAGE, sort_columns="BUY" if report == _BUY_REPORT else "SELL", sort_types="-1", page=page)
        out += rows
        if len(rows) < _PAGE:
            break
    return out


def _wan(v: Any) -> Optional[float]:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return round(f / 1e4, 1) if f == f else None


def fetch_seat_details(trade_date: str) -> list[dict]:
    """某交易日全部上榜席位明细(买 + 卖):[{side, code, name, seat, buy_wan, sell_wan, net_wan}]。无数据返回空表。"""
    rows: list[dict] = []
    for report, side in ((_BUY_REPORT, "buy"), (_SELL_REPORT, "sell")):
        for r in _paged(report, trade_date):
            buy, sell = _wan(r.get("BUY")), _wan(r.get("SELL"))
            net = buy - sell if buy is not None and sell is not None else _wan(r.get("NET"))
            rows.append({"side": side, "date": str(r.get("TRADE_DATE", ""))[:10], "code": str(r.get("SECURITY_CODE", "")),
                         "name": str(r.get("SECURITY_NAME_ABBR", "")), "seat": str(r.get("OPERATEDEPT_NAME", "")),
                         "buy_wan": buy, "sell_wan": sell, "net_wan": net})
    return rows


def aggregate_seats(trade_date: str, details: Optional[list[dict]] = None) -> dict:
    """一个交易日的席位聚合:{date, stocks:[...], seats:[...], famous:[...]}。

    stocks:每只上榜股的榜单信息(来自明细行汇总);seats:每条营业部的买卖合计与净额,附席位库标签。
    details 可由调用方传入(fetch_seat_details 的结果),避免同一份明细取两遍。
    """
    details = fetch_seat_details(trade_date) if details is None else details
    if not details:
        return {"date": trade_date, "empty": True, "note": "龙虎榜席位明细无数据(非交易日,或盘后尚未更新,通常 17:30 后有)"}

    stock_names: dict[str, str] = {}
    seat_agg: dict[str, dict] = {}
    stock_seats: dict[str, list[str]] = {}
    for r in details:
        code, seat = r["code"], r["seat"]
        if not code or not seat:
            continue
        stock_names.setdefault(code, r["name"])
        stock_seats.setdefault(code, [])
        a = seat_agg.setdefault(seat, {"seat": seat, "buy_wan": 0.0, "sell_wan": 0.0, "buy_missing": False, "stocks": set()})
        if r["side"] == "buy":
            if r["buy_wan"] is None:
                a["buy_missing"] = True       # 源没给买额:合计不可信,净额留 None,不写 0
            else:
                a["buy_wan"] += r["buy_wan"]
        elif r["sell_wan"] is not None:
            a["sell_wan"] += r["sell_wan"]
        a["stocks"].add(code)
        if r["side"] == "buy" and (r["net_wan"] or 0) > 0:
            stock_seats[code].append(seat)

    seats_out = []
    for a in seat_agg.values():
        hit = lookup_seat(a["seat"])
        famous = [a["seat"]] if hit else []
        tags = [hit["tag"]] if hit and hit.get("tag") else []
        seats_out.append({"seat": a["seat"], "buy_wan": round(a["buy_wan"], 1) if not a["buy_missing"] else None,
                          "sell_wan": round(a["sell_wan"], 1), "net_wan": round(a["buy_wan"] - a["sell_wan"], 1) if not a["buy_missing"] else None,
                          "stock_count": len(a["stocks"]), "famous": famous, "tags": tags})
    seats_out.sort(key=lambda x: -(x["net_wan"] if x["net_wan"] is not None else -1e18))

    stocks_out = []
    for code, names in stock_seats.items():
        famous = famous_of(names)
        stocks_out.append({"code": code, "name": stock_names.get(code, ""), "famous_buy_seats": famous,
                           "tags": sorted({(lookup_seat(n) or {}).get("tag", n) for n in famous})})
    stocks_out.sort(key=lambda x: (-len(x["famous_buy_seats"]), x["code"]))
    return {"date": trade_date, "empty": False, "seats": seats_out, "stocks": stocks_out,
            "famous_seat_count": sum(1 for s in seats_out if s["famous"]), "seat_map_note": seat_map_note()}


def seat_map_note() -> str:
    return "席位库是公开报道口径的参考表:游资会换席位、同名通道也可能多人合用,标签只作参考。"


# ---------------------------------------------------------------- 次日溢价

def _tdx_close_of(rows: list[dict], code: str) -> Optional[float]:
    for r in rows:
        if str(r.get("code", "")) == code:
            raw = r.get("close")
            if raw is None:
                return None
            try:
                return float(raw)
            except (TypeError, ValueError):
                return None
    return None


def next_trade_package(day: str, max_look: int = 10) -> tuple[Optional[str], list[dict]]:
    """day 之后(不含当天)第一个有通达信盘后包的交易日。返回(那天, 全市场行);找不到返回(None, [])。"""
    base = datetime.strptime(day, "%Y-%m-%d")
    for i in range(1, max_look + 1):
        cand = (base + timedelta(days=i)).strftime("%Y-%m-%d")
        try:
            frame = tdx_daily_package(cand)
        except (ValueError, RuntimeError):
            continue        # 非交易日 / 当日包没出 / 早于官网保留期:继续找
        return cand, frame.to_dict("records")
    return None, []


def premium_for(trade_date: str, codes: list[str]) -> dict:
    """上榜股在 trade_date 与次一交易日的收盘涨幅:{date, next_date, rets: {code: pct}, missing: [...] }。"""
    base = datetime.strptime(trade_date, "%Y-%m-%d")
    try:
        rows0 = tdx_daily_package(trade_date).to_dict("records")
    except (ValueError, RuntimeError) as e:
        return {"date": trade_date, "available": False, "note": f"当日盘后包取不到:{e}"}
    nxt, rows1 = next_trade_package(trade_date)
    if not nxt:
        return {"date": trade_date, "available": False, "note": "次一交易日的盘后包还没出,溢价暂不可算(第二天 17:35 的任务会补)"}
    rets: dict[str, float] = {}
    missing: list[str] = []
    for c in codes:
        c0, c1 = _tdx_close_of(rows0, c), _tdx_close_of(rows1, c)
        if c0 and c1 and c0 > 0:
            rets[c] = round((c1 / c0 - 1) * 100, 2)
        else:
            missing.append(c)
    return {"date": trade_date, "next_date": nxt, "available": bool(rets), "rets": rets, "missing": missing,
            "note": f"{nxt} 是 {trade_date} 之后第一个有盘后包的交易日" if rets else "上榜股都没取到次日收盘"}


def apply_premium(out: dict, details: list[dict], rets: dict[str, float]) -> None:
    """把次日涨幅挂到 out 的 stocks / seats 上(纯计算,便于单测)。

    席位溢价 = 该席位**净买入**的股票次日涨幅、按净买额加权的平均;顺带给胜率(涨的占几成)。
    """
    for s in out.get("stocks", []):
        s["next_ret_pct"] = rets.get(s["code"])
    if not rets:
        return
    seat_prem: dict[str, dict] = {}
    for r in details:
        if r["side"] != "buy" or (r["net_wan"] or 0) <= 0 or r["code"] not in rets:
            continue
        p = seat_prem.setdefault(r["seat"], {"net_wan": 0.0, "wsum": 0.0, "n": 0, "win": 0})
        p["net_wan"] += r["net_wan"]
        p["wsum"] += rets[r["code"]] * r["net_wan"]
        p["n"] += 1
        if rets[r["code"]] > 0:
            p["win"] += 1
    for s in out.get("seats", []):
        ph = seat_prem.get(s["seat"])
        if ph and ph["net_wan"] > 0:
            s["next_premium_pct"] = round(ph["wsum"] / ph["net_wan"], 2)
            s["premium_stocks"] = ph["n"]
            s["premium_win_rate"] = round(ph["win"] / ph["n"], 2)


def seats_with_premium(trade_date: str) -> dict:
    """某交易日的席位聚合 + (能算就算)次日溢价,供 17:35 任务与视图共用。"""
    details = fetch_seat_details(trade_date)
    out = aggregate_seats(trade_date, details)
    if out.get("empty"):
        return out
    rets_info = premium_for(trade_date, [s["code"] for s in out.get("stocks", [])])
    rets = rets_info.get("rets") or {}
    apply_premium(out, details, rets)
    out["premium"] = rets_info
    return out
