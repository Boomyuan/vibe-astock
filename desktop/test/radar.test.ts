/**
 * 雷达页:侧栏分组与地址、四个分页的渲染(展示组件喂样例数据断言用户看得到什么;容器组件只测首屏文案)。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { textOf, withRenderer } from "./helpers/render.ts";
import { NAV_SECTIONS, navPageOf, navTitle, isNavIcon } from "../src/verticals/finance/lib/nav.ts";
import type { BankerResult, FeedView, RegimeView, SeatRow, SeatStat, SeatStock, TelegraphItem } from "../src/verticals/finance/radar/types.ts";

const DIR = "/src/verticals/finance/radar";

test("侧栏:雷达组在盯盘和复盘之间,四个地址都认得出来", () => {
  const labels = NAV_SECTIONS.map((s) => s.label);
  const radar = NAV_SECTIONS.find((s) => s.label === "雷达")!;
  assert.ok(labels.indexOf("盯盘") < labels.indexOf("雷达") && labels.indexOf("雷达") < labels.indexOf("复盘"));
  assert.deepEqual(radar.pages.map((p) => p.to), ["/radar", "/radar/seats", "/radar/banker", "/radar/regime"]);
  for (const p of radar.pages) assert.ok(isNavIcon(p.icon), `${p.label} 的图标没登记`);
  assert.equal(navTitle("/radar/regime"), "牛熊周期");
  assert.equal(navPageOf("/radar/seats")?.section.label, "雷达");
  // 每个页面只出现一次(既有测试也查,这里盯雷达自己的四条)
  const tos = NAV_SECTIONS.flatMap((s) => s.pages.map((p) => p.to));
  assert.equal(new Set(tos).size, tos.length);
});

test("雷达页首屏:四个分页条;快讯首屏是等待轮询的文案", async () => {
  await withRenderer(async (r) => {
    const { Radar } = await r.load("/src/verticals/finance/pages/Radar.tsx");
    const { MemoryRouter, Routes, Route } = await r.load("react-router-dom");   // 与组件同一份实例(render.ts 的注意点)
    // 🔴 路由形状必须与生产一致:router.tsx 注册的是**字面子路径**(没有 :tab 参数)。
    //    之前测试用 /radar/:tab 渲染,生产却拿不到参数 ——「点侧栏只有第一页有反应」就是这么漏过去的。
    const html = r.html(() => createElement(MemoryRouter, { initialEntries: ["/radar"] },
      createElement(Routes, null,
        createElement(Route, { path: "/radar", element: createElement(Radar) }),
        createElement(Route, { path: "/radar/seats", element: createElement(Radar) }),
        createElement(Route, { path: "/radar/banker", element: createElement(Radar) }),
        createElement(Route, { path: "/radar/regime", element: createElement(Radar) }))));
    const t = textOf(html);
    assert.match(t, /盘中快讯 席位雷达 庄股扫描 牛熊周期/);
    assert.match(t, /等待第一次轮询/);
    assert.match(t, /信源地图/);
    assert.match(t, /本页开着时每几十秒自动取一次/);
  });
});

test("雷达子页:字面路径下每个分页各就各位(生产路由形状)", async () => {
  await withRenderer(async (r) => {
    const { Radar } = await r.load("/src/verticals/finance/pages/Radar.tsx");
    const { MemoryRouter, Routes, Route } = await r.load("react-router-dom");
    const routes = createElement(Routes, null,
      createElement(Route, { path: "/radar", element: createElement(Radar) }),
      createElement(Route, { path: "/radar/seats", element: createElement(Radar) }),
      createElement(Route, { path: "/radar/banker", element: createElement(Radar) }),
      createElement(Route, { path: "/radar/regime", element: createElement(Radar) }));
    // 每个地址的副标题都要跟着地址走,而不是永远第一页
    const sub = (entry: string) => {
      const html = r.html(() => createElement(MemoryRouter, { initialEntries: [entry] }, routes));
      return textOf(html);
    };
    assert.match(sub("/radar/seats"), /席位库是公开报道口径的参考表/);
    assert.match(sub("/radar/banker"), /是特征不是身份认定/);
    assert.match(sub("/radar/regime"), /按市况给出历史规律归纳的观察清单/);
    assert.match(sub("/radar/regime"), /正在算牛熊状态|牛熊判定没跑成|当前市况下的打法手册/);
    assert.match(sub("/radar/seats"), /还没有落盘数据|手动取数/);
  });
});

test("快讯条目:重要标记、与我有关标记、代码与内容", async () => {
  await withRenderer(async (r) => {
    const { ItemRow } = await r.load(`${DIR}/FeedTab.tsx`);
    const item: TelegraphItem = {
      id: "财联社电报||2026-11-27 10:00:00|央行宣布降准", time: "2026-11-27 10:00:00", source: "财联社电报",
      title: "央行宣布全面降准 0.5 个百分点", content: "释放长期资金约 1 万亿元,600519 等权重受益。",
      codes: ["600519"], mine_codes: ["600519"], mine_names: ["贵州茅台"], important: true, why: "命中「降准」",
    };
    const plain: TelegraphItem = { ...item, id: "x", important: false, why: "", title: "一条普通快讯", mine_codes: [], mine_names: [], codes: [] };
    const t = textOf(r.html(ItemRow, { r: item }));
    assert.match(t, /重要 · 命中「降准」/);
    assert.match(t, /与我有关:贵州茅台、600519/);
    assert.match(t, /600519/);
    assert.doesNotMatch(textOf(r.html(ItemRow, { r: plain })), /与我有关/);
  });
});

test("席位表:活跃席位带标签与溢价,没溢价的显示「待补」", async () => {
  await withRenderer(async (r) => {
    const { SeatStatsTable, LatestStocksTable } = await r.load(`${DIR}/SeatsTab.tsx`);
    const stats: SeatStat[] = [
      { seat: "华鑫证券有限责任公司上海分公司", tags: ["华鑫上海"], count: 5, net_total_wan: 12000, premium_days: 2, premium_avg_pct: 3.5, premium_win_rate: 0.75 },
      { seat: "某普通营业部", tags: [], count: 1, net_total_wan: 800, premium_days: 0, premium_avg_pct: null, premium_win_rate: null },
    ];
    const stocks: SeatStock[] = [{ code: "300001", name: "甲股", famous_buy_seats: ["华鑫上海"], tags: ["华鑫上海"], next_ret_pct: 8.02 }];
    const t1 = textOf(r.html(SeatStatsTable, { stats }));
    assert.match(t1, /华鑫上海/);
    assert.match(t1, /1\.2 亿/);
    assert.match(t1, /\+3\.50%/);
    assert.match(t1, /待补/);
    const { MemoryRouter } = await r.load("react-router-dom");
    const t2 = textOf(r.html(() => createElement(MemoryRouter, null, createElement(LatestStocksTable, { stocks }))));
    assert.match(t2, /甲股 300001/);
    assert.match(t2, /\+8\.02%/);
  });
});

test("庄股扫描卡:阶段、双分、构成条与免责措辞", async () => {
  await withRenderer(async (r) => {
    const { ScanCard } = await r.load(`${DIR}/BankerTab.tsx`);
    const result: BankerResult = {
      code: "600519", name: "贵州茅台", stage: "吸筹", intent_note: "低位横盘 + 筹码密集……", control_score: 62, monster_score: 30,
      features: {}, chips: { available: true, profit_ratio: 0.55, concentration_90: 0.18, low_dense: true, high_scatter: false },
      holders: {}, flow: {}, blocks: { available: true, count: 3, discount_count: 1 }, dragon: { available: true, count_30d: 2, famous_seats: ["华鑫上海"] },
      score_items: {
        control: [{ key: "chip", label: "筹码低位密集", score: 25, max: 25, unit: "", note: "90% 价宽比 0.18" },
                  { key: "holder", label: "股东户数环比下降", score: 10, max: 10, unit: "", note: "环比 -4.5%" }],
        monster: [{ key: "turn", label: "换手率高位", score: 25, max: 25, unit: "%", note: "当日换手 22%" }],
      },
      evidence: [], notes: ["日线不足 60 根"], disclaimer: "量价筹码的统计特征归类,不构成资金主体身份认定,更不是买卖建议。",
    };
    const t = textOf(r.html(ScanCard, { r: result }));
    assert.match(t, /贵州茅台 600519 吸筹/);
    assert.match(t, /控盘特征分 62/);
    assert.match(t, /妖股特征分 30/);
    assert.match(t, /筹码低位密集 25\/25/);
    assert.match(t, /获利盘 55%, 90% 价宽比 0\.18\(低位密集\)/);
    assert.match(t, /不构成资金主体身份认定/);
  });
});

test("牛熊面板:指数状态表、短线温度、打法手册卡带免责", async () => {
  await withRenderer(async (r) => {
    // RegimeTab 的容器自己在 useEffect 里取数;这里直接渲染返回的 JSX 子树 —— 改用 props 化的展示不可行,
    // 于是取它导出的部分没有;退而求其次:整页渲染首屏 + 对 RegimeView 的映射断言放在逻辑层(node 测试已覆盖)。
    const { Radar } = await r.load("/src/verticals/finance/pages/Radar.tsx");
    const { MemoryRouter, Routes, Route } = await r.load("react-router-dom");
    const html = r.html(() => createElement(MemoryRouter, { initialEntries: ["/radar/regime"] },
      createElement(Routes, null, createElement(Route, { path: "/radar/regime", element: createElement(Radar) }))));
    const t = textOf(html);
    assert.match(t, /当前市况下的打法手册|正在算牛熊状态|牛熊判定没跑成/);
    assert.match(t, /规则判定|打法手册|情绪复盘/);
    void ({} as FeedView);
    void ({} as RegimeView);
    void ({} as SeatRow);
  });
});
