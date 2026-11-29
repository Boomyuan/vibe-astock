"""雷达的 JSON 入口 —— 界面与命令行共用这一个(模式与 backtest.cli 相同)。

    echo '{"action":"banker","code":"600519"}'   | python -m radar.cli
    echo '{"action":"banker_batch","codes":["600519","000001"]}' | python -m radar.cli
    echo '{"action":"seats","date":"2026-11-27"}' | python -m radar.cli
    echo '{"action":"regime"}'                    | python -m radar.cli

stdout 只出一份 JSON:

    {"ok": true,  "result": {...}}   跑完了
    {"ok": false, "error": "..."}    真出错了

单个输入坏掉不拦批量:banker_batch 里失败的那只给 {"code":..., "error":...},其余照常。
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backtest.stdio_utf8 import force_utf8_stdio  # noqa: E402

MAX_BATCH = 15


def _public_error(exc: Exception) -> str:
    """只留能行动的原因,不带本地路径 / 远程地址 / 凭据(与 backtest.cli 同一口径)。"""
    message = str(exc)
    message = re.sub(r"https?://\S+", "[远程地址]", message)
    message = re.sub(r"(?:[A-Za-z]:[\\/]|/(?:Users|home|tmp|private|var|opt)/)[^\s，；。]+", "[本地路径]", message)
    message = re.sub(r"(?i)(?:api[_-]?key|token|authorization|password)\s*[:=]\s*\S+", "[凭据已隐藏]", message)
    return message[:1200]


def _catalog() -> dict:
    """能力说明:原样进模型上下文(界面与引导式工具用),措辞要过产品红线 —— 只描述统计,不指导操作。"""
    return {
        "summary": "雷达(radar.cli):盘中实战的确定性分析。只读公开行情与盘后数据,不用模型;输出统计特征与观察清单,不预测走势、不构成操作指引。",
        "actions": {
            "banker": {
                "input": {"code": "6 位 A 股代码(单次一只)"},
                "output": "控盘特征分 0–100、妖股特征分 0–100、阶段印象(吸筹 / 洗盘 / 拉升 / 出货 / 高位警戒 / 无明显特征)、逐项证据与缺失说明",
                "note": "输入是日 K、筹码分布、龙虎榜、大宗、股东户数(季)、主力资金流;输出是量价筹码的统计特征归类,不是资金主体身份认定",
            },
            "banker_batch": {
                "input": {"codes": "6 位代码数组,单次至多 15 只"},
                "output": "逐只的同上结果;单只失败隔离成 {code, error},不影响其余",
                "note": "东财全局串行限速,每只约 10 秒",
            },
            "seats": {
                "input": {"date": "YYYY-MM-DD(不给 = 最近一个已收盘交易日)"},
                "output": "当日龙虎榜席位聚合(买 / 卖 / 净额)、席位库匹配(公开报道口径,可自行维护)、次日溢价(净买额加权;次一交易日盘后包没出时如实说待补)",
                "note": "席位溢价是统计描述,不是胜率承诺",
            },
            "regime": {
                "input": {},
                "output": "上证 / 深成 / 创业板的 250 日与 60 日均线状态(牛市格局 / 站上年线观察 / 宽幅震荡 / 熊市弱势)、穿越年线次数、量能比、两融趋势附注",
                "note": "均线规则判定的是当下状态,不是方向预测",
            },
            "telegraph": {
                "input": {},
                "output": "财联社电报 + 华尔街见闻 7×24 快讯(时间 / 标题 / 正文 / 来源),新 → 旧",
                "note": "单源挂了记 errors,另一源照常",
            },
        },
        "boundaries": "所有输出都只描述公开数据的统计口径与出处;不预测、不排序荐股、不给操作指令。",
    }


def _norm_code(code: str) -> tuple[str, str]:
    from common import norm_ticker
    digits, market = norm_ticker(str(code).strip(), stock_only=True)
    return digits, market


def _optional(fn, *args, note: str, notes: list[str]) -> Any:
    """取一块数据;失败不拦整体,原因如实写进 notes。"""
    try:
        return fn(*args)
    except Exception as e:  # noqa: BLE001  取数层的异常种类太多,统一按"这块没取到"处理
        notes.append(f"{note}没取到({type(e).__name__}: {str(e)[:80]})")
        return None


def fetch_banker_inputs(code: str) -> dict:
    """一只股票的全部输入。每块独立取,失败的块留 None + 原因,不编数。"""
    from sources.baostock_src import baostock_chip_distribution
    from sources.eastmoney import block_trade, dragon_tiger_board, eastmoney_kline, holder_num_change, stock_fund_flow_120d
    from sources.tencent import tencent_quotes

    digits, market = _norm_code(code)
    notes: list[str] = []
    kline_df = _optional(eastmoney_kline, digits, "day", "qfq", 300, note="东财日 K", notes=notes)
    kline = [dict(r) for r in kline_df.to_dict("records")] if kline_df is not None else []
    dragon = _optional(dragon_tiger_board, digits, None, 30, note="龙虎榜", notes=notes)
    blocks = _optional(block_trade, digits, 20, note="大宗交易", notes=notes)
    holders = _optional(holder_num_change, digits, 10, note="股东户数", notes=notes)
    flows = _optional(stock_fund_flow_120d, digits, note="主力资金流", notes=notes)
    chip = _optional(baostock_chip_distribution, digits, None, None, 1.0, note="筹码分布(baostock)", notes=notes)
    from common import tencent_code
    quotes = _optional(tencent_quotes, [tencent_code(digits, market)], note="实时行情", notes=notes)
    quote = next(iter(quotes.values()), None) if quotes else None
    if not kline:
        raise RuntimeError(f"{code} 连日 K 都没取到,扫描无从谈起")
    fam: list[str] = []
    if dragon:
        from radar.seats import match_famous
        names = [s.get("name", "") for s in (dragon.get("seats") or {}).get("buy", [])] + \
                [s.get("name", "") for s in (dragon.get("seats") or {}).get("sell", [])]
        fam = match_famous([n for n in names if n])
    name = (quote or {}).get("name") or digits
    return {"digits": digits, "market": market, "name": name, "kline": kline, "chip": chip, "dragon": dragon,
            "blocks": blocks, "holders": holders, "flows": flows, "quote": quote, "famous_seats": fam, "notes": notes}


def run_banker(code: str) -> dict:
    from radar.banker import scan as banker_scan
    inp = fetch_banker_inputs(code)
    out = banker_scan(inp["digits"], inp["name"], inp["kline"], inp["chip"], inp["dragon"], inp["blocks"],
                      inp["holders"], inp["flows"], inp["quote"], inp["famous_seats"])
    out["notes"] = inp["notes"] + out["notes"]
    out["data_window"] = {"kline_days": len(inp["kline"]), "chip_days": (inp["chip"] or {}).get("days") if isinstance(inp["chip"], dict) else None}
    return out


def run_banker_batch(codes: list[str]) -> dict:
    codes = [str(c).strip() for c in codes if str(c).strip()][:MAX_BATCH]
    if not codes:
        raise ValueError("codes 不能为空(单次最多 %d 只)" % MAX_BATCH)
    results, errors = [], []
    for c in codes:
        try:
            results.append(run_banker(c))
        except Exception as e:  # noqa: BLE001  单只失败不影响其余
            errors.append({"code": c, "error": _public_error(e)})
    return {"scanned": results, "failed": errors, "requested": len(codes),
            "note": f"单次最多 {MAX_BATCH} 只;东财全局串行限速,每只约 10 秒,批量请分多次调"}


def main() -> None:
    force_utf8_stdio()
    try:
        body = json.loads(sys.stdin.read() or "{}")
        if not isinstance(body, dict):
            raise ValueError("请求体必须是 JSON 对象")
        # 能力说明:任何 python 环境都要能答(不 import 取数层,heavy imports 全部延迟到各 action 里)
        if body.get("action") == "catalog" or body.get("catalog"):
            json.dump({"ok": True, "catalog": _catalog()}, sys.stdout, ensure_ascii=False)
            return
        action = str(body.get("action", ""))
        if action == "banker":
            code = str(body.get("code", "")).strip()
            if not code:
                raise ValueError("banker 需要 code(6 位 A 股代码)")
            result = run_banker(code)
        elif action == "banker_batch":
            codes = body.get("codes")
            if not isinstance(codes, list):
                raise ValueError("banker_batch 需要 codes 数组")
            result = run_banker_batch([str(c) for c in codes])
        elif action == "seats":
            date = str(body.get("date", "")).strip() or None
            if date is not None and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
                raise ValueError("date 要写成 YYYY-MM-DD,或不传(默认最近一个能算的日子)")
            if date is None:
                from sources.shortline import latest_settled_session
                date = latest_settled_session()
                if date is None:
                    raise RuntimeError("最近一个已收盘的交易日取不到,seats 需要 date")
            from radar.seats import seats_with_premium
            result = seats_with_premium(date)
        elif action == "regime":
            from radar.regime import regime_index
            result = regime_index()
        elif action == "telegraph":
            from radar.feed import telegraph
            result = telegraph()
        else:
            raise ValueError(f"action 只支持 banker / banker_batch / seats / regime / telegraph / catalog,收到:{action!r}")
        json.dump({"ok": True, "result": result}, sys.stdout, ensure_ascii=False)
    except Exception as exc:  # noqa: BLE001  统一出口:界面只看 ok / error
        json.dump({"ok": False, "error": _public_error(exc)}, sys.stdout, ensure_ascii=False)
        sys.exit(0)     # 出错也是"跑完了、给了结论",退出码 0;真正的进程级崩溃才交给非零


if __name__ == "__main__":
    main()
