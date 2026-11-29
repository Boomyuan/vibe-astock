/**
 * 盘中快讯 tab:页面开着时轮询(隔多久听后端),按「全部 / 与我有关 / 重要」过滤;附「信源地图」。
 * 打标是后端的确定性规则(6 位代码、自选持仓名单、要闻关键词),这里只展示。
 */
import { useEffect, useRef, useState } from "react";
import { AlertCircle, Bell, Info, Loader2, RefreshCw, Radio } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { PageTabs } from "@/components/ui/PageTabs";
import { cn } from "@/lib/utils";
import { LOADING, pollFeed, type Panel } from "./api";
import type { FeedView, SourceMapRow, TelegraphItem } from "./types";

const FILTERS = [
  { key: "all", label: "全部", icon: Radio },
  { key: "mine", label: "与我有关", icon: Bell },
  { key: "important", label: "重要", icon: AlertCircle },
] as const;
type Filter = (typeof FILTERS)[number]["key"];

/** 信源地图:重要信息都在哪里发、什么时候发、本系统接没接(未接入的写清去哪看)。 */
const SOURCE_MAP: SourceMapRow[] = [
  { what: "盘中快讯(政策 / 央行 / 证监会 / 公司公告速报)", where: "财联社电报 · 华尔街见闻 7×24", when: "全天随时", how: "本页轮询,落本机存档", status: "已接入" },
  { what: "涨停池 / 炸板 / 昨日涨停(连板数、封单、炸板次数)", where: "东方财富 push2ex 股池", when: "盘中实时", how: "情绪复盘与盯盘页(既有)", status: "本系统已有", link: "/shortline" },
  { what: "涨停原因 / 题材归类", where: "问财 / 同花顺涨停揭秘", when: "盘后约 16 点", how: "情绪复盘 · 题材事件树(既有)", status: "本系统已有", link: "/shortline/themes" },
  { what: "龙虎榜(个股明细、营业部席位、机构净买)", where: "东财数据中心 / 沪深交易所官网", when: "盘后 17:30 左右", how: "本系统席位雷达页(每日 17:35 任务落盘)", status: "已接入", link: "/radar/seats" },
  { what: "游资席位库(俗称 ↔ 营业部通道)", where: "公开报道口径,本机 seat_map.json", when: "人工维护", how: "席位雷达页展示匹配;可自行增删", status: "已接入", link: "/radar/seats" },
  { what: "公司公告(临时公告 / 定期报告)", where: "巨潮资讯网 cninfo", when: "盘中随时", how: "「自选变化」任务 16:15 推提醒;个股页也可查", status: "本系统已有", link: "/inbox" },
  { what: "互动问答(投资者关系)", where: "互动易 / 上证 e 互动", when: "不定期", how: "个股深挖页(既有)", status: "本系统已有", link: "/research" },
  { what: "两融余额 / 北向概览", where: "东财 / 同花顺", when: "T+1 盘前", how: "每日复盘页(既有)", status: "本系统已有", link: "/daily-review" },
  { what: "政策风向(新闻联播 / 宏观数据)", where: "CCTV / 央行 / 统计局", when: "晚间 / 月度", how: "资料库与宏观端点(既有)", status: "本系统已有", link: "/notes" },
  { what: "大宗交易(折溢价、买卖营业部)", where: "东财数据中心", when: "盘后", how: "庄股扫描的证据之一(已接入)", status: "已接入", link: "/radar/banker" },
];

/** 单条快讯(导出给渲染测试用) */
export function ItemRow({ r }: { r: TelegraphItem }) {
  const mine = r.mine_names.length || r.mine_codes.length;
  return (
    <li className={cn("border-b border-border/40 py-2 last:border-0", r.important && "bg-amber-500/5 -mx-2 px-2 rounded")}>
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0 font-mono text-[11px] text-muted-foreground">{r.time.slice(11, 16)}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] leading-5">
            {r.important && <span className="mr-1 rounded bg-amber-500/15 px-1 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">重要{r.why ? ` · ${r.why}` : ""}</span>}
            {r.title || r.content.slice(0, 80)}
          </p>
          {r.content && r.content !== r.title && <p className="mt-0.5 line-clamp-2 text-[12px] leading-5 text-muted-foreground">{r.content}</p>}
          {(mine > 0 || r.codes.length > 0) && (
            <p className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
              {mine > 0 && <span className="rounded bg-primary/15 px-1.5 py-0.5 text-primary">与我有关:{[...r.mine_names, ...r.mine_codes].slice(0, 4).join("、")}</span>}
              {r.codes.length > 0 && <span className="text-muted-foreground">代码:{r.codes.slice(0, 6).join(" ")}</span>}
            </p>
          )}
        </div>
      </div>
    </li>
  );
}

export function FeedTab() {
  const [filter, setFilter] = useState<Filter>("all");
  const [live, setLive] = useState<Panel<FeedView>>(LOADING);
  const [q, setQ] = useState("");
  const [showMap, setShowMap] = useState(false);
  const ctl = useRef<AbortController | null>(null);

  // 轮询:上一次回来再等(隔多久听后端),页面切走就停;失败退避 3s → 30s
  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    let failures = 0;
    let lastMs: number | null = null;
    const clear = () => { if (timer !== null) { window.clearTimeout(timer); timer = null; } };
    const loop = async () => {
      if (cancelled) return;
      clear();
      if (document.hidden) { timer = window.setTimeout(loop, 10_000); return; }
      ctl.current = new AbortController();
      try {
        const v = await pollFeed(ctl.current.signal);
        if (cancelled) return;
        setLive({ state: "done", result: v, why: "" });
        failures = 0;
        lastMs = v.poll_ms;
      } catch (e) {
        if (cancelled) return;
        failures += 1;
        setLive((s) => (s.state === "done" ? s : { state: "done", result: null, why: e instanceof Error ? e.message : String(e) }));
      }
      timer = window.setTimeout(loop, failures > 0 ? Math.min(3000 * 2 ** failures, 30_000) : lastMs ?? 45_000);
    };
    void loop();
    const onVisible = () => { if (!document.hidden) void loop(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { cancelled = true; clear(); ctl.current?.abort(); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  // 历史档案(换过滤 / 关键词时本地过滤即可,不重发请求)
  const rows: TelegraphItem[] = (live.state === "done" ? live.result?.rows ?? [] : []).filter((r) => {
    if (filter === "mine" && !(r.mine_codes.length || r.mine_names.length)) return false;
    if (filter === "important" && !r.important) return false;
    if (q && !`${r.title} ${r.content}`.includes(q)) return false;
    return true;
  });

  const date = live.state === "done" ? live.result?.date : null;
  const clock = live.state === "done" ? live.result?.clock : null;
  const notes = live.state === "done" ? live.result?.notes ?? [] : [];
  const myCount = live.state === "done" ? live.result?.my_count ?? 0 : 0;

  return (
    <div>
      <PageTabs label="快讯过滤" value={filter} onChange={setFilter}
        options={FILTERS.map((f) => ({ key: f.key, label: f.label, icon: f.icon }))} />
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
        <span>{date ? `业务日 ${date} ${clock ?? ""}` : "等待第一次轮询…"}</span>
        {myCount > 0 && <span>「我的」名单 {myCount} 只</span>}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="本页内搜关键词…"
          className="w-44 rounded-md border border-border/60 bg-background px-2 py-1 text-[12px]" />
        <button type="button" onClick={() => setShowMap((s) => !s)}
          className="inline-flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 hover:bg-muted/50">
          <Info className="h-3.5 w-3.5" /> 信源地图
        </button>
        {live.state === "loading" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      </div>
      {live.state === "done" && !live.result && (
        <GlassCard className="text-sm"><span className="text-muted-foreground">{live.why || "还没取到快讯"}</span></GlassCard>
      )}
      {notes.length > 0 && (
        <GlassCard className="mb-3 text-[12px] text-muted-foreground">
          <ul className="list-disc pl-4">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </GlassCard>
      )}
      <GlassCard className="p-2">
        {rows.length === 0
          ? <p className="p-4 text-center text-[12.5px] text-muted-foreground">{q ? "没有匹配的快讯" : "本页开着时每几十秒自动取一次财联社电报与华尔街见闻;取到的会落在本机,明天也能回看"}</p>
          : <ul>{rows.slice(0, 300).map((r) => <ItemRow key={r.id} r={r} />)}</ul>}
      </GlassCard>
      {showMap && (
        <GlassCard className="mt-3 overflow-x-auto">
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-medium"><RefreshCw className="h-4 w-4" /> 重要信息都在哪里发</h3>
          <table className="w-full text-left text-[12px] leading-5">
            <thead className="text-muted-foreground">
              <tr><th className="pr-3 py-1">内容</th><th className="pr-3 py-1">发布处</th><th className="pr-3 py-1">时间</th><th className="pr-3 py-1">本系统怎么接</th><th className="py-1">状态</th></tr>
            </thead>
            <tbody>
              {SOURCE_MAP.map((s, i) => (
                <tr key={i} className="border-t border-border/40 align-top">
                  <td className="pr-3 py-1.5">{s.what}</td>
                  <td className="pr-3 py-1.5 text-muted-foreground">{s.where}</td>
                  <td className="pr-3 py-1.5 text-muted-foreground">{s.when}</td>
                  <td className="pr-3 py-1.5">{s.link ? <a href={s.link} className="text-primary hover:underline">{s.how}</a> : s.how}</td>
                  <td className="py-1.5"><span className={cn("rounded px-1.5 py-0.5 text-[10px]", s.status === "已接入" ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground")}>{s.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </GlassCard>
      )}
    </div>
  );
}
