"""雷达(Radar)—— 盘中实战的确定性分析包:庄股扫描、席位溢价、指数牛熊。

与 `backtest/` 同一模式:纯计算 + 取数层(sources/)公开接口,JSON 进 JSON 出
(`python -m radar.cli`),由 orchestrator 的垂类工具(POST /tool/…)调用。

三条铁律(与仓库方法论一致):
- 只输出统计特征与历史规律,**不构成身份认定,更不是买卖建议**;
  「有庄迹象」的准确说法是「量价 / 筹码 / 席位特征符合常被归为控盘的形态」。
- 缺的数据留 None 并写进 notes,不编数、不用 0 顶替。
- 所有可复现计算拆成纯函数放在本包,radar/tests/ 用合成数据覆盖,不联网。
"""
# 取数层在 .agents/skills/data-access/scripts/(backtest/ 各模块逐文件插 sys.path 的同款做法,
# 这里统一在包初始化时插一次,radar 下所有模块都能 import sources / common)。
import sys as _sys
from pathlib import Path as _Path

_SCRIPTS = _Path(__file__).resolve().parents[1] / ".agents" / "skills" / "data-access" / "scripts"
if _SCRIPTS.is_dir() and str(_SCRIPTS) not in _sys.path:
    _sys.path.insert(0, str(_SCRIPTS))
