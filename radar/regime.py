"""指数级牛熊判定(确定性规则,纯计算 + 东财指数日线)。

口径:
- 状态只用**均线与位置**这类可复核的规则,不做预测:
    bull       收盘在 250 日年线上方,且年线自身近 20 日走平转上 —— 牛市格局;
    bull_watch 收盘在年线上方但年线仍向下 —— 站上年线、疑似转折,防假突破;
    bear       收盘在年线下方、60 日线也在年线下方且年线向下 —— 熊市弱势;
    range      其余(含近 120 日反复穿越年线 ≥ 3 次:反复穿越 = 震荡市)。
- 量能(20 日均成交额 / 250 日均成交额)与两融趋势只做附注,不改变状态。
- 短线情绪态(冰点 / 退潮 / 分歧 / 高潮 / 启动 / 发酵)来自既有端点 cn_shortline_state,
  由 orchestrator 的视图合并成「中线牛熊 × 短线情绪」两轴,不在这里重复实现。
"""
from __future__ import annotations

from typing import Any, Optional

# 东财 secid:上证指数 / 深证成指 / 创业板指
TREND_INDICES: tuple[tuple[str, str], ...] = (("1.000001", "上证指数"), ("0.399001", "深证成指"), ("0.399006", "创业板指"))
STATES = ("bull", "bull_watch", "range", "bear")
STATE_LABELS = {"bull": "牛市格局", "bull_watch": "站上年线·观察", "range": "宽幅震荡", "bear": "熊市弱势"}


def _mean(xs: list[float]) -> Optional[float]:
    return sum(xs) / len(xs) if xs else None


def ma(xs: list[float], n: int) -> Optional[float]:
    """最近 n 个值的均值;不足 n 个给 None(不拿短窗口冒充)。"""
    return _mean(xs[-n:]) if len(xs) >= n else None


def index_state(closes: list[float], amounts: list[float]) -> dict[str, Any]:
    """单条指数的状态判定(升序收盘价 + 成交额)。少于 270 根只给描述不给状态。"""
    out: dict[str, Any] = {"days": len(closes)}
    if len(closes) < 270:
        out["note"] = f"有效日线 {len(closes)} 根,不足 270 根,牛熊状态不判定(只描述)"
        return out
    close = closes[-1]
    ma250, ma60 = ma(closes, 250), ma(closes, 60)
    if ma250 is None or ma60 is None:      # len ≥ 270 时到不了这里;mypy 的窄化需要显式守卫
        out["note"] = "均线算不出,状态不判定"
        return out
    ma250_prev = _mean(closes[-270:-20]) if len(closes) >= 270 else None
    above = close > ma250
    slope_up = bool(ma250_prev is not None and ma250 >= ma250_prev)
    hi250, lo250 = max(closes[-250:]), min(closes[-250:])
    # 近 120 日穿越年线的次数(防假突破:反复穿越按震荡市处理)
    crossings = 0
    for i in range(max(250, len(closes) - 120), len(closes)):
        m = _mean(closes[max(0, i - 250):i])
        if m and (closes[i] > m) != (closes[i - 1] > m):
            crossings += 1
    if crossings >= 3:
        state = "range"
    elif above and slope_up:
        state = "bull"
    elif above:
        state = "bull_watch"
    elif ma60 and ma250 and ma60 < ma250 and not slope_up:
        state = "bear"
    else:
        state = "range"
    vol_ratio = None
    a20, a250 = _mean(amounts[-20:]), _mean(amounts[-250:])
    if a20 is not None and a250:
        vol_ratio = round(a20 / a250, 2)
    out.update({
        "state": state, "state_label": STATE_LABELS[state], "close": round(close, 2),
        "ma250": round(ma250, 2), "ma60": round(ma60, 2), "above_ma250": above, "ma250_slope_up": slope_up,
        "high_250d": round(hi250, 2), "low_250d": round(lo250, 2),
        "drawdown_from_high_pct": round((close / hi250 - 1) * 100, 2),
        "gain_from_low_pct": round((close / lo250 - 1) * 100, 2),
        "crossings_120d": crossings, "volume_ratio_20_250": vol_ratio,
        "note": "规则判定:年线 = 250 日均线;反复穿越年线的市场按震荡市处理,防单点假突破",
    })
    return out


def margin_note(rows: list[dict]) -> dict[str, Any]:
    """两融余额近 20 日的方向(上行 / 下行 / 走平):只做附注。rows 新 → 旧。"""
    vals: list[float] = []
    for r in rows[:20]:
        raw = r.get("rzrqye")
        if raw is None:
            continue
        try:
            vals.append(float(raw))
        except (TypeError, ValueError):
            continue
    if len(vals) < 10:
        return {"available": False, "note": "两融历史不足 10 天,趋势不给"}
    new, old = _mean(vals[:5]) or 0.0, _mean(vals[-5:]) or 1.0
    chg = (new / old - 1) * 100 if old else None
    trend = "上行" if chg is not None and chg > 0.5 else "下行" if chg is not None and chg < -0.5 else "走平"
    return {"available": True, "trend": trend, "chg_pct_10d": round(chg, 2) if chg is not None else None,
            "note": "近 20 日两融余额首尾各 5 天均值之比;T 日数据 T+1 发布"}


def regime_index() -> dict:
    """三条主要指数的牛熊状态 + 两融附注。一条指数失败不拖整体;全失败才抛错。"""
    from sources.eastmoney import _index_daily, market_margin_history

    indices, failed = [], []
    for secid, name in TREND_INDICES:
        try:
            rows = _index_daily(secid, 320)
            closes = [r["close"] for r in rows if r.get("close") is not None]
            amounts = [r.get("amount") or 0.0 for r in rows]
            s = index_state(closes, amounts)
            s.update({"code": secid.split(".")[1], "name": name})
            indices.append(s)
        except Exception as e:  # noqa: BLE001  单条失败如实记下,其余照常
            failed.append({"code": secid, "name": name, "error": f"{type(e).__name__}: {str(e)[:100]}"})
    if not indices:
        raise RuntimeError("三条指数日线一条都没取到:" + ";".join(f"{f['name']} {f['error']}" for f in failed)[:300])
    margin: dict[str, Any] = {"available": False}
    try:
        margin = margin_note(market_margin_history(60))
    except Exception as e:  # noqa: BLE001  两融只是附注,失败不拦整体
        margin = {"available": False, "note": f"两融历史取不到:{type(e).__name__}"}
    sh = next((i for i in indices if i.get("code") == "000001"), indices[0])
    return {
        "indices": indices, "failed": failed,
        "overall": {"code": sh.get("code"), "name": sh.get("name"), "state": sh.get("state"), "state_label": sh.get("state_label"),
                    "note": "以上证指数为准;深成指 / 创业板指只作对照"},
        "margin": margin,
        "disclaimer": "均线与位置的规则判定,是**当下状态的描述**,不是对方向的预测,更不是买卖建议。",
    }
