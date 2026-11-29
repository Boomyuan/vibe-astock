/**
 * 席位雷达 tab:近 N 个落盘日的席位活跃度与次日溢价汇总 + 最新一天的上榜股与席位解读。
 * 「手动取数」走 act(POST);未补的溢价由 17:35 任务自动补,也可点「补算溢价」。
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, RefreshCw, Users } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Disclaimer } from "@/components/ui/Disclaimer";
import { LOADING, failed, loadSeats, seatsAct, type Panel } from "./api";
import type { SeatStat, SeatStock, SeatsView } from "./types";

const pct = (v: number | null | undefined, digits = 2) =>
  v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
const wan = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : v >= 1e4 ? `${(v / 1e4).toFixed(1)} 亿` : `${Math.round(v).toLocaleString()} 万`;


/** 活跃席位表(导出给渲染测试用) */
export function SeatStatsTable({ stats }: { stats: SeatStat[] }) {
  return (
    <table className="w-full text-left text-[12px] leading-5">
      <thead className="text-muted-foreground">
        <tr><th className="pr-2 py-1">席位</th><th className="pr-2 py-1">标签</th><th className="pr-2 py-1">天数</th><th className="pr-2 py-1">累计净买</th><th className="pr-2 py-1">次日溢价</th><th className="py-1">胜率</th></tr>
      </thead>
      <tbody>
        {stats.slice(0, 20).map((s) => (
          <tr key={s.seat} className="border-t border-border/40">
            <td className="pr-2 py-1.5" title={s.seat}>{s.seat.replace(/有限责任公司|股份有限公司/g, "").slice(0, 22)}</td>
            <td className="pr-2 py-1.5">{s.tags.length ? <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary">{s.tags.join("、")}</span> : <span className="text-muted-foreground">—</span>}</td>
            <td className="pr-2 py-1.5">{s.count}</td>
            <td className="pr-2 py-1.5 font-mono">{wan(s.net_total_wan)}</td>
            <td className="pr-2 py-1.5 font-mono">{s.premium_days ? pct(s.premium_avg_pct) : <span className="text-muted-foreground">待补</span>}</td>
            <td className="py-1.5 font-mono">{s.premium_days ? `${Math.round((s.premium_win_rate ?? 0) * 100)}%` : "—"}</td>
          </tr>
        ))}
        {!stats.length && <tr><td colSpan={6} className="py-3 text-center text-muted-foreground">还没有数据</td></tr>}
      </tbody>
    </table>
  );
}

/** 最新一天上榜股表(导出给渲染测试用) */
export function LatestStocksTable({ stocks }: { stocks: SeatStock[] }) {
  return (
    <table className="w-full text-left text-[12px] leading-5">
      <thead className="text-muted-foreground">
        <tr><th className="pr-2 py-1">股票</th><th className="pr-2 py-1">知名买方席位</th><th className="py-1">次日</th></tr>
      </thead>
      <tbody>
        {stocks.slice(0, 30).map((s) => (
          <tr key={s.code} className="border-t border-border/40">
            <td className="pr-2 py-1.5"><Link to={`/research?symbol=${s.code}`} className="hover:underline">{s.name || s.code}</Link><span className="ml-1 font-mono text-[11px] text-muted-foreground">{s.code}</span></td>
            <td className="pr-2 py-1.5">{s.famous_buy_seats.length ? s.famous_buy_seats.map((f) => f.replace(/有限责任公司|股份有限公司/g, "")).join("、") : <span className="text-muted-foreground">—</span>}</td>
            <td className="py-1.5 font-mono">{pct(s.next_ret_pct)}</td>
          </tr>
        ))}
        {!stocks.length && <tr><td colSpan={3} className="py-3 text-center text-muted-foreground">最新一天还没落盘或没有上榜股</td></tr>}
      </tbody>
    </table>
  );
}

export function SeatsTab() {
  const [panel, setPanel] = useState<Panel<SeatsView>>(LOADING);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const v = await loadSeats();
      setPanel({ state: "done", result: v, why: "" });
    } catch (e) {
      setPanel(failed(e));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const act = async (body: { action: "fetch"; date?: string } | { action: "backfill" }) => {
    setBusy(body.action);
    setNote(null);
    try {
      const r = await seatsAct(body);
      setNote(r.note ?? (r.empty ? "当天龙虎榜还没有数据(上游一般 17:30 后更新)" : null));
      await load();
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const v = panel.state === "done" ? panel.result : null;
  const why = panel.state === "done" && !v ? panel.why : "";

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
        <span>{v?.dates.length ? `已落盘 ${v.dates.length} 天(${v.dates[0]} → ${v.dates[v.dates.length - 1]})` : "还没有落盘数据:点「手动取数」或等 17:35 任务"}</span>
        <button type="button" onClick={() => void act({ action: "fetch" })}
          className="inline-flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 hover:bg-muted/50">
          {busy === "fetch" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} 手动取数
        </button>
        <button type="button" onClick={() => void act({ action: "backfill" })}
          className="inline-flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 hover:bg-muted/50">
          {busy === "backfill" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} 补算溢价
        </button>
      </div>
      {note && <GlassCard className="mb-3 text-[12px] text-muted-foreground">{note}</GlassCard>}
      {why && <GlassCard className="text-sm text-muted-foreground">{why}</GlassCard>}
      {v && (
        <>
          {v.notes.length > 0 && (
            <GlassCard className="mb-3 text-[12px] text-muted-foreground">
              <ul className="list-disc pl-4">{v.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </GlassCard>
          )}
          <div className="grid gap-3 lg:grid-cols-2">
            <GlassCard className="overflow-x-auto">
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-medium"><Users className="h-4 w-4" /> 活跃席位({v.window} 日窗口,按上榜天数)</h3>
              <SeatStatsTable stats={v.stats} />
            </GlassCard>
            <GlassCard className="overflow-x-auto">
              <h3 className="mb-2 text-sm font-medium">最新一天({v.latest?.date ?? "—"})的上榜股 · 席位库命中 {v.famous_seat_count} 条</h3>
              <LatestStocksTable stocks={v.latest_stocks} />
            </GlassCard>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground/70">{v.seat_map_note} 「次日溢价」= 席位净买入的股票次一交易日平均涨幅(净买额加权):统计描述,不是胜率承诺。</p>
          <Disclaimer />
        </>
      )}
    </div>
  );
}
