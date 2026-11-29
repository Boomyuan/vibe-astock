/**
 * 雷达 · 牛熊周期视图与注册:工具 / 取数都注入,不联网。
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import "../src/finance/register.ts";
import "../src/finance/register_tasks.ts";
import { PLAYBOOKS, playbooksFor } from "../src/finance/radar/playbooks.ts";
import { radarRegimeRun, resetRegimeCache } from "../src/finance/radar/regime.ts";
import { listViews, runView } from "../src/views.ts";
import { currentPlugin } from "../src/plugin.ts";
import { FINANCE_SCHEDULE } from "../src/finance/schedule.ts";
import type { ServiceContext } from "../src/service.ts";

const regimeResult = (state: string, stateLabel = "测试态") => ({
  ok: true,
  result: {
    indices: [{ code: "000001", name: "上证指数", days: 320, state, state_label: stateLabel, close: 3000, ma250: 2900, ma60: 2800,
      above_ma250: true, ma250_slope_up: true, high_250d: 3100, low_250d: 2600, drawdown_from_high_pct: -3.2, gain_from_low_pct: 15,
      crossings_120d: 1, volume_ratio_20_250: 0.9 }],
    failed: [], overall: { code: "000001", name: "上证指数", state, state_label: stateLabel, note: "以上证指数为准" },
    margin: { available: true, trend: "走平", chg_pct_10d: 0.1, note: "…" },
    disclaimer: "规则判定,不是预测。",
  },
});

const cycleEnvelope = (score: number) => ({
  status: "ok", evidence: [], extra: { result: { date: "2026-11-27", score, pctile: 0.7, rising: true, trough_days_ago: 3, trend: "回升" } },
});

const ctxStub = { dataRoot: "unused", repoRoot: "unused", python: "python3", node: "node" } as ServiceContext;

test("playbooksFor:状态卡 + 两张 always 卡", () => {
  for (const state of ["bull", "bull_watch", "range", "bear"]) {
    const cards = playbooksFor(state);
    assert.equal(cards.length, 3);
    assert.ok(cards.some((c) => c.applies === "always"));
    assert.ok(cards[0]!.points.length >= 3);
    assert.ok(cards[0]!.links.length >= 1);
  }
  assert.ok(PLAYBOOKS.length >= 6);
});

test("radarRegimeRun:合并牛熊 + 短线情绪 + 打法;取数失败不拦面板", async () => {
  resetRegimeCache();
  const calls: string[] = [];
  const tool = async (_ctx: ServiceContext, name: string) => { calls.push(name); return regimeResult("bear", "熊市弱势"); };
  const fetch = async (_ctx: ServiceContext, req: { endpoint: string }) => { calls.push(req.endpoint); return { envelope: cycleEnvelope(0.15) } as never; };
  const v = await radarRegimeRun(ctxStub, {}, new AbortController().signal, { tool, fetch });
  assert.equal(v.regime.overall.state, "bear");
  assert.equal(v.shortline.score, 0.15);
  assert.equal(v.playbooks[0]!.id, "bear");       // playbooksFor 状态卡在前
  assert.ok(v.disclaimer.includes("不构成投资建议") || v.disclaimer.includes("不是买卖建议"));
  assert.ok(calls.includes("radar_regime") && calls.includes("cn_shortline_cycle"));
  // 10 分钟缓存:第二次不再起工具,fetch 照走
  const calls2: string[] = [];
  const v2 = await radarRegimeRun(ctxStub, {}, new AbortController().signal, {
    tool: async (_c: ServiceContext, n: string) => { calls2.push(n); return regimeResult("bear"); },
    fetch: async (_c: ServiceContext, req: { endpoint: string }) => { calls2.push(req.endpoint); return { envelope: cycleEnvelope(0.2) } as never; },
  });
  assert.deepEqual(calls2, ["cn_shortline_cycle"]);
  assert.equal(v2.shortline.score, 0.2);
  resetRegimeCache();
});

test("radar_regime 视图已注册且工具清单含雷达三件套", async () => {
  const views = listViews().map((v) => v.id);
  for (const id of ["radar_feed", "radar_seats", "radar_banker", "radar_regime"]) assert.ok(views.includes(id), `缺视图 ${id}`);
  const tools = currentPlugin().tools ?? {};
  for (const t of ["banker_scan", "radar_seats", "radar_regime", "radar_feed"]) {
    assert.ok(Object.prototype.hasOwnProperty.call(tools, t), `缺工具 ${t}`);
    assert.equal(tools[t as keyof typeof tools]?.requiresAgent, false);
    assert.equal(tools[t as keyof typeof tools]?.module, "radar.cli");
  }
  const job = FINANCE_SCHEDULE.jobs.find((j) => j.id === "radar_seats");
  assert.ok(job, "缺 radar_seats 定时任务");
  assert.equal(job.at, "17:35");
  assert.equal(job.defaultEnabled, true);
});

test("radar 视图走统一的 /view 通道(run 只读缓存,不触发 python)", async () => {
  const seats = await runView({ dataRoot: "unused", repoRoot: "unused", python: "python3", node: "node" } as ServiceContext, "radar_seats", {}, new AbortController().signal);
  assert.ok(Array.isArray((seats as { stats: unknown[] }).stats));
  await assert.rejects(runView(ctxStub, "radar_no_such", {}, new AbortController().signal), /没有这个视图/);
});
