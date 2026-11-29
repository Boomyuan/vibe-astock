/**
 * 雷达页取数:全部走 /view 通道(Feed 的轮询走 act;Seats / Banker 的写动作走 act)。
 * 页面不认识物理端点;类型在 ./types.ts(与 orchestrator/src/finance/radar/ 一一对应)。
 */
import { backend } from "@/lib/backend";
import type { BankerView, FeedView, RegimeView, SeatsView } from "./types";

/** 一块数据:还在取 / 取完(结果可能为空,原因照实说)—— 与 shortline/api.ts 的 Panel 同构 */
export type Panel<T> =
  | { state: "loading" }
  | { state: "done"; result: T | null; why: string };

export const LOADING: Panel<never> = { state: "loading" };

export const failed = (e: unknown): Panel<never> => ({
  state: "done", result: null, why: e instanceof Error ? e.message : String(e),
});

/** 取数层的报错带着异常类名,给人看时去掉 */
export function cleanReason(s: string): string {
  return s.replace(/^[A-Za-z_][\w.]*(Error|Exception|NotAvailable|Timeout)?:\s*/, "").trim();
}

export function panelWhy(p: Panel<never> | Panel<unknown>): string {
  return p.state === "done" && !p.result ? cleanReason(p.why) || "上游没回数据" : "";
}

/** GET /view/radar_feed:回看某天落过盘的快讯(不触发取数) */
export async function loadFeedHistory(query: { date?: string; tag?: string; q?: string } = {}): Promise<FeedView & { tag: string; q: string }> {
  const qs = new URLSearchParams();
  if (query.date) qs.set("date", query.date);
  if (query.tag && query.tag !== "all") qs.set("tag", query.tag);
  if (query.q) qs.set("q", query.q);
  const suffix = qs.toString();
  return backend.callRadar<FeedView & { tag: string; q: string }>(`/view/radar_feed${suffix ? `?${suffix}` : ""}`);
}

/** POST /view/radar_feed {action:"poll"}:页面开着时轮询;下次隔多久听后端的 poll_ms */
export async function pollFeed(signal?: AbortSignal): Promise<FeedView> {
  return backend.radarFeedPoll<FeedView>(signal);
}

export const loadSeats = () => backend.callRadar<SeatsView>("/view/radar_seats");
export const seatsAct = (body: { action: "fetch"; date?: string } | { action: "backfill" }, signal?: AbortSignal) =>
  backend.callRadar<{ action: string; date?: string; empty?: boolean; note?: string | null; done?: string[]; skipped?: string[] }>(
    "/view/radar_seats", { method: "POST", body: JSON.stringify(body), signal },
  );

export const loadBanker = (code: string | null) =>
  backend.callRadar<BankerView>(`/view/radar_banker${code ? `?code=${encodeURIComponent(code)}` : ""}`);
export const bankerAct = (body: { action: "scan"; code: string } | { action: "scan_batch"; codes: string[] } | { action: "scan_watchlist" }, signal?: AbortSignal) =>
  backend.callRadar<{ action: string; date: string; result?: unknown; scanned?: { code: string; name: string; stage: string; control_score: number; monster_score: number }[]; failed?: { code: string; error: string }[]; requested?: number; note?: string | null }>(
    "/view/radar_banker", { method: "POST", body: JSON.stringify(body), signal },
  );

export const loadRegime = (signal?: AbortSignal) => backend.callRadar<RegimeView>("/view/radar_regime", { signal });
