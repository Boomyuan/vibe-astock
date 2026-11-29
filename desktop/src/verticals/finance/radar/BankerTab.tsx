/**
 * 庄股扫描 tab:输入 6 位代码现算(约 10 秒,当天缓存),或一键扫自选 + 持仓(≤15 只,分批)。
 * 结果:阶段归类 + 控盘特征分 / 妖股特征分 + 逐项证据。措辞纪律:统计特征,不是身份认定,不是建议。
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Crosshair, Loader2, Search } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Disclaimer } from "@/components/ui/Disclaimer";
import { LOADING, bankerAct, cleanReason, failed, loadBanker, type Panel } from "./api";
import type { BankerResult, BankerView } from "./types";

const STAGE_TONE: Record<string, string> = {
  吸筹: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  洗盘: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  拉升: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  出货: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  高位警戒: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  无明显特征: "bg-muted text-muted-foreground",
};

function ScoreBar({ items }: { items: { key: string; label: string; score: number; max: number; unit: string; note: string }[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((i) => (
        <li key={i.key} className="text-[12px]" title={i.note}>
          <div className="flex items-center justify-between gap-2">
            <span>{i.label}</span>
            <span className="font-mono text-muted-foreground">{i.score}/{i.max}</span>
          </div>
          <div className="mt-0.5 h-1 rounded bg-muted">
            <div className="h-1 rounded bg-primary/60" style={{ width: `${Math.max(0, Math.min(100, (i.score / Math.max(1, i.max)) * 100))}%` }} />
          </div>
          <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">{i.note}</p>
        </li>
      ))}
    </ul>
  );
}

/** 单只扫描结果卡(导出给渲染测试用) */
export function ScanCard({ r }: { r: BankerResult }) {
  return (
    <GlassCard>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium">{r.name} <span className="font-mono text-[12px] text-muted-foreground">{r.code}</span></h3>
          <span className={`mt-1 inline-block rounded px-2 py-0.5 text-[11px] font-medium ${STAGE_TONE[r.stage] ?? STAGE_TONE["无明显特征"]}`}>{r.stage}</span>
        </div>
        <div className="flex gap-4 text-right">
          <div><p className="text-[11px] text-muted-foreground">控盘特征分</p><p className="font-mono text-lg">{r.control_score}</p></div>
          <div><p className="text-[11px] text-muted-foreground">妖股特征分</p><p className="font-mono text-lg">{r.monster_score}</p></div>
        </div>
      </div>
      <p className="mt-2 text-[12px] leading-5 text-muted-foreground">{r.intent_note}</p>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <div>
          <h4 className="mb-1.5 text-[12px] font-medium">控盘特征构成</h4>
          <ScoreBar items={r.score_items.control} />
        </div>
        <div>
          <h4 className="mb-1.5 text-[12px] font-medium">妖股特征构成</h4>
          <ScoreBar items={r.score_items.monster} />
        </div>
      </div>
      {r.chips.available && (
        <p className="mt-3 text-[11.5px] text-muted-foreground">
          筹码:获利盘 {r.chips.profit_ratio != null ? `${Math.round(r.chips.profit_ratio * 100)}%` : "—"},
          90% 价宽比 {r.chips.concentration_90 ?? "—"}({r.chips.low_dense ? "低位密集" : r.chips.high_scatter ? "高位发散" : "中间态"});
          龙虎榜近 30 天 {r.dragon.count_30d ?? 0} 次;
          大宗 {r.blocks.count ?? 0} 笔(折价 {r.blocks.discount_count ?? 0} 笔)
        </p>
      )}
      {r.notes.length > 0 && <ul className="mt-2 list-disc pl-4 text-[11.5px] text-muted-foreground">{r.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      <p className="mt-2 text-[11px] text-muted-foreground/70">{r.disclaimer}</p>
    </GlassCard>
  );
}

export function BankerTab() {
  const [code, setCode] = useState("");
  const [panel, setPanel] = useState<Panel<BankerView>>(LOADING);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [batch, setBatch] = useState<{ code: string; name: string; stage: string; control_score: number; monster_score: number }[] | null>(null);

  const load = useCallback(async (c: string | null) => {
    try {
      const v = await loadBanker(c);
      setPanel({ state: "done", result: v, why: "" });
    } catch (e) {
      setPanel(failed(e));
    }
  }, []);

  useEffect(() => { void load(null); }, [load]);

  const scan = async (body: { action: "scan"; code: string } | { action: "scan_watchlist" }) => {
    setBusy(true);
    setNote(null);
    setBatch(null);
    try {
      const r = await bankerAct(body);
      if (body.action === "scan") {
        setCode(body.code);
        await load(body.code);
      } else {
        const scanned = (r.scanned ?? []);
        setBatch(scanned);
        if (scanned.length) setCode(scanned[0]!.code);
        await load(scanned.length ? scanned[0]!.code : null);
        if (r.failed?.length) setNote(`有 ${r.failed.length} 只没扫成:${r.failed.map((f) => `${f.code}(${cleanReason(f.error).slice(0, 60)})`).join(";")}`);
      }
    } catch (e) {
      setNote(cleanReason(e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  const v = panel.state === "done" ? panel.result : null;
  const why = panel.state === "done" && !v ? panel.why : "";

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="6 位代码"
            className="w-28 rounded-md border border-border/60 bg-background px-2 py-1.5 font-mono text-[13px]" />
          <button type="button" disabled={busy || code.length !== 6} onClick={() => void scan({ action: "scan", code })}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary/15 px-3 py-1.5 text-sm text-primary hover:bg-primary/25 disabled:opacity-40">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} 扫描
          </button>
        </div>
        <button type="button" disabled={busy} onClick={() => void scan({ action: "scan_watchlist" })}
          className="inline-flex items-center gap-1.5 rounded-md border border-border/60 px-3 py-1.5 text-sm hover:bg-muted/50 disabled:opacity-40">
          <Crosshair className="h-4 w-4" /> 扫自选与持仓(≤15 只)
        </button>
        {v && <span className="text-[12px] text-muted-foreground">{v.date} 已扫 {v.scanned_today.length} 只</span>}
      </div>
      {note && <GlassCard className="mb-3 text-[12px] text-muted-foreground">{note}</GlassCard>}
      {why && <GlassCard className="text-sm text-muted-foreground">{why}{v && v.notes.length ? `:${v.notes.join(";")}` : ""}</GlassCard>}
      {batch && batch.length > 0 && (
        <GlassCard className="mb-3 overflow-x-auto">
          <h3 className="mb-2 text-sm font-medium">批量结果(点行看详情)</h3>
          <table className="w-full text-left text-[12px]">
            <thead className="text-muted-foreground"><tr><th className="pr-3 py-1">股票</th><th className="pr-3 py-1">阶段</th><th className="pr-3 py-1">控盘分</th><th className="py-1">妖股分</th></tr></thead>
            <tbody>
              {batch.map((b) => (
                <tr key={b.code} className="cursor-pointer border-t border-border/40 hover:bg-muted/40" onClick={() => { setCode(b.code); void load(b.code); }}>
                  <td className="pr-3 py-1.5"><Link to={`/research?symbol=${b.code}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{b.name}</Link><span className="ml-1 font-mono text-[11px] text-muted-foreground">{b.code}</span></td>
                  <td className="pr-3 py-1.5"><span className={`rounded px-1.5 py-0.5 text-[10px] ${STAGE_TONE[b.stage] ?? STAGE_TONE["无明显特征"]}`}>{b.stage}</span></td>
                  <td className="pr-3 py-1.5 font-mono">{b.control_score}</td>
                  <td className="py-1.5 font-mono">{b.monster_score}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </GlassCard>
      )}
      {v?.result && <ScanCard r={v.result} />}
      {v && !v.result && !why && <GlassCard className="text-[12.5px] text-muted-foreground">{v.notes.join(";") || "输入代码后点「扫描」,第一次约 10 秒(东财全局串行限速);当天同一只不重算"}</GlassCard>}
      <Disclaimer />
    </div>
  );
}
