/**
 * 席位雷达:龙虎榜营业部(席位)聚合、席位库匹配与次日溢价。
 *
 * - 数据由 `radar_seats` 工具(python radar.cli 的 seats 动作)取:东财数据中心席位明细 + 通达信盘后包算次日溢价;
 *   17:35 的定时任务每天存一份,历史文件就在 `<数据目录>/radar/seats/<日期>.json`。
 * - 「席位溢价」= 席位净买入的股票**次一交易日**的平均涨幅(净买额加权):是统计描述,不是胜率承诺,更不是建议。
 * - run 只读已落盘的文件做跨日汇总;act(fetch / backfill)才取数与写盘。
 */
import { ServiceError, runTool, type ServiceContext } from "../../service.ts";
import type { JobResult } from "../../notify.ts";
import { datedFiles, readSeatDay, saveSeatDay, unwrapTool, type SeatDayResult, type SeatRow } from "./store.ts";

export const SEATS_WINDOW = 30;          // 跨日汇总默认看最近多少个落盘日
export const BACKFILL_MAX = 5;           // 一次最多补算几天的溢价(每天要下载全市场盘后包,约 3MB / 天)
export const SEATS_TOOL = "radar_seats";

type RunTool = typeof runTool;

export interface SeatStat {
  seat: string;
  tags: string[];
  count: number;
  net_total_wan: number | null;
  premium_days: number;
  premium_avg_pct: number | null;
  premium_win_rate: number | null;
}

/** 跨日落盘文件 → 每条席位的活跃度与溢价汇总(只用已经算出溢价的日子)。 */
export function seatStats(files: { date: string; result: SeatDayResult }[], window: number): SeatStat[] {
  const acc = new Map<string, { seat: string; tags: string[]; count: number; net: number | null; prem: { pct: number; win: number; n: number }[] }>();
  for (const { result } of files.slice(0, window)) {
    if (result.empty || !result.seats) continue;
    for (const s of result.seats) {
      const a = acc.get(s.seat) ?? { seat: s.seat, tags: s.tags, count: 0, net: null, prem: [] };
      a.count += 1;
      if (s.net_wan !== null) a.net = (a.net ?? 0) + s.net_wan;
      if (typeof s.next_premium_pct === "number" && typeof s.premium_win_rate === "number") {
        a.prem.push({ pct: s.next_premium_pct, win: s.premium_win_rate, n: s.premium_stocks ?? 1 });
      }
      acc.set(s.seat, a);
    }
  }
  const out: SeatStat[] = [];
  for (const a of acc.values()) {
    const avg = a.prem.length ? a.prem.reduce((t, p) => t + p.pct, 0) / a.prem.length : null;
    const win = a.prem.length ? a.prem.reduce((t, p) => t + p.win, 0) / a.prem.length : null;
    out.push({
      seat: a.seat, tags: a.tags, count: a.count,
      net_total_wan: a.net === null ? null : Math.round(a.net * 10) / 10,
      premium_days: a.prem.length,
      premium_avg_pct: avg === null ? null : Math.round(avg * 100) / 100,
      premium_win_rate: win === null ? null : Math.round(win * 100) / 100,
    });
  }
  // 名气不大但常上榜的也值得看:按上榜天数降序
  out.sort((a, b) => b.count - a.count || (b.net_total_wan ?? 0) - (a.net_total_wan ?? 0));
  return out;
}

export interface SeatsView {
  dates: string[];
  latest: { date: string; empty: boolean; note?: string } | null;
  latest_seats: SeatRow[];
  latest_stocks: SeatDayResult["stocks"];
  famous_seat_count: number;
  stats: SeatStat[];
  window: number;
  seat_map_note: string;
  notes: string[];
  source: string;
}

export function seatsViewFromFiles(dataRoot: string, window: number): SeatsView {
  const dates = datedFiles(dataRoot, "radar/seats").slice(0, Math.max(1, window));
  const files: { date: string; result: SeatDayResult }[] = [];
  const notes: string[] = [];
  for (const d of dates) {
    const r = readSeatDay(dataRoot, d);
    if (r) files.push({ date: d, result: r });
    else notes.push(`${d} 的席位文件读不出来,跳过`);
  }
  const latest = files[0] ?? null;
  const pending = files.filter((f) => !f.result.empty && f.result.premium && f.result.premium.available === false);
  if (pending.length) notes.push(`${pending.length} 天的次日溢价还没算出(要等次一交易日的盘后包;17:35 任务会自动补)`);
  return {
    dates: files.map((f) => f.date),
    latest: latest ? { date: latest.date, empty: !!latest.result.empty, note: latest.result.note } : null,
    latest_seats: latest && !latest.result.empty ? (latest.result.seats ?? []).slice(0, 30) : [],
    latest_stocks: latest && !latest.result.empty ? (latest.result.stocks ?? []).slice(0, 50) : [],
    famous_seat_count: latest?.result.famous_seat_count ?? 0,
    stats: seatStats(files, window),
    window,
    seat_map_note: latest?.result.seat_map_note ?? "席位库是公开报道口径的参考表:游资会换席位、同名通道也可能多人合用,标签只作参考。",
    notes,
    source: "东财数据中心龙虎榜席位明细 + 通达信盘后包(次日收盘);席位库 seat_map.json 可自行增删",
  };
}

/** run:`?window=30`,只读落盘文件 */
export async function radarSeatsRun(ctx: ServiceContext, query: Record<string, string>): Promise<SeatsView> {
  const window = Math.max(1, Math.min(120, Number(query.window ?? SEATS_WINDOW) || SEATS_WINDOW));
  return seatsViewFromFiles(ctx.dataRoot, window);
}

async function fetchSeatDay(ctx: ServiceContext, date: string, runToolOf: RunTool, signal: AbortSignal): Promise<SeatDayResult> {
  // date 为空 = 让 python 自己挑最近一个已收盘交易日;存盘按结果里回的日期
  const result = unwrapTool<SeatDayResult>("席位雷达", await runToolOf(ctx, SEATS_TOOL, date ? { action: "seats", date } : { action: "seats" }, signal));
  if (!result.empty && result.date) saveSeatDay(ctx.dataRoot, result.date, result);
  return result;
}

/**
 * act:
 * - `{action:"fetch", date?}`   取某天的席位聚合(不给 = 最近一个已收盘交易日);非交易日 / 未出榜会拿到 empty。
 * - `{action:"backfill"}`       补算已落盘但还没算出次日溢价的日子(最多 BACKFILL_MAX 天)。
 */
export async function radarSeatsAct(ctx: ServiceContext, body: Record<string, unknown>, signal: AbortSignal, deps: { tool?: RunTool } = {}): Promise<Record<string, unknown>> {
  const runToolOf = deps.tool ?? runTool;
  const action = String(body.action ?? "");
  if (action === "fetch") {
    const date = String(body.date ?? "").trim();
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ServiceError("bad_request", "date 要写成 YYYY-MM-DD");
    const result = await fetchSeatDay(ctx, date, runToolOf, signal);
    return { action, date: result.date, empty: !!result.empty, note: result.note ?? null, famous_seat_count: result.famous_seat_count ?? 0 };
  }
  if (action === "backfill") {
    const done: string[] = [];
    const skipped: string[] = [];
    const pending = datedFiles(ctx.dataRoot, "radar/seats")
      .slice(0, BACKFILL_MAX)
      .map((d) => ({ d, r: readSeatDay(ctx.dataRoot, d) }))
      .filter((x) => x.r && !x.r.empty && x.r.premium && x.r.premium.available === false);
    for (const { d } of pending) {
      try {
        const r = await fetchSeatDay(ctx, d, runToolOf, signal);
        if (r.premium?.available) done.push(d);
        else skipped.push(d);
      } catch (e) {
        if (signal.aborted) throw e;
        skipped.push(d);
      }
    }
    return { action, done, skipped, note: done.length ? `补算完成:${done.join("、")}` : "这次没能补上(次一交易日的盘后包可能还没出)" };
  }
  throw new ServiceError("bad_request", "action 只能是 fetch / backfill");
}

// ---------------------------------------------------------------- 定时任务

/** 17:35 任务:取当天席位聚合,顺手把之前几天没算出溢价的补上(盘后包当晚就有)。只落盘,不推送。 */
export async function radarSeatsJob(ctx: ServiceContext, day: string, signal: AbortSignal, deps: { tool?: RunTool } = {}): Promise<JobResult> {
  const notes: string[] = [];
  try {
    const r = await fetchSeatDay(ctx, day, deps.tool ?? runTool, signal);
    if (r.empty) notes.push(`${day} 龙虎榜还没有数据(上游一般 17:30 后更新):明天同一时刻会再取`);
    else notes.push(`${day} 席位聚合已存:${r.seats?.length ?? 0} 条席位,席位库命中 ${r.famous_seat_count ?? 0} 条`);
  } catch (e) {
    if (signal.aborted) throw e;
    notes.push(`${day} 席位聚合没取到:${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    const back = await radarSeatsAct(ctx, { action: "backfill" }, signal, deps);
    if (Array.isArray(back.done) && back.done.length) notes.push(`补算溢价:${(back.done as string[]).join("、")}`);
  } catch (e) {
    if (signal.aborted) throw e;
    notes.push(`溢价补算没跑成:${e instanceof Error ? e.message : String(e)}`);
  }
  return { messages: [], note: notes.join(";") };
}