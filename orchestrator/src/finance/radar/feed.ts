/**
 * 盘中快讯雷达:财联社电报 + 华尔街见闻 7×24,页面开着时由页面带动轮询(与盯盘同一模式)。
 *
 * - 取数走雷达工具(radar.cli 的 telegraph 动作),一次拿两个源;来源已经在取数层归一化。
 * - 每条快讯做**确定性打标**:正文里的 6 位代码(只认 A 股号段)、台账自选 / 持仓的代码与名称、
 *   政策与市场要闻关键词(命中即标「重要」)。打标是模式匹配,不是语义理解。
 * - 新条目按 (source|id|time|标题) 去重后追加进 `<数据目录>/radar/telegraph/<日期>.jsonl`,
 *   程序重启、页面重开都在;run 只读文件,act(POST)才取数和落盘。
 * - 只列事实与出处,不给买卖倾向。
 */
import { ServiceError, ledgerSnapshot, runTool, type ServiceContext } from "../../service.ts";
import { clockOf } from "../shortline/intraday.ts";
import { myStocks } from "../shortline/watch.ts";
import { appendTelegraph, readTelegraph, unwrapTool, type TelegraphItem } from "./store.ts";

export const FEED_POLL_MS = 45_000;          // 连续竞价时页面隔多久问一次
export const FEED_POLL_MS_IDLE = 120_000;    // 其余时段
export const FEED_KEEP = 400;                // 视图里最多回看的条数
export const TELEGRAPH_KEEP = 2_000;         // 一天最多落盘多少条(去重后追加,防失控)

/** 政策 / 市场要闻关键词:命中就标「重要」。宁缺勿滥,真重要的就这几类。 */
export const IMPORTANT_KEYWORDS = [
  "降准", "降息", "加息", "央行", "证监会", "交易所", "国务院", "政治局", "印花税", "关税",
  "并购", "重组", "立案", "退市", "被实施", "回购", "增持", "减持", "中标", "签订合同", "重大合同",
  "业绩预增", "业绩预亏", "预盈", "预亏", "突发", "重磅", "紧急", "辟谣", "问询函", "关注函",
] as const;

const A_SHARE_RE = /^(?:60[0-5]\d{3}|68[89]\d{3}|00[0-3]\d{3}|30[01]\d{3}|43\d{3}|8[378]\d{3}|920\d{3})$/;
const CODE_IN_TEXT_RE = /(?<![0-9A-Za-z])(\d{6})(?![0-9])/g;

/** 正文里的 A 股 6 位代码(去重、保序)。只认号段,不猜市场。 */
export function codesInText(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(CODE_IN_TEXT_RE)) {
    const c = m[1]!;
    if (A_SHARE_RE.test(c) && !out.includes(c)) out.push(c);
  }
  return out;
}

/** 关键词命中(返回第一条命中的词;没有给 "") */
export function importantHit(text: string): string {
  for (const k of IMPORTANT_KEYWORDS) if (text.includes(k)) return k;
  return "";
}

export interface FeedView {
  date: string;
  clock: string;
  poll_ms: number;
  /** 这次轮询新入库的条数 */
  new_count: number;
  total: number;
  rows: TelegraphItem[];
  errors: string[];
  notes: string[];
  /** 「我的」匹配用的名单(代码 → 名称)条数 */
  my_count: number;
  source: string;
}

interface State {
  day: string;
  keys: Set<string>;
  last: FeedView | null;
  lastAt: number;
  inflight: Promise<FeedView> | null;
}
const states = new Map<string, State>();

function stateFor(ctx: ServiceContext, day: string): State {
  let st = states.get(ctx.dataRoot);
  if (!st || st.day !== day) {
    st = { day, keys: new Set(readTelegraph(ctx.dataRoot, day).map((r) => r.id)), last: null, lastAt: 0, inflight: null };
    states.set(ctx.dataRoot, st);
  }
  return st;
}

/** 测试用:清掉进程里的快讯状态 */
export function resetFeedState(): void {
  states.clear();
}

export const itemKey = (r: { source: string; id?: string | null; time: string; title: string }) =>
  `${r.source}|${r.id || ""}|${r.time}|${r.title.slice(0, 60)}`;

type RunTool = typeof runTool;

/** 一条原始快讯 + 我的名单 → 打标后的条目 */
export function tagItem(raw: { source: string; id?: string | null; time: string; title: string; content: string; importance?: unknown },
                       mine: { codes: Map<string, string> }): TelegraphItem {
  const text = `${raw.title} ${raw.content}`;
  const codes = codesInText(text);
  const mineCodes = codes.filter((c) => mine.codes.has(c));
  const mineNames: string[] = [];
  for (const [code, name] of mine.codes) {
    if (name && name.length >= 2 && text.includes(name) && !mineNames.includes(name)) {
      mineNames.push(name);
      if (!mineCodes.includes(code)) mineCodes.push(code);
    }
  }
  const hit = importantHit(text);
  const importance2 = raw.importance === 2;
  return {
    id: itemKey(raw),
    time: raw.time,
    source: raw.source,
    title: raw.title,
    content: raw.content,
    codes,
    mine_codes: mineCodes,
    mine_names: mineNames,
    important: !!hit || importance2,
    why: importance2 && hit ? `见闻头条级 + 命中「${hit}」` : importance2 ? "见闻头条级" : hit ? `命中「${hit}」` : "",
  };
}

async function pollOnce(ctx: ServiceContext, st: State, signal: AbortSignal, deps: { tool?: RunTool; clock?: () => Date }): Promise<FeedView> {
  const runToolOf = deps.tool ?? runTool;
  const clock = deps.clock ?? (() => new Date());
  const now = clock();
  const { day, hms } = clockOf(now);
  const notes: string[] = [];

  // 「我的」名单每次都重读(改自选不用等 2 分钟)
  let mine = new Map<string, string>();
  try {
    const snap = ledgerSnapshot(ctx);
    const { holdings, watch } = myStocks(snap.records, snap.issues);
    for (const h of holdings) mine.set(h.code, h.name || "");
    for (const w of watch) if (!mine.has(w.code)) mine.set(w.code, w.name || "");
  } catch {
    notes.push("持仓和自选没读出来(台账有问题),「我的」过滤先按空名单");
  }

  const raw = unwrapTool<{ rows: { source: string; id?: string | null; time: string; title: string; content: string; importance?: unknown }[]; errors: string[]; count: number }>(
    "雷达快讯", await runToolOf(ctx, "radar_feed", { action: "telegraph" }, signal),
  );
  const fresh: TelegraphItem[] = [];
  for (const r of raw.rows) {
    const item = tagItem(r, { codes: mine });
    if (st.keys.has(item.id)) continue;
    st.keys.add(item.id);
    fresh.push(item);
  }
  // 时间不是今天的(周末翻到的节前快讯)不落盘:这个文件只管今天的流
  const todayRows = fresh.filter((r) => r.time.startsWith(day));
  let appendErr: string | null = null;
  if (todayRows.length) appendErr = appendTelegraph(ctx.dataRoot, day, todayRows.slice(-TELEGRAPH_KEEP));
  if (appendErr) notes.push(appendErr);
  for (const e of raw.errors) notes.push(e);

  return {
    date: day, clock: hms, poll_ms: FEED_POLL_MS, new_count: fresh.length, total: st.keys.size,
    rows: readTelegraph(ctx.dataRoot, day).slice(0, FEED_KEEP),
    errors: raw.errors, notes,
    my_count: mine.size,
    source: "财联社电报 + 华尔街见闻 7×24;打标:6 位 A 股代码、台账自选 / 持仓、政策与要闻关键词",
  };
}

/** 快讯页每隔几十秒调一次:`{ action: "poll" }`。同时开几个窗口共用同一份在途结果。 */
export async function radarFeedAct(ctx: ServiceContext, body: Record<string, unknown>, signal: AbortSignal,
                                  deps: { tool?: RunTool; clock?: () => Date; pollMs?: number } = {}): Promise<FeedView> {
  if (body.action !== "poll") throw new ServiceError("bad_request", "action 只能是 poll");
  const clock = deps.clock ?? (() => new Date());
  const now = clock();
  const st = stateFor(ctx, clockOf(now).day);
  if (st.inflight) return st.inflight;
  const minGap = deps.pollMs ?? FEED_POLL_MS;
  if (st.last && now.getTime() - st.lastAt < minGap - 500) return st.last;
  const p = pollOnce(ctx, st, new AbortController().signal, deps)
    .then((v) => { st.last = v; st.lastAt = clock().getTime(); return v; })
    .finally(() => { st.inflight = null; });
  st.inflight = p;
  return p;
}

/** 回看某天落过盘的快讯:`?date=YYYY-MM-DD&tag=all|mine|important&q=关键词`,默认今天。只读,不取数。 */
export async function radarFeedRun(ctx: ServiceContext, query: Record<string, string>, _signal?: AbortSignal): Promise<{ date: string; tag: string; q: string; rows: TelegraphItem[]; total: number }> {
  const { day } = clockOf(new Date());
  const date = query.date || day;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ServiceError("bad_query", "date 要写成 YYYY-MM-DD");
  const tag = ["all", "mine", "important"].includes(query.tag ?? "") ? query.tag! : "all";
  const q = (query.q ?? "").trim();
  let rows = readTelegraph(ctx.dataRoot, date);
  if (tag === "mine") rows = rows.filter((r) => r.mine_codes.length || r.mine_names.length);
  if (tag === "important") rows = rows.filter((r) => r.important);
  if (q) rows = rows.filter((r) => `${r.title} ${r.content}`.includes(q));
  return { date, tag, q, rows: rows.slice(0, FEED_KEEP), total: rows.length };
}
