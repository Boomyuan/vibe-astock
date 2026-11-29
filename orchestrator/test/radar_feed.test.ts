/**
 * 雷达 · 盘中快讯:打标纯函数 + act 轮询去重落盘 + run 过滤。工具与钟都注入,不联网。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { codesInText, importantHit, radarFeedAct, radarFeedRun, resetFeedState, tagItem } from "../src/finance/radar/feed.ts";
import { readTelegraph } from "../src/finance/radar/store.ts";
import type { ServiceContext } from "../src/service.ts";

const DAY = "2026-11-27";

function tempCtx(): ServiceContext & { done(): void } {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vra-radar-feed-"));
  return { repoRoot: dataRoot, dataRoot, python: "python3", node: process.execPath, done: () => fs.rmSync(dataRoot, { recursive: true, force: true }) };
}

const toolOf = (rows: { source: string; time: string; title: string; content: string; importance?: unknown; id?: string | null }[]) =>
  async () => ({ ok: true, result: { rows, errors: [], count: rows.length } });

const clockAt = (day: string, hms = "10:30:00") => () => new Date(`${day}T${hms}+08:00`);

test("codesInText 只认 A 股号段的 6 位代码", () => {
  assert.deepEqual(codesInText("600519 涨停,贵州茅台(600519.SH)公告"), ["600519"]);
  assert.deepEqual(codesInText("300750 与 688981 同涨"), ["300750", "688981"]);
  assert.deepEqual(codesInText("编号 123456 与 999999 不是股票"), []);
  assert.deepEqual(codesInText("日期 20261127 里没有代码"), []);
});

test("importantHit 命中政策与要闻关键词", () => {
  assert.equal(importantHit("央行宣布降准 0.5 个百分点"), "降准");
  assert.equal(importantHit("某某公司发布业绩预亏公告"), "业绩预亏");
  assert.equal(importantHit("今天天气不错"), "");
});

test("tagItem 打标:代码 / 我的 / 重要", () => {
  const mine = new Map([["600519", "贵州茅台"], ["300001", "甲股"]]);
  const item = tagItem({ source: "财联社电报", time: `${DAY} 10:00:00`, title: "贵州茅台 600519 回购公告", content: "" }, { codes: mine });
  assert.deepEqual(item.codes, ["600519"]);
  assert.deepEqual(item.mine_codes, ["600519"]);
  assert.deepEqual(item.mine_names, ["贵州茅台"]);
  assert.equal(item.important, true);   // 「回购」在关键词表里
  const plain = tagItem({ source: "财联社电报", time: `${DAY} 10:01:00`, title: "一条无关快讯", content: "" }, { codes: mine });
  assert.equal(plain.important, false);
  const headline = tagItem({ source: "华尔街见闻", time: `${DAY} 10:02:00`, title: "头条级", content: "", importance: 2 }, { codes: mine });
  assert.equal(headline.important, true);
});

test("act 轮询:去重、落盘、run 过滤", async () => {
  resetFeedState();
  const ctx = tempCtx();
  try {
    const tool = toolOf([
      { source: "财联社电报", id: null, time: `${DAY} 10:00:00`, title: "央行降准", content: "全面降准 0.5 个百分点" },
      { source: "财联社电报", id: null, time: `${DAY} 10:05:00`, title: "一条普通的", content: "" },
    ]);
    const v1 = await radarFeedAct(ctx, { action: "poll" }, new AbortController().signal, { tool, clock: clockAt(DAY), pollMs: 0 });
    assert.equal(v1.new_count, 2);
    assert.ok(v1.rows.some((r) => r.important));
    assert.ok(fs.existsSync(path.join(ctx.dataRoot, "radar", "telegraph", `${DAY}.jsonl`)));
    // 同一批再来一遍:全被去重
    const v2 = await radarFeedAct(ctx, { action: "poll" }, new AbortController().signal, { tool, clock: clockAt(DAY, "10:31:00"), pollMs: 0 });
    assert.equal(v2.new_count, 0);
    // run 只读落盘文件:按 tag 过滤
    const all = await radarFeedRun(ctx, { date: DAY, tag: "all" });
    assert.equal(all.total, 2);
    const imp = await radarFeedRun(ctx, { date: DAY, tag: "important" });
    assert.equal(imp.total, 1);
    const mine = await radarFeedRun(ctx, { date: DAY, tag: "mine" });
    assert.equal(mine.total, 0);
    // 坏 action 与坏 date
    await assert.rejects(radarFeedAct(ctx, { action: "nope" }, new AbortController().signal, { tool, pollMs: 0 }), /action/);
    await assert.rejects(radarFeedRun(ctx, { date: "2026/1/1" }), /YYYY-MM-DD/);
  } finally {
    ctx.done();
    resetFeedState();
  }
});

test("act 轮询:单源挂了照常入库并如实记 note", async () => {
  resetFeedState();
  const ctx = tempCtx();
  try {
    const tool = async () => ({ ok: true, result: { rows: [{ source: "华尔街见闻", id: "9", time: `${DAY} 11:00:00`, title: "见闻的", content: "", importance: 1 }], errors: ["财联社电报没取到(HTTP 502)"], count: 1 } });
    const v = await radarFeedAct(ctx, { action: "poll" }, new AbortController().signal, { tool, clock: clockAt(DAY), pollMs: 0 });
    assert.equal(v.new_count, 1);
    assert.ok(v.notes.some((n) => n.includes("财联社电报没取到")));
    assert.equal(readTelegraph(ctx.dataRoot, DAY).length, 1);
  } finally {
    ctx.done();
    resetFeedState();
  }
});
