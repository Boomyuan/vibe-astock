# A股早报自动化 — 执行记录

## 2026-10-26 17:20(首次运行)
- 运行时刻非 8:30,属首次触发。数据基准取 A股 2026-10-26 收盘(当日已收盘,交易日历确认 last_trading_day=2026-10-26),外盘取 2026-10-23 美股收盘。
- 成功端点:fetch_trade_calendar(legacy 脚本,需 --symbol 000001)、em_zt_pool / em_zb_pool / em_dt_pool、cn_shortline_daily(含 10-23 对比日)、cn_shortline_ladder、sina_board_flow(行业+概念)、tx_quotes_batch(A股指数与美股指数)、cls_telegraph、macro_calendar、cn_commodity_futures(SC0/AU0)、sge_spot、fx_rates。
- 失败/缺口:
  - `em_board_fund_flow` 完全失败:push2.eastmoney.com 与 push2delay.eastmoney.com 在本机均不可达(curl 000 / ProxyError / RemoteDisconnected),已用备源 `sina_board_flow` 替代。注意两口径不同(新浪=流入−流出,东财=主力净额),报告中必须声明不可直接比较。
  - 费半 SOX 无源:腾讯 qt 不收录(usSOX/.SOX 无效)、雅虎 ^SOX 被 ticker 校验拒绝、东财 push2 不可达。可用代理:usSOXX / usSMH(腾讯批量行情可用)。
  - 美元指数无源:腾讯 usDXY 无效、雅虎 DX-Y.NYB 返回 403。
  - WTI/COMEX 金/布油无登记端点;只能用 INE 原油 SC0、上金所 Au99.99。
  - `cn_commodity_futures` 的 mapper 单位标 "元/吨",但 AU0=862.58 与 sge Au99.99=861.41 元/克一致 → AU/SC 实际单位是 元/克、元/桶,端点 unit 字段不可信,引用时要自己核对。
  - 解禁无全市场端点(em_lockup_expiry 只支持单只代码)。
- 坑:`fetch/<id>.json` 按端点 id 命名,同一端点跑两次会互相覆盖(industry 被 concept 覆盖),不同参数要分 out-dir。
- 结论要点:情绪一日内退潮(晋级率 37.5%→11.4%、炸板率 12.8%→29.5%、高度 6→4 板),但指数分化(上证 +0.19% / 创业板 −1.71%),资金从电子器件、军工流向金融/央企。

## 下次运行待办
- 先跑 fetch_trade_calendar 定基准日,不要假设"上一交易日"。
- em_board_fund_flow 若仍失败,直接走 sina_board_flow,并在报告里注明口径差异。
- 8:30 档运行时,外盘应取当日凌晨美股收盘(本次因下午运行取的是前一交易日)。
