/**
 * 庄股扫描:单股 / 批量的控盘特征与阶段归类(python radar.cli 的 banker 动作做计算)。
 *
 * - 输入全是公开数据:东财日 K(前复权)、baostock 筹码分布、龙虎榜、大宗、股东户数、主力资金流。
 * - 结果按 (日期, 代码) 缓存在 `<数据目录>/radar/banker/<日期>/<代码>.json`:当天再看不重算;
 *   收盘后的量价才算「定稿」,盘中扫描的是进行时,页面要如实标注。
 * - 🔴 输出是量价筹码的**统计特征归类**,不构成资金主体身份认定,更不是买卖建议 —— 措辞在 python 侧固定,这里原样透传。
 */
import { ServiceError, ledgerSnapshot, runTool, type ServiceContext } from "../../service.ts";
import { clockOf } from "../shortline/intraday.ts";
import { myStocks } from "../shortline/watch.ts";
import { readBankerScan, saveBankerScan, scannedCodes, unwrapTool, type BankerResult } from "./store.ts";

export const BANKER_BATCH_MAX = 15;      // python 侧同样封顶;东财全局串行限速,每只约 10 秒
export const BANKER_TOOL = "banker_scan";

type RunTool = typeof runTool;

export interface BankerView {
  date: string;
  clock: string;
  code: string | null;
  result: BankerResult | null;
  scanned_today: string[];
  notes: string[];
  source: string;
}

/** run:`?code=600519&date=YYYY-MM-DD`。不给 code 只回当天已扫过的清单。只读缓存,不触发计算。 */
export async function radarBankerRun(ctx: ServiceContext, query: Record<string, string>): Promise<BankerView> {
  const { day, hms } = clockOf(new Date());
  const date = query.date || day;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ServiceError("bad_query", "date 要写成 YYYY-MM-DD");
  const code = (query.code ?? "").trim();
  const scanned = scannedCodes(ctx.dataRoot, date);
  let result: BankerResult | null = null;
  const notes: string[] = [];
  if (code) {
    if (!/^\d{6}$/.test(code)) throw new ServiceError("bad_query", "code 要是 6 位 A 股代码");
    result = readBankerScan(ctx.dataRoot, date, code);
    if (!result) notes.push(`${code} 在 ${date} 还没扫过:点「扫描」现算一次(约 10 秒,当天再看不重算)`);
    else if (date === day) notes.push("盘中扫描的是进行时:收盘后的量价才算定稿,收盘后可重扫一次");
  }
  return {
    date, clock: hms, code: code || null, result,
    scanned_today: scanned.slice(0, 100),
    notes,
    source: "东财日 K(前复权)× baostock 筹码分布 × 龙虎榜 × 大宗 × 股东户数(季) × 主力资金流;规则见 radar/banker.py",
  };
}

async function scanCodes(ctx: ServiceContext, codes: string[], runToolOf: RunTool, signal: AbortSignal, day: string): Promise<{ scanned: BankerResult[]; failed: { code: string; error: string }[]; requested: number; note?: string }> {
  const raw = unwrapTool<{ scanned: BankerResult[]; failed: { code: string; error: string }[]; requested: number; note?: string }>(
    "庄股扫描", await runToolOf(ctx, BANKER_TOOL, { action: "banker_batch", codes }, signal),
  );
  for (const s of raw.scanned) saveBankerScan(ctx.dataRoot, day, s);
  return raw;
}

/** act:
 * - `{action:"scan", code}`          扫一只(约 10 秒),落盘缓存;
 * - `{action:"scan_batch", codes}`   扫 ≤15 只(单次上限由 python 控制),逐只落盘;
 * - `{action:"scan_watchlist"}`      台账自选 + 持仓里的 A 股(≤15 只)扫一遍。
 */
export async function radarBankerAct(ctx: ServiceContext, body: Record<string, unknown>, signal: AbortSignal, deps: { tool?: RunTool; clock?: () => Date } = {}): Promise<Record<string, unknown>> {
  const runToolOf = deps.tool ?? runTool;
  const clock = deps.clock ?? (() => new Date());
  const { day } = clockOf(clock());
  const action = String(body.action ?? "");
  if (action === "scan") {
    const code = String(body.code ?? "").trim();
    if (!/^\d{6}$/.test(code)) throw new ServiceError("bad_request", "code 要是 6 位 A 股代码");
    const raw = unwrapTool<{ scanned: BankerResult[]; failed: { code: string; error: string }[] }>(
      "庄股扫描", await runToolOf(ctx, BANKER_TOOL, { action: "banker_batch", codes: [code] }, signal),
    );
    const failed = raw.failed[0];
    if (failed) throw new ServiceError("tool_failed", `${code}:${failed.error}`);
    const result = raw.scanned[0];
    if (!result) throw new ServiceError("bad_tool", "扫描说成功但没有结果");
    saveBankerScan(ctx.dataRoot, day, result);
    return { action, date: day, result };
  }
  if (action === "scan_batch" || action === "scan_watchlist") {
    let codes: string[] = [];
    if (action === "scan_batch") {
      codes = Array.isArray(body.codes) ? body.codes.map((c) => String(c).trim()) : [];
      if (!codes.length) throw new ServiceError("bad_request", "codes 要是非空数组");
    } else {
      const snap = ledgerSnapshot(ctx);
      const { holdings, watch } = myStocks(snap.records, snap.issues);
      codes = [...new Set([...holdings, ...watch].map((x) => x.code))].slice(0, BANKER_BATCH_MAX);
      if (!codes.length) throw new ServiceError("bad_request", "台账里没有 A 股自选或持仓,先去「我的股票」加几只");
    }
    const raw = await scanCodes(ctx, codes, runToolOf, signal, day);
    return { action, date: day, scanned: raw.scanned.map((s) => ({ code: s.code, name: s.name, stage: s.stage, control_score: s.control_score, monster_score: s.monster_score })),
             failed: raw.failed, requested: raw.requested, note: raw.note ?? null };
  }
  throw new ServiceError("bad_request", "action 只能是 scan / scan_batch / scan_watchlist");
}
