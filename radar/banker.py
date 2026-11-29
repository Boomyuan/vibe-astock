"""庄股扫描的确定性特征引擎(纯计算,不联网)。

输入是取数层已经归一化的公开数据:
- 日 K(升序)date/open/close/high/low/volume/amount —— 东财前复权;
- 筹码分布(baostock 三角注入模型的输出,profit_ratio / concentration_90 / avg_cost…);
- 龙虎榜(dragon_tiger_board:records + seats);
- 大宗交易(block_trade,含折溢价)、股东户数(季度)、120 日主力资金流;
- 实时报价里的流通市值与换手率(妖股特征用)。

输出:控盘特征分 / 妖股特征分 / 阶段归类 / 意图注记,每一条特征都带证据数字。

🔴 措辞纪律:「控盘特征」指量价筹码形态**符合历史上常被归为吸筹 / 洗盘 / 拉升 / 出货的样子**,
   不构成对任何资金主体的身份认定;输出里统一用「特征 / 迹象」,不写「主力在做什么」。
"""
from __future__ import annotations

import re
from typing import Any, Optional

# ---------------------------------------------------------------- 基础

def _num(v: Any) -> Optional[float]:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f == f and f not in (float("inf"), float("-inf")) else None


def _round(v: Optional[float], n: int = 2) -> Optional[float]:
    return None if v is None else round(v, n)


def _mean(xs: list[float]) -> Optional[float]:
    return sum(xs) / len(xs) if xs else None


def _pct_change(a: float, b: float) -> Optional[float]:
    return (a / b - 1) * 100 if b else None


def limit_pct_of(code: str) -> float:
    """按代码推算涨跌幅限制(%):创业板 30xxxx / 科创板 68xxxx = 20,北交所 4/8/92 开头 = 30,其余主板 = 10。

    入参允许带 sh/sz/bj 前缀(东财 K 线的 code 列带前缀),先剥掉再判。
    ST 与新股上市首日不按这个表 —— 本引擎只在妖股特征里用它**估计**涨停天数,误差如实写进 note。
    """
    digits = re.sub(r"^[a-z]{2}", "", str(code).strip().lower())
    if digits[:2] in ("30", "68"):
        return 20.0
    if digits[:1] in ("4", "8") or digits[:2] == "92":
        return 30.0
    return 10.0


# ---------------------------------------------------------------- 量价特征

def kline_features(kline: list[dict]) -> dict[str, Any]:
    """日 K(升序,≥60 根才够;250 根最准)→ 量价形态统计。字段缺失的行跳过。"""
    rows = []
    for r in kline:
        c, v = _num(r.get("close")), _num(r.get("volume"))
        if c is not None and v is not None and v > 0:
            rows.append(r)
    feats: dict[str, Any] = {"days": len(rows)}
    if len(rows) < 60:
        feats["note"] = f"有效日线只有 {len(rows)} 根,不足 60 根,量价特征一律不算"
        return feats
    closes = [float(r["close"]) for r in rows]
    highs = [float(r["high"]) for r in rows if _num(r.get("high")) is not None]
    lows = [float(r["low"]) for r in rows if _num(r.get("low")) is not None]
    vols = [float(r["volume"]) for r in rows]
    n = len(rows)

    hi_n, lo_n = (max(closes[-250:]) if closes else None), (min(closes[-250:]) if closes else None)
    pos = None
    if hi_n and lo_n and hi_n > lo_n:
        pos = (closes[-1] - lo_n) / (hi_n - lo_n)          # 0 = 一年最低收盘,1 = 一年最高收盘(按收盘价算,不带影线噪声)
    feats["position_250d"] = _round(pos, 3)
    feats["high_250d"], feats["low_250d"] = hi_n, lo_n

    vol_ma20 = [_mean(vols[max(0, i - 20):i]) for i in range(n)]
    rets = [None] + [_pct_change(closes[i], closes[i - 1]) for i in range(1, n)]

    # ① 无量新高(高控盘的典型痕迹):近 20 天里,收盘创前 60 天新高且当日量 < 0.6 × 20 日均量
    fresh_high_shrink = 0
    for i in range(max(60, n - 20), n):
        prev_hi = max(closes[max(0, i - 60):i])
        m = vol_ma20[i]
        if closes[i] > prev_hi and m and vols[i] < 0.6 * m:
            fresh_high_shrink += 1
    feats["new_high_on_shrinking_volume"] = fresh_high_shrink

    # ② 放量突破:近 10 天里,收盘越过此前 60 天最高收盘且当日量 ≥ 2 × 20 日均量
    vol_break = 0
    for i in range(max(60, n - 10), n):
        prev_hi = max(closes[max(0, i - 60):i])
        m = vol_ma20[i]
        if closes[i] > prev_hi and m and vols[i] >= 2.0 * m:
            vol_break += 1
    feats["breakout_on_volume"] = vol_break

    # ③ 高位放量滞涨:近 10 天,量 ≥ 1.5 × 20 日均量而当日涨跌 |ret| ≤ 2%(位置 > 0.7 才算)
    stall = 0
    for i in range(max(60, n - 10), n):
        m = vol_ma20[i]
        r_i = rets[i]
        if pos is not None and pos > 0.7 and m and vols[i] >= 1.5 * m and r_i is not None and abs(r_i) <= 2.0:
            stall += 1
    feats["high_position_volume_stall"] = stall

    # ④ 高位长上影:近 10 天,上影 ≥ 2% 收盘价(位置 > 0.6 才算)—— 试盘与高位出货都爱留长上影
    shadows = 0
    for i in range(max(60, n - 10), n):
        r = rows[i]
        h, o, c = _num(r.get("high")), _num(r.get("open")), closes[i]
        if pos is not None and pos > 0.6 and h is not None and o is not None and c > 0 and (h - max(o, c)) / c >= 0.02:
            shadows += 1
    feats["high_position_upper_shadows"] = shadows

    # ⑤ 低位横盘平台:近 60 天振幅 ≤ 25% 且当前位置 ≤ 0.4
    if highs and lows and len(highs) >= 60:
        span = (max(highs[-60:]) / min(lows[-60:]) - 1) * 100 if min(lows[-60:]) > 0 else None
        feats["range_60d_pct"] = _round(span, 1)
        feats["low_platform"] = bool(span is not None and span <= 25.0 and pos is not None and pos <= 0.4)
    else:
        feats["range_60d_pct"] = None
        feats["low_platform"] = False

    # ⑥ 底部放量不对称(吸筹痕迹):平台期里上涨日均量 / 下跌日均量 > 1.3
    asym: Optional[float] = None
    if feats["low_platform"]:
        up_v: list[float] = []
        dn_v: list[float] = []
        for i in range(n - 60, n):
            rr = rets[i]
            if rr is None:
                continue
            (up_v if rr > 0 else dn_v).append(vols[i])
        mu, md = _mean(up_v), _mean(dn_v)
        asym = mu / md if mu is not None and md is not None and md > 0 else None
    feats["platform_up_down_volume_ratio"] = _round(asym, 2)

    # ⑦ 缩量回调(洗盘痕迹):趋势在 60 日线上方、近 10 天下跌日均量 < 0.7 × 上涨日均量
    ma60 = _mean(closes[-60:])
    pullback = False
    if ma60 and closes[-1] > ma60 and n >= 70:
        up_v2: list[float] = []
        dn_v2: list[float] = []
        for i in range(n - 10, n):
            rr = rets[i]
            if rr is None:
                continue
            (up_v2 if rr >= 0 else dn_v2).append(vols[i])
        mu2, md2 = _mean(up_v2), _mean(dn_v2)
        pullback = bool(mu2 and md2 and md2 > 0 and md2 / mu2 < 0.7 and pos is not None and pos >= 0.35)
    feats["pullback_on_light_volume"] = pullback

    # ⑧ 近 20 日估计涨停天数(妖股热度;按代码涨跌幅限制 - 0.3% 容差,ST / 新股误差如实说明)
    lim = limit_pct_of(str(kline[0].get("code") or ""))
    zt_days = sum(1 for r in rets[-20:] if r is not None and r >= lim - 0.3)
    feats["est_limit_up_days_20d"] = zt_days
    feats["est_limit_up_basis"] = f"按 {lim:.0f}% 板估算,ST / 新股上市初期会算少"

    # ⑨ 近 10 日阳线占比
    ups = sum(1 for r in rets[-10:] if r is not None and r > 0)
    feats["yang_ratio_10d"] = _round(ups / max(1, len(rets[-10:])), 2)
    return feats


# ---------------------------------------------------------------- 筹码 / 户数 / 资金 / 大宗 / 龙虎榜

def chip_features(chip: Optional[dict]) -> dict[str, Any]:
    """筹码分布 → 密集 / 发散判断。concentration_90 是 90% 筹码的价宽 / 价位水平比值,**越小越集中**。"""
    out: dict[str, Any] = {"available": False}
    if not chip:
        return out
    profit, c90 = _num(chip.get("profit_ratio")), _num(chip.get("concentration_90"))
    avg_cost, peak = _num(chip.get("avg_cost")), _num(chip.get("peak_price"))
    price = _num(chip.get("price"))
    out.update({"available": True, "profit_ratio": _round(profit, 3), "concentration_90": _round(c90, 3),
                "avg_cost": _round(avg_cost, 2), "peak_price": _round(peak, 2), "days": chip.get("days")})
    if None in (profit, c90, price, avg_cost):
        out["note"] = "筹码输出字段不全,密集 / 发散不判定"
        return out
    if price is not None and avg_cost is not None and c90 is not None and profit is not None:
        near_cost = abs(price - avg_cost) / avg_cost <= 0.08 if avg_cost else False
        out["low_dense"] = bool(near_cost and c90 <= 0.25 and 0.25 <= profit <= 0.75)
        # 低位密集:现价贴着成本、90% 筹码价带窄、获利盘不多不少 —— 吸筹完毕的典型样子
        out["high_scatter"] = bool(c90 >= 0.5 and profit >= 0.8)
    # 高位发散 + 获利盘 > 80%:上方没人套牢、下方筹码早走了,常见于派发阶段
    return out


def holder_feature(holders: Optional[list[dict]]) -> dict[str, Any]:
    """股东户数(季度):最新一期环比下降 = 筹码趋向集中(注意季度频率、披露滞后)。"""
    out: dict[str, Any] = {"available": False, "note": None}
    if not holders:
        return out
    rows = sorted([h for h in holders if _num(h.get("change_ratio")) is not None], key=lambda h: str(h.get("date", "")), reverse=True)
    if not rows:
        out["note"] = "股东户数没有可用环比数"
        return out
    latest = rows[0]
    out.update({"available": True, "date": str(latest.get("date", ""))[:10], "holder_num": latest.get("holder_num"),
                "change_ratio_pct": _round(_num(latest.get("change_ratio")), 2)})
    out["shrinking"] = bool((_num(latest.get("change_ratio")) or 0) < 0)
    return out


def flow_feature(flows: Optional[list[dict]]) -> dict[str, Any]:
    """120 日主力净流入合计(元)→ 0–1 归一的「资金沉淀」分(输入顺序不挑,按日期排序后取近 120 根)。"""
    out: dict[str, Any] = {"available": False}
    if not flows:
        return out
    rows = sorted([f for f in flows if _num(f.get("main_net")) is not None], key=lambda f: str(f.get("date", "")))
    vals = [float(f["main_net"]) for f in rows[-120:]]
    if not vals:
        out["note"] = "主力资金流没有可用净额"
        return out
    total = sum(vals)
    out.update({"available": True, "days": len(vals), "main_net_total_yuan": total})
    out["score"] = max(0.0, min(1.0, total / 5e8))   # 累计净流入 5 亿记满分,线性封顶
    return out


def block_feature(blocks: Optional[list[dict]]) -> dict[str, Any]:
    """大宗交易:近 90 天笔数、累计金额、折价成交笔数(溢价 < -5% 视作明显折价)。"""
    out: dict[str, Any] = {"available": False}
    if not blocks:
        return out
    rows = [b for b in blocks if _num(b.get("amount")) is not None]
    if not rows:
        return out
    disc = [b for b in rows if _num(b.get("premium_pct")) is not None and float(b["premium_pct"]) <= -5.0]
    out.update({"available": True, "count": len(rows), "amount_wan_total": _round(sum(float(b["amount"]) for b in rows), 1),
                "discount_count": len(disc)})
    return out


def dragon_feature(dragon: Optional[dict], famous_seats: Optional[list[str]] = None) -> dict[str, Any]:
    """龙虎榜:近 30 天上榜次数 + 最近一次的席位里有没有席位库里的名字(由调用方传匹配结果)。"""
    out: dict[str, Any] = {"available": False}
    if not dragon:
        return out
    records = dragon.get("records") or []
    out.update({"available": True, "count_30d": len(records),
                "last_date": str(records[0].get("date", ""))[:10] if records else None,
                "institution_net_wan": (dragon.get("institution") or {}).get("net_amt")})
    if famous_seats:
        out["famous_seats"] = famous_seats
    return out


# ---------------------------------------------------------------- 打分与阶段

# 控盘特征分的构成(权重和 = 100;每项 0–满分,证据单独给)
CONTROL_WEIGHTS = {"chip_low_dense": 25, "new_high_on_shrinking_volume": 20, "platform_up_down_volume": 15,
                   "low_platform": 10, "holder_shrinking": 10, "dragon_active": 10, "flow_settled": 10}

STAGE_INTENTS = {
    "吸筹": "低位横盘 + 筹码密集 + 上涨放量下跌缩量的不对称,是常被归为「吸筹」的形态;这一阶段往往漫长、随时可能继续阴跌,特征也可能只是无庄的低价股常态。",
    "洗盘": "趋势未破、回调缩量、长上影频出,是常被归为「试盘 / 洗盘」的形态;也可能就是普通的回踩,位置与量能要结合看。",
    "拉升": "放量突破平台或无量创新高,是常被归为「拉升」的形态;突破是否有效要看后续几天能不能站稳,单日特征说明不了方向。",
    "出货": "高位放量滞涨、长上影频出、筹码发散,是常被归为「派发」的形态;高位放量也可能是换手充分后的再启动,不构成卖出建议。",
    "高位警戒": "位置贴着一年新高且控盘特征仍在(缩量新高),这类票波动会被放大,涨得快跌得也快;只提示风险,不构成建议。",
    "无明显特征": "上述形态都不明显:可能是无庄票,也可能是控盘手法不在本引擎的口径里 —— 引擎只认量价筹码的统计形态。",
}


def classify_stage(f: dict[str, Any], chip: dict[str, Any]) -> str:
    """阶段归类(规则优先级:出货 > 拉升 > 吸筹 > 洗盘 > 高位警戒 > 无明显特征)。"""
    pos = f.get("position_250d")
    pos = pos if isinstance(pos, (int, float)) else None
    high_pos = pos is not None and pos > 0.7
    if high_pos and f.get("high_position_volume_stall", 0) >= 2 and (f.get("high_position_upper_shadows", 0) >= 2 or chip.get("high_scatter")):
        return "出货"
    if f.get("breakout_on_volume", 0) >= 1 or f.get("new_high_on_shrinking_volume", 0) >= 1:
        return "拉升"
    if f.get("low_platform") and (chip.get("low_dense") or (f.get("platform_up_down_volume_ratio") or 0) > 1.3):
        return "吸筹"
    if f.get("pullback_on_light_volume") or (f.get("high_position_upper_shadows", 0) >= 2 and f.get("new_high_on_shrinking_volume", 0) >= 1):
        return "洗盘"
    if high_pos:
        return "高位警戒"
    return "无明显特征"


def control_score(f: dict[str, Any], chip: dict[str, Any], holder: dict[str, Any], dragon: dict[str, Any], flow: dict[str, Any]) -> tuple[int, list[dict]]:
    """控盘特征分 0–100:各证据项线性给分后加权。返回(分数, 证据列表)。"""
    items: list[dict] = []
    add = lambda k, label, score, max, unit, note: items.append({"key": k, "label": label, "score": int(round(score)), "max": max, "unit": unit, "note": note})  # noqa: E731

    c = chip.get("concentration_90")
    if chip.get("low_dense"):
        add("chip_low_dense", "筹码低位密集", CONTROL_WEIGHTS["chip_low_dense"], CONTROL_WEIGHTS["chip_low_dense"], "", f"现价贴着成本、90% 筹码价带宽度比 {c},获利盘 {chip.get('profit_ratio')}")
    elif c is not None:
        add("chip_low_dense", "筹码低位密集", 0, CONTROL_WEIGHTS["chip_low_dense"], "", f"未满足低位密集(90% 价宽比 {c},获利盘 {chip.get('profit_ratio')})")
    else:
        add("chip_low_dense", "筹码低位密集", 0, CONTROL_WEIGHTS["chip_low_dense"], "", "筹码数据没取到")

    nh = f.get("new_high_on_shrinking_volume", 0)
    add("new_high_on_shrinking_volume", "无量新高", min(nh * 10, CONTROL_WEIGHTS["new_high_on_shrinking_volume"]), CONTROL_WEIGHTS["new_high_on_shrinking_volume"], "次", f"近 20 天创前 60 天新高且量 < 0.6 × 20 日均量:{nh} 次")

    ratio = f.get("platform_up_down_volume_ratio")
    if ratio is not None:
        add("platform_up_down_volume", "底部放量不对称", min(max(0.0, (ratio - 1.0) / 0.8) * CONTROL_WEIGHTS["platform_up_down_volume"], CONTROL_WEIGHTS["platform_up_down_volume"]),
            CONTROL_WEIGHTS["platform_up_down_volume"], "", f"平台期上涨日均量 / 下跌日均量 = {ratio}")
    else:
        add("platform_up_down_volume", "底部放量不对称", 0, CONTROL_WEIGHTS["platform_up_down_volume"], "", "无低位平台,不适用")

    add("low_platform", "低位横盘平台", CONTROL_WEIGHTS["low_platform"] if f.get("low_platform") else 0, CONTROL_WEIGHTS["low_platform"], "", f"近 60 天振幅 {f.get('range_60d_pct')}%")

    add("holder_shrinking", "股东户数环比下降", CONTROL_WEIGHTS["holder_shrinking"] if holder.get("shrinking") else 0, CONTROL_WEIGHTS["holder_shrinking"], "",
        f"最新一期({holder.get('date') or '无'})环比 {holder.get('change_ratio_pct')}%" if holder.get("available") else "股东户数没取到")

    fam = dragon.get("famous_seats") or []
    d_score = min(dragon.get("count_30d", 0), 3) * 3 + (3 if fam else 0)
    add("dragon_active", "龙虎榜活跃", min(d_score, CONTROL_WEIGHTS["dragon_active"]), CONTROL_WEIGHTS["dragon_active"], "",
        f"近 30 天上榜 {dragon.get('count_30d', 0)} 次" + (f";席位库匹配:{'、'.join(fam)}" if fam else ""))

    fs = flow.get("score")
    add("flow_settled", "主力资金沉淀", round((fs or 0) * CONTROL_WEIGHTS["flow_settled"]), CONTROL_WEIGHTS["flow_settled"], "",
        f"近 {flow.get('days', 0)} 日主力净流入合计 {flow.get('main_net_total_yuan')} 元" if flow.get("available") else "资金流没取到")

    total = sum(int(i["score"]) for i in items)
    return total, items


def monster_score(f: dict[str, Any], quote: Optional[dict], dragon: dict[str, Any]) -> tuple[int, list[dict]]:
    """妖股特征分 0–100:小市值 + 低价 + 高换手 + 连板热度 + 知名席位。证据逐项给。"""
    items: list[dict] = []
    fm = _num((quote or {}).get("float_mcap_yi"))
    s_cap = 0
    if fm is not None:
        s_cap = 30 if fm <= 60 else 20 if fm <= 120 else 0
    items.append({"key": "small_cap", "label": "流通市值小", "score": s_cap, "max": 30, "unit": "亿元", "note": f"流通市值 {fm}" if fm is not None else "行情没取到"})

    price = _num((quote or {}).get("price"))
    s_price = 0
    if price is not None:
        s_price = 15 if price <= 10 else 8 if price <= 20 else 0
    items.append({"key": "low_price", "label": "绝对股价低", "score": s_price, "max": 15, "unit": "元", "note": f"现价 {price}" if price is not None else "行情没取到"})

    turn = _num((quote or {}).get("turnover_pct"))
    s_turn = 0
    if turn is not None:
        s_turn = 25 if 15 <= turn <= 30 else 15 if turn > 30 else 10 if turn >= 10 else 0
    items.append({"key": "high_turnover", "label": "换手率高位", "score": s_turn, "max": 25, "unit": "%", "note": f"当日换手 {turn}%(妖股启动前常见 15–30%;单日数,连续性看日 K)" if turn is not None else "行情没取到"})

    zt = f.get("est_limit_up_days_20d", 0)
    s_zt = 30 if zt >= 5 else 20 if zt >= 3 else 10 if zt >= 2 else 0
    items.append({"key": "hot_boards", "label": "连板热度", "score": s_zt, "max": 30, "unit": "天", "note": f"近 20 日估算涨停 {zt} 天;{f.get('est_limit_up_basis', '')}"})

    fam = dragon.get("famous_seats") or []
    s_fam = 20 if fam else 0
    items.append({"key": "famous_seat", "label": "知名席位上榜", "score": s_fam, "max": 20, "unit": "", "note": f"席位库匹配:{'、'.join(fam)}" if fam else "最近一次龙虎榜无席位库匹配(未上榜或都是普通席位)"})
    return sum(int(i["score"]) for i in items), items


# ---------------------------------------------------------------- 汇总

def scan(code: str, name: str, kline: list[dict], chip: Optional[dict], dragon: Optional[dict], blocks: Optional[list[dict]],
         holders: Optional[list[dict]], flows: Optional[list[dict]], quote: Optional[dict], famous_seats: Optional[list[str]] = None) -> dict:
    """全部输入就绪后的一次扫描。任何一块缺失都不拦整体:对应特征给 0 分并如实写原因。"""
    f = kline_features(kline)
    c = chip_features(chip)
    h = holder_feature(holders)
    fl = flow_feature(flows)
    b = block_feature(blocks)
    d = dragon_feature(dragon, famous_seats)
    stage = classify_stage(f, c)
    cs, cs_items = control_score(f, c, h, d, fl)
    ms, ms_items = monster_score(f, quote, d)
    notes: list[str] = []
    if not f.get("days") or f["days"] < 60:
        notes.append("日线不足 60 根,量价与阶段判定不可靠")
    if not c.get("available"):
        notes.append("筹码分布没取到(baostock 不覆盖或窗口内无有效 K):筹码特征缺")
    last = kline[-1] if kline else {}
    evidence = [
        {"field": "as_of", "value": str(last.get("date", "")), "unit": "", "note": "最后一根日 K 的日期(前复权)"},
        {"field": "close", "value": _num(last.get("close")), "unit": "元", "note": "最新收盘(前复权口径)"},
        {"field": "position_250d", "value": f.get("position_250d"), "unit": "", "note": "0 = 一年低点,1 = 一年新高"},
        {"field": "block_trades_90d", "value": b.get("count"), "unit": "笔", "note": f"累计 {b.get('amount_wan_total')} 万元,折价(≤-5%){b.get('discount_count')} 笔" if b.get("available") else "大宗没取到"},
        *[{"field": f"control_{i['key']}", "value": i["score"], "unit": f"/{i['max']}", "note": f"{i['label']}:{i['note']}"} for i in cs_items],
        *[{"field": f"monster_{i['key']}", "value": i["score"], "unit": f"/{i['max']}", "note": f"{i['label']}:{i['note']}"} for i in ms_items],
    ]
    return {
        "code": code, "name": name, "stage": stage, "intent_note": STAGE_INTENTS[stage],
        "control_score": cs, "monster_score": ms,
        "features": {k: v for k, v in f.items() if k != "note"},
        "chips": c, "holders": h, "flow": fl, "blocks": b, "dragon": d,
        "score_items": {"control": cs_items, "monster": ms_items},
        "evidence": evidence,
        "notes": notes,
        "disclaimer": "量价筹码的统计特征归类,不构成资金主体身份认定,更不是买卖建议。",
    }
