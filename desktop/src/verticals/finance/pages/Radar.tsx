/**
 * 雷达(盘中实战):盘中快讯 / 席位雷达 / 庄股扫描 / 牛熊周期,一个页面四个分页。
 * 地址:`/radar` 与 `/radar/seats|banker|regime`(子页在 router.tsx 里写死,与盯盘同款);
 * 分页从**地址路径**读 —— 路由注册的是字面路径,useParams 拿不到 :tab,读参数会永远停在第一页。
 * 全部只读公开数据 + 本机落盘,页面不认识物理端点,类型在 radar/types.ts。
 */
import { useLocation, useNavigate } from "react-router-dom";
import { Crosshair, RadioTower, TrendingUp, Users } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { PageTabs, type PageTab } from "@/components/ui/PageTabs";
import { FeedTab } from "@/radar/FeedTab";
import { SeatsTab } from "@/radar/SeatsTab";
import { BankerTab } from "@/radar/BankerTab";
import { RegimeTab } from "@/radar/RegimeTab";

type Tab = "feed" | "seats" | "banker" | "regime";
const TABS: PageTab<Tab>[] = [
  { key: "feed", label: "盘中快讯", icon: RadioTower },
  { key: "seats", label: "席位雷达", icon: Users },
  { key: "banker", label: "庄股扫描", icon: Crosshair },
  { key: "regime", label: "牛熊周期", icon: TrendingUp },
];
const isTab = (v: string | undefined): v is Tab => TABS.some((t) => t.key === v);

const SUBTITLES: Record<Tab, string> = {
  feed: "财联社电报 + 华尔街见闻 7×24,页面开着时自动轮询;按自选持仓打标;信源地图写清重要信息都在哪里发",
  seats: "龙虎榜营业部(席位)聚合与次日溢价;席位库是公开报道口径的参考表,可自行维护",
  banker: "量价筹码的统计特征与阶段归类(吸筹 / 洗盘 / 拉升 / 出货)+ 妖股特征分;是特征不是身份认定",
  regime: "指数年线规则判定的牛熊状态 × 短线情绪温度,按市况给出历史规律归纳的观察清单",
};

export function Radar() {
  const { pathname } = useLocation();
  // /radar/banker → ["", "radar", "banker"];/radar 本身落回 feed
  const seg = pathname.split("/")[2];
  const tab: Tab = isTab(seg) ? seg : "feed";
  const navigate = useNavigate();
  return (
    <div>
      <PageHeader title="雷达" subtitle={SUBTITLES[tab]} />
      <PageTabs label="雷达分页" value={tab} onChange={(t) => navigate(`/radar/${t}`)} options={TABS} />
      {tab === "feed" && <FeedTab />}
      {tab === "seats" && <SeatsTab />}
      {tab === "banker" && <BankerTab />}
      {tab === "regime" && <RegimeTab />}
    </div>
  );
}
