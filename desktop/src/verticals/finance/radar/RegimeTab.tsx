/**
 * 牛熊周期 tab:两轴面板 —— 指数牛熊态(250/60 日线规则判定)× 短线情绪温度(既有端点),
 * 加按状态挑好的打法手册卡(静态的历史规律归纳,不是建议)。
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Flame, LineChart, Loader2 } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Disclaimer } from "@/components/ui/Disclaimer";
import { LOADING, failed, loadRegime, type Panel } from "./api";
import type { RegimeView } from "./types";

const STATE_TONE: Record<string, string> = {
  bull: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  bull_watch: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  range: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  bear: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
};

const num = (v: number | null | undefined, digits = 1) => (v === null || v === undefined ? "—" : v.toFixed(digits));
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`);

export function RegimeTab() {
  const [panel, setPanel] = useState<Panel<RegimeView>>(LOADING);

  useEffect(() => {
    const ctl = new AbortController();
    loadRegime(ctl.signal)
      .then((v) => setPanel({ state: "done", result: v, why: "" }))
      .catch((e) => { if (!ctl.signal.aborted) setPanel(failed(e)); });
    return () => ctl.abort();
  }, []);

  const v = panel.state === "done" ? panel.result : null;
  const why = panel.state === "done" && !v ? panel.why : "";
  const sl = v?.shortline;
  const slLabel = sl?.pctile == null ? "—" : sl.pctile >= 0.85 ? "高潮区" : sl.pctile >= 0.6 ? "升温" : sl.pctile >= 0.4 ? "中性" : sl.pctile >= 0.15 ? "偏冷" : "冰点区";

  return (
    <div>
      {panel.state === "loading" && <GlassCard><p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> 正在算牛熊状态(第一次约几秒)…</p></GlassCard>}
      {why && <GlassCard className="text-sm text-muted-foreground">{why}</GlassCard>}
      {v && (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <GlassCard>
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-medium"><LineChart className="h-4 w-4" /> 中线:指数牛熊(规则判定)</h3>
              <div className="mb-2 flex items-center gap-2">
                <span className={`rounded px-2 py-1 text-[12px] font-medium ${STATE_TONE[v.regime.overall.state] ?? ""}`}>{v.regime.overall.state_label}</span>
                <span className="text-[12px] text-muted-foreground">{v.regime.overall.note}</span>
              </div>
              <table className="w-full text-left text-[12px]">
                <thead className="text-muted-foreground"><tr><th className="pr-2 py-1">指数</th><th className="pr-2 py-1">状态</th><th className="pr-2 py-1">现价/年线</th><th className="pr-2 py-1">距一年高点</th><th className="pr-2 py-1">穿越(120日)</th><th className="py-1">量能比</th></tr></thead>
                <tbody>
                  {v.regime.indices.map((i) => (
                    <tr key={i.code} className="border-t border-border/40">
                      <td className="pr-2 py-1.5">{i.name}</td>
                      <td className="pr-2 py-1.5"><span className={`rounded px-1.5 py-0.5 text-[10px] ${STATE_TONE[i.state] ?? ""}`}>{i.state_label}</span></td>
                      <td className="pr-2 py-1.5 font-mono">{i.close} / {i.ma250}</td>
                      <td className="pr-2 py-1.5 font-mono">{pct(i.drawdown_from_high_pct)}</td>
                      <td className="pr-2 py-1.5 font-mono">{i.crossings_120d} 次</td>
                      <td className="py-1.5 font-mono">{num(i.volume_ratio_20_250, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {v.regime.margin.available && <p className="mt-2 text-[11.5px] text-muted-foreground">两融余额:{v.regime.margin.trend}({num(v.regime.margin.chg_pct_10d, 2)}%/10 日);T 日数据 T+1 发布</p>}
              {v.notes.length > 0 && <ul className="mt-2 list-disc pl-4 text-[11.5px] text-muted-foreground">{v.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
            </GlassCard>
            <GlassCard>
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-medium"><Flame className="h-4 w-4" /> 短线:情绪温度(与牛熊正交)</h3>
              <div className="flex items-center gap-2">
                <span className="rounded bg-muted px-2 py-1 text-[12px] font-medium">{slLabel}</span>
                <span className="text-[12px] text-muted-foreground">
                  {sl?.date ? `业务日 ${sl.date} · ` : ""}窗口相对分 {num(sl?.score, 2)} · 分位 {sl?.pctile == null ? "—" : `${Math.round(sl.pctile * 100)}%`}
                  {sl?.rising != null && (sl.rising ? " · 回升中" : " · 回落中")}
                  {sl?.trough_days_ago != null && ` · 距低点 ${sl.trough_days_ago} 天`}
                </span>
              </div>
              <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
                两根轴分开看:熊市里也有情绪高潮(打板客的修复行情),牛市里也有冰点(轮动空窗)。
                情绪的完整六态(冰点 / 退潮 / 分歧 / 高潮 / 启动 / 发酵)与历史轨迹在情绪复盘页。
              </p>
              <div className="mt-2 flex gap-3 text-[12px]">
                <Link to="/shortline/cycle" className="text-primary hover:underline">情绪周期 →</Link>
                <Link to="/shortline" className="text-primary hover:underline">情绪复盘 →</Link>
              </div>
            </GlassCard>
          </div>
          <h3 className="mb-2 mt-4 text-sm font-medium">当前市况下的打法手册(历史规律归纳,不是建议)</h3>
          <div className="grid gap-3 lg:grid-cols-2">
            {v.playbooks.map((c) => (
              <GlassCard key={c.id}>
                <h4 className="text-sm font-medium">{c.title}</h4>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">{c.subtitle}</p>
                <h5 className="mt-2 text-[11px] font-medium text-muted-foreground">观察清单</h5>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-[12px] leading-5">{c.points.map((p, i) => <li key={i}>{p}</li>)}</ul>
                <h5 className="mt-2 text-[11px] font-medium text-muted-foreground">常被引用的理论 / 规律</h5>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-[12px] leading-5 text-muted-foreground">{c.theory.map((p, i) => <li key={i}>{p}</li>)}</ul>
                <div className="mt-2 flex flex-wrap gap-3 text-[12px]">
                  {c.links.map((l) => <Link key={l.to} to={l.to} className="text-primary hover:underline">{l.label} →</Link>)}
                </div>
              </GlassCard>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground/70">{v.disclaimer}</p>
          <Disclaimer />
        </>
      )}
    </div>
  );
}
