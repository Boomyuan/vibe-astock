/**
 * 牛熊周期视图:指数级牛熊状态(规则判定,python radar.cli 的 regime 动作)
 * × 短线情绪温度(既有端点 cn_shortline_cycle)→ 两轴面板 + 打法手册。
 *
 * 两根轴是**正交**的:熊市里也有情绪高潮,牛市里也有冰点 —— 面板同时给出,分开看。
 * run 只读上游与缓存(结果 10 分钟内复用,不重复起 python 进程),没有写动作。
 */
import { ServiceError, fetchEndpoint, runTool, type FetchResult, type ServiceContext } from "../../service.ts";
import { clockOf } from "../shortline/intraday.ts";
import { playbookOfRegime, PLAYBOOKS_DISCLAIMER } from "./playbooks.ts";
import { unwrapTool, type CycleResult, type RegimeResult } from "./store.ts";

const CACHE_MS = 10 * 60_000;
type Fetch = (ctx: ServiceContext, req: Parameters<typeof fetchEndpoint>[1]) => Promise<Pick<FetchResult, "envelope">>;
type RunTool = typeof runTool;

/** 信封 extra.result → 对象(watch.ts 里的 resultOf 没导出,这里就地写一个同口径的) */
const resultOf = (env: unknown): Record<string, unknown> | null => {
  const r = (env as { extra?: { result?: unknown } } | null)?.extra?.result;
  return r && typeof r === "object" && !Array.isArray(r) ? (r as Record<string, unknown>) : null;
};

interface CacheEntry { at: number; data: RegimeResult }
const caches = new Map<string, CacheEntry>();

/** 测试用:清空牛熊缓存 */
export function resetRegimeCache(): void {
  caches.clear();
}

export interface RegimeView {
  date: string;
  regime: RegimeResult;
  shortline: { date: string | null; score: number | null; pctile: number | null; rising: boolean | null; trough_days_ago: number | null; trend: string | null };
  playbooks: ReturnType<typeof playbookOfRegime>;
  disclaimer: string;
  notes: string[];
  source: string;
}

async function regimeOf(ctx: ServiceContext, runToolOf: RunTool, signal: AbortSignal): Promise<RegimeResult> {
  const hit = caches.get(ctx.dataRoot);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  const data = unwrapTool<RegimeResult>("牛熊周期", await runToolOf(ctx, "radar_regime", { action: "regime" }, signal));
  caches.set(ctx.dataRoot, { at: Date.now(), data });
  return data;
}

async function shortlineCycle(ctx: ServiceContext, fetch: Fetch, signal: AbortSignal): Promise<{ view: RegimeView["shortline"]; note: string | null }> {
  try {
    const r = await fetch(ctx, { endpoint: "cn_shortline_cycle", signal });
    const result = resultOf(r.envelope) as CycleResult | null;
    if (!result) return { view: { date: null, score: null, pctile: null, rising: null, trough_days_ago: null, trend: null }, note: "短线情绪周期没取到" };
    const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return {
      view: {
        date: typeof result.date === "string" ? result.date : null,
        score: num(result.score), pctile: num(result.pctile), rising: typeof result.rising === "boolean" ? result.rising : null,
        trough_days_ago: num(result.trough_days_ago), trend: typeof result.trend === "string" ? result.trend : null,
      },
      note: null,
    };
  } catch (e) {
    if (signal.aborted) throw e;
    return { view: { date: null, score: null, pctile: null, rising: null, trough_days_ago: null, trend: null }, note: `短线情绪周期没取到:${e instanceof Error ? e.message : String(e)}` };
  }
}

/** run:`GET /view/radar_regime`。只读;短线情绪的取数失败不拦牛熊面板。 */
export async function radarRegimeRun(ctx: ServiceContext, _query: Record<string, string>, signal: AbortSignal, deps: { tool?: RunTool; fetch?: Fetch } = {}): Promise<RegimeView> {
  void _query;
  const notes: string[] = [];
  let regime: RegimeResult;
  try {
    regime = await regimeOf(ctx, deps.tool ?? runTool, signal);
  } catch (e) {
    if (signal.aborted) throw e;
    throw new ServiceError("tool_failed", `牛熊判定没跑成:${e instanceof Error ? e.message : String(e)}`);
  }
  const { view: shortline, note } = await shortlineCycle(ctx, deps.fetch ?? fetchEndpoint, signal);
  if (note) notes.push(note);
  for (const f of regime.failed) notes.push(`${f.name}日线没取到(${f.error}),只描述其余指数`);
  if (regime.margin.available === false && regime.margin.note) notes.push(regime.margin.note);
  return {
    date: clockOf(new Date()).day,
    regime,
    shortline,
    playbooks: playbookOfRegime(regime),
    disclaimer: `${regime.disclaimer} ${PLAYBOOKS_DISCLAIMER}`,
    notes,
    source: "指数 250/60 日均线规则判定(python radar/regime.py)+ 情绪周期 cn_shortline_cycle;打法手册是静态的历史规律归纳",
  };
}
