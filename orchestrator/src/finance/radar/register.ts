/**
 * 雷达(Vibe AStock 盘中实战)的界面视图登记。由 `../register_tasks.ts` 导入一次 ——
 * 与 shortline/register.ts 同一模式:提供 API 的入口才需要视图,六阶段 CLI 不加载这里。
 *
 * 四个视图:
 * - radar_feed    盘中快讯(POST act 轮询取数,GET 只读历史)
 * - radar_seats   席位雷达(跨日汇总 + 手动取数 / 补溢价)
 * - radar_banker  庄股扫描(单股 / 批量,结果落盘缓存)
 * - radar_regime  牛熊周期(指数牛熊 × 短线情绪 + 打法手册)
 */
import { registerView } from "../../views.ts";
import { radarBankerRun, radarBankerAct } from "./banker.ts";
import { radarFeedAct, radarFeedRun } from "./feed.ts";
import { radarRegimeRun } from "./regime.ts";
import { radarSeatsRun, radarSeatsAct } from "./seats.ts";

registerView({ id: "radar_feed", label: "盘中快讯", run: radarFeedRun, act: (ctx, body, signal) => radarFeedAct(ctx, body, signal) });
registerView({ id: "radar_seats", label: "席位雷达", run: radarSeatsRun, act: (ctx, body, signal) => radarSeatsAct(ctx, body, signal) });
registerView({ id: "radar_banker", label: "庄股扫描", run: radarBankerRun, act: (ctx, body, signal) => radarBankerAct(ctx, body, signal) });
registerView({ id: "radar_regime", label: "牛熊周期", run: (ctx, query, signal) => radarRegimeRun(ctx, query, signal) });
