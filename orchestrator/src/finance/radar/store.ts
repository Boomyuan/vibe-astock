/**
 * 雷达模块的本地存储与工具解包:所有落盘都在 `<数据目录>/radar/` 下,
 *
 * - telegraph/<日期>.jsonl  盘中快讯(追加写,页面开着才取)
 * - seats/<日期>.json       龙虎榜席位聚合 + 次日溢价(17:35 任务写)
 * - banker/<日期>/<代码>.json 庄股扫描结果缓存(一次扫描当日复用)
 *
 * 🔴 视图的 run 永远不写盘;写盘只发生在 act(POST)与定时任务里 —— 与 shortline/watch.ts 同一纪律。
 */
import fs from "node:fs";
import path from "node:path";

import { readJsonIfExists, writeJson } from "../../fsutil.ts";
import { ServiceError } from "../../service.ts";

export const RADAR_DIR_REL = "radar";
export const TELEGRAPH_DIR_REL = path.join(RADAR_DIR_REL, "telegraph");
export const SEATS_DIR_REL = path.join(RADAR_DIR_REL, "seats");
export const BANKER_DIR_REL = path.join(RADAR_DIR_REL, "banker");

export const radarDir = (dataRoot: string, rel: string) => path.join(dataRoot, rel);

/** radar.cli 的 {"ok":..., "result":...} 信封:解包成 result,失败转 ServiceError */
export interface RadarToolEnvelope<T> { ok: boolean; result?: T; error?: string }

export function unwrapTool<T>(label: string, raw: unknown): T {
  const env = raw as RadarToolEnvelope<T> | null;
  if (!env || typeof env !== "object" || typeof env.ok !== "boolean") {
    throw new ServiceError("bad_tool", `${label}的输出不是 {"ok":...} 信封`);
  }
  if (!env.ok) throw new ServiceError("tool_failed", `${label}:${env.error || "失败(原因没写)"}`);
  if (env.result === undefined || env.result === null) throw new ServiceError("bad_tool", `${label}说成功但没有 result`);
  return env.result;
}

/** 读一天的全部雷达文件名(YYYY-MM-DD.json / YYYY-MM-DD.jsonl),新的在前 */
export function datedFiles(dataRoot: string, rel: string): string[] {
  const dir = radarDir(dataRoot, rel);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => /^\d{4}-\d{2}-\d{2}\.json(l?)$/.test(n))
    .map((n) => n.replace(/\.json(l?)$/, ""))
    .sort()
    .reverse();
}

export function seatFile(dataRoot: string, day: string): string {
  return path.join(radarDir(dataRoot, SEATS_DIR_REL), `${day}.json`);
}

export function bankerFile(dataRoot: string, day: string, code: string): string {
  return path.join(radarDir(dataRoot, BANKER_DIR_REL), day, `${code}.json`);
}

/** 当天已扫过的股票代码(文件名即代码),新的在前 */
export function scannedCodes(dataRoot: string, day: string): string[] {
  const dir = path.join(radarDir(dataRoot, BANKER_DIR_REL), day);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((n) => /^\d{6}\.json$/.test(n)).map((n) => n.replace(".json", "")).sort().reverse();
}

/** 读一天快讯(jsonl,新的在前);坏行跳过 */
export function readTelegraph(dataRoot: string, day: string): TelegraphItem[] {
  let text = "";
  try {
    text = fs.readFileSync(path.join(radarDir(dataRoot, TELEGRAPH_DIR_REL), `${day}.jsonl`), "utf8");
  } catch {
    return [];
  }
  const out: TelegraphItem[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as TelegraphItem;
      if (typeof r.id === "string" && typeof r.time === "string" && typeof r.title === "string") out.push(r);
    } catch { /* 坏行跳过 */ }
  }
  return out.reverse();
}

export function appendTelegraph(dataRoot: string, day: string, rows: TelegraphItem[]): string | null {
  try {
    const file = path.join(radarDir(dataRoot, TELEGRAPH_DIR_REL), `${day}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
    return null;
  } catch {
    return "快讯没存上(检查数据目录的权限或磁盘空间),页面上照常显示";
  }
}

export const saveSeatDay = (dataRoot: string, day: string, result: unknown): void => {
  writeJson(seatFile(dataRoot, day), result);
};

export const saveBankerScan = (dataRoot: string, day: string, scan: BankerResult): void => {
  writeJson(bankerFile(dataRoot, day, String(scan.code)), scan);
};

// ---------------------------------------------------------------- 共享形状(python radar.cli 的输出)

export interface TelegraphItem {
  id: string;
  time: string;
  source: string;
  title: string;
  content: string;
  codes: string[];
  mine_codes: string[];
  mine_names: string[];
  important: boolean;
  why: string;
}

export interface BankerResult {
  code: string;
  name: string;
  stage: string;
  intent_note: string;
  control_score: number;
  monster_score: number;
  features: Record<string, unknown>;
  chips: Record<string, unknown>;
  holders: Record<string, unknown>;
  flow: Record<string, unknown>;
  blocks: Record<string, unknown>;
  dragon: Record<string, unknown>;
  score_items: { control: ScoreItem[]; monster: ScoreItem[] };
  evidence: { field: string; value: unknown; unit: string; note: string }[];
  notes: string[];
  disclaimer: string;
}

export interface ScoreItem { key: string; label: string; score: number; max: number; unit: string; note: string }

export interface SeatDayResult {
  date: string;
  empty?: boolean;
  note?: string;
  seats?: SeatRow[];
  stocks?: SeatStock[];
  famous_seat_count?: number;
  seat_map_note?: string;
  premium?: { date: string; available?: boolean; next_date?: string; rets?: Record<string, number>; note?: string };
}

export interface SeatRow {
  seat: string;
  buy_wan: number | null;
  sell_wan: number | null;
  net_wan: number | null;
  stock_count: number;
  famous: string[];
  tags: string[];
  next_premium_pct?: number;
  premium_stocks?: number;
  premium_win_rate?: number;
}

export interface SeatStock {
  code: string;
  name: string;
  famous_buy_seats: string[];
  tags: string[];
  next_ret_pct?: number | null;
}

export interface RegimeResult {
  indices: {
    code: string; name: string; days: number; state: string; state_label: string; close: number;
    ma250: number; ma60: number; above_ma250: boolean; ma250_slope_up: boolean;
    high_250d: number; low_250d: number; drawdown_from_high_pct: number; gain_from_low_pct: number;
    crossings_120d: number; volume_ratio_20_250: number | null; note?: string;
  }[];
  failed: { code: string; name: string; error: string }[];
  overall: { code: string; name: string; state: string; state_label: string; note: string };
  margin: { available: boolean; trend?: string; chg_pct_10d?: number | null; note?: string };
  disclaimer: string;
}

export interface CycleResult {
  date?: string;
  score?: number;
  trough_days_ago?: number;
  rising?: boolean;
  pctile?: number;
  trend?: string;
  [k: string]: unknown;
}

export const readSeatDay = (dataRoot: string, day: string): SeatDayResult | null => readJsonIfExists<SeatDayResult>(seatFile(dataRoot, day));
export const readBankerScan = (dataRoot: string, day: string, code: string): BankerResult | null => readJsonIfExists<BankerResult>(bankerFile(dataRoot, day, code));
