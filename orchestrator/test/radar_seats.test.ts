/**
 * 雷达 · 席位与庄股:跨日汇总纯函数 + act(注入假工具)+ 落盘缓存。不联网。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { radarBankerAct, radarBankerRun } from "../src/finance/radar/banker.ts";
import { radarSeatsAct, radarSeatsRun, seatStats, seatsViewFromFiles } from "../src/finance/radar/seats.ts";
import { saveSeatDay, type BankerResult, type SeatDayResult } from "../src/finance/radar/store.ts";
import type { ServiceContext } from "../src/service.ts";

function tempCtx(): ServiceContext & { done(): void } {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vra-radar-seats-"));
  return { repoRoot: dataRoot, dataRoot, python: "python3", node: process.execPath, done: () => fs.rmSync(dataRoot, { recursive: true, force: true }) };
}

const clockAt = (day: string) => () => new Date(`${day}T15:40:00+08:00`);

const seatDay = (date: string, premiumAvailable: boolean, seats: SeatDayResult["seats"]): SeatDayResult => ({
  date, empty: false, seats, stocks: [], famous_seat_count: seats?.filter((s) => s.famous.length).length ?? 0,
  seat_map_note: "席位库是公开报道口径的参考表", premium: { date, available: premiumAvailable, next_date: premiumAvailable ? date : undefined, rets: {} },
});

test("seatStats 跨日汇总:只算有溢价的日子,按上榜天数排序", () => {
  const files = [
    { date: "2026-11-27", result: seatDay("2026-11-27", true, [
      { seat: "华鑫证券上海分公司", buy_wan: 1000, sell_wan: null, net_wan: 1000, stock_count: 2, famous: ["华鑫上海"], tags: ["华鑫上海"], next_premium_pct: 4.0, premium_stocks: 2, premium_win_rate: 1 },
      { seat: "某普通席位", buy_wan: 500, sell_wan: null, net_wan: 500, stock_count: 1, famous: [], tags: [], next_premium_pct: -1.0, premium_stocks: 1, premium_win_rate: 0 },
    ]) },
    { date: "2026-11-26", result: seatDay("2026-11-26", true, [
      { seat: "华鑫证券上海分公司", buy_wan: 2000, sell_wan: null, net_wan: 2000, stock_count: 1, famous: ["华鑫上海"], tags: ["华鑫上海"], next_premium_pct: 2.0, premium_stocks: 1, premium_win_rate: 1 },
      { seat: "某普通席位", buy_wan: null, sell_wan: 300, net_wan: null, stock_count: 1, famous: [], tags: [] },
    ]) },
    { date: "2026-11-25", result: seatDay("2026-11-25", false, [   // 溢价没算出:count 照算,溢价不计
      { seat: "华鑫证券上海分公司", buy_wan: 100, sell_wan: null, net_wan: 100, stock_count: 1, famous: ["华鑫上海"], tags: ["华鑫上海"] },
    ]) },
  ];
  const stats = seatStats(files, 30);
  assert.equal(stats[0]!.seat, "华鑫证券上海分公司");
  assert.equal(stats[0]!.count, 3);
  assert.equal(stats[0]!.net_total_wan, 3100);
  assert.equal(stats[0]!.premium_days, 2);
  assert.equal(stats[0]!.premium_avg_pct, 3.0);
  assert.equal(stats[0]!.premium_win_rate, 1);
  const plain = stats.find((s) => s.seat === "某普通席位")!;
  assert.equal(plain.premium_days, 1);      // 第二天 net 是 null 但溢价在第一天已算
  assert.equal(plain.premium_avg_pct, -1.0);
});

test("seatsViewFromFiles:读取落盘文件 + 未补溢价给提示", () => {
  const ctx = tempCtx();
  try {
    saveSeatDay(ctx.dataRoot, "2026-11-27", seatDay("2026-11-27", false, []));
    const v = seatsViewFromFiles(ctx.dataRoot, 30);
    assert.deepEqual(v.dates, ["2026-11-27"]);
    assert.ok(v.notes.some((n) => n.includes("次日溢价还没算出")));
  } finally {
    ctx.done();
  }
});

test("席位 act:fetch 落盘,backfill 只挑没溢价的日子", async () => {
  const ctx = tempCtx();
  try {
    saveSeatDay(ctx.dataRoot, "2026-11-26", seatDay("2026-11-26", false, [{ seat: "A", buy_wan: 1, sell_wan: null, net_wan: 1, stock_count: 1, famous: [], tags: [] }]));
    const calls: unknown[] = [];
    const tool = async (_ctx: ServiceContext, _name: string, body: unknown) => {
      calls.push(body);
      const b = body as { action: string; date?: string };
      return { ok: true, result: seatDay(b.date ?? "2026-11-27", true, [{ seat: "A", buy_wan: 2, sell_wan: null, net_wan: 2, stock_count: 1, famous: ["甲"], tags: ["甲"], next_premium_pct: 5, premium_stocks: 1, premium_win_rate: 1 }]) };
    };
    const fetch = await radarSeatsAct(ctx, { action: "fetch", date: "2026-11-27" }, new AbortController().signal, { tool });
    assert.equal(fetch.empty, false);
    const back = await radarSeatsAct(ctx, { action: "backfill" }, new AbortController().signal, { tool });
    assert.deepEqual(back.done, ["2026-11-26"]);
    // 再补一次:都齐了,done 为空
    const back2 = await radarSeatsAct(ctx, { action: "backfill" }, new AbortController().signal, { tool });
    assert.deepEqual(back2.done, []);
    const view = await radarSeatsRun(ctx, {});
    assert.equal(view.stats[0]!.seat, "A");
    await assert.rejects(radarSeatsAct(ctx, { action: "nope" }, new AbortController().signal, { tool }), /action/);
    await assert.rejects(radarSeatsAct(ctx, { action: "fetch", date: "bad" }, new AbortController().signal, { tool }), /YYYY-MM-DD/);
    // fetch 一次 + backfill 里 11-26 一次 = 2 次(第二次 backfill 没有待补的日子,不再发请求)
    assert.equal(calls.length, 2);
  } finally {
    ctx.done();
  }
});

// ---------------------------------------------------------------- 庄股

const bankResult = (code: string, stage = "吸筹", control = 66): BankerResult => ({
  code, name: `股${code}`, stage, intent_note: "…", control_score: control, monster_score: 20,
  features: {}, chips: {}, holders: {}, flow: {}, blocks: {}, dragon: {},
  score_items: { control: [], monster: [] }, evidence: [], notes: [], disclaimer: "统计特征,不是建议",
});

test("庄股 act:scan 落盘缓存,run 读缓存不再计算", async () => {
  const ctx = tempCtx();
  try {
    const tool = async (_ctx: ServiceContext, _name: string, body: unknown) => {
      const b = body as { action: string; codes?: string[] };
      return { ok: true, result: { scanned: (b.codes ?? []).map((c) => bankResult(c)), failed: [], requested: (b.codes ?? []).length } };
    };
    const r = await radarBankerAct(ctx, { action: "scan", code: "600519" }, new AbortController().signal, { tool });
    assert.equal((r.result as BankerResult).code, "600519");
    const view = await radarBankerRun(ctx, { code: "600519" });
    assert.equal(view.result?.stage, "吸筹");
    assert.deepEqual(view.scanned_today, ["600519"]);
    // 坏代码拒绝;没扫过的 code 给提示不给结果
    await assert.rejects(radarBankerAct(ctx, { action: "scan", code: "abc" }, new AbortController().signal, { tool }), /6 位/);
    const miss = await radarBankerRun(ctx, { code: "000001" });
    assert.equal(miss.result, null);
    assert.ok(miss.notes.some((n) => n.includes("还没扫过")));
  } finally {
    ctx.done();
  }
});

test("庄股 act:批量与自选批量,单只失败隔离", async () => {
  const ctx = tempCtx();
  try {
    const tool = async (_ctx: ServiceContext, _name: string, body: unknown) => {
      const b = body as { action: string; codes?: string[] };
      const scanned = (b.codes ?? []).filter((c) => c !== "999999").map((c) => bankResult(c));
      const failed = (b.codes ?? []).filter((c) => c === "999999").map((c) => ({ code: c, error: "连日 K 都没取到" }));
      return { ok: true, result: { scanned, failed, requested: (b.codes ?? []).length } };
    };
    const batch = await radarBankerAct(ctx, { action: "scan_batch", codes: ["600519", "999999"] }, new AbortController().signal, { tool });
    assert.equal((batch as { scanned: unknown[] }).scanned.length, 1);
    assert.equal((batch as { failed: { code: string }[] }).failed[0]!.code, "999999");
    const view = await radarBankerRun(ctx, {});
    assert.deepEqual(view.scanned_today, ["600519"]);
    // 自选批量:台账为空直接拒绝
    await assert.rejects(radarBankerAct(ctx, { action: "scan_watchlist" }, new AbortController().signal, { tool }), /自选或持仓/);
    await assert.rejects(radarBankerAct(ctx, { action: "nope" }, new AbortController().signal, { tool }), /action/);
  } finally {
    ctx.done();
  }
});
