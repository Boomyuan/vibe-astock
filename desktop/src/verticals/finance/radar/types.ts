/**
 * 雷达页的类型:与 orchestrator/src/finance/radar/ 的输出一一对应(那边是事实源,这边是镜像)。
 * 后端改了形状,这里跟着改;字段缺失时页面按 null/[] 处理,不炸。
 */

export interface TelegraphItem {
  id: string;
  time: string;
  source: string;
  title: string;
  content: string;
  codes: string[];
  mine_codes: string[];
  mine_names: string[];
  important: boolean;
  why: string;
}

export interface FeedView {
  date: string;
  clock: string;
  poll_ms: number;
  new_count: number;
  total: number;
  rows: TelegraphItem[];
  errors: string[];
  notes: string[];
  my_count: number;
  source: string;
}

export interface ScoreItem { key: string; label: string; score: number; max: number; unit: string; note: string }

export interface BankerResult {
  code: string;
  name: string;
  stage: string;
  intent_note: string;
  control_score: number;
  monster_score: number;
  features: Record<string, number | boolean | string | null>;
  chips: { available?: boolean; profit_ratio?: number | null; concentration_90?: number | null; avg_cost?: number | null; peak_price?: number | null; low_dense?: boolean; high_scatter?: boolean; note?: string };
  holders: { available?: boolean; date?: string; holder_num?: number | null; change_ratio_pct?: number | null; shrinking?: boolean; note?: string | null };
  flow: { available?: boolean; days?: number; main_net_total_yuan?: number | null; score?: number; note?: string };
  blocks: { available?: boolean; count?: number; amount_wan_total?: number | null; discount_count?: number };
  dragon: { available?: boolean; count_30d?: number; last_date?: string | null; institution_net_wan?: number | null; famous_seats?: string[] };
  score_items: { control: ScoreItem[]; monster: ScoreItem[] };
  evidence: { field: string; value: unknown; unit: string; note: string }[];
  notes: string[];
  disclaimer: string;
}

export interface BankerView {
  date: string;
  clock: string;
  code: string | null;
  result: BankerResult | null;
  scanned_today: string[];
  notes: string[];
  source: string;
}

export interface SeatRow {
  seat: string;
  buy_wan: number | null;
  sell_wan: number | null;
  net_wan: number | null;
  stock_count: number;
  famous: string[];
  tags: string[];
  next_premium_pct?: number;
  premium_stocks?: number;
  premium_win_rate?: number;
}

export interface SeatStock {
  code: string;
  name: string;
  famous_buy_seats: string[];
  tags: string[];
  next_ret_pct?: number | null;
}

export interface SeatStat {
  seat: string;
  tags: string[];
  count: number;
  net_total_wan: number | null;
  premium_days: number;
  premium_avg_pct: number | null;
  premium_win_rate: number | null;
}

export interface SeatsView {
  dates: string[];
  latest: { date: string; empty: boolean; note?: string } | null;
  latest_seats: SeatRow[];
  latest_stocks: SeatStock[];
  famous_seat_count: number;
  stats: SeatStat[];
  window: number;
  seat_map_note: string;
  notes: string[];
  source: string;
}

export interface RegimeIndex {
  code: string; name: string; days: number; state: string; state_label: string; close: number;
  ma250: number; ma60: number; above_ma250: boolean; ma250_slope_up: boolean;
  high_250d: number; low_250d: number; drawdown_from_high_pct: number; gain_from_low_pct: number;
  crossings_120d: number; volume_ratio_20_250: number | null; note?: string;
}

export interface RegimeResult {
  indices: RegimeIndex[];
  failed: { code: string; name: string; error: string }[];
  overall: { code: string; name: string; state: string; state_label: string; note: string };
  margin: { available: boolean; trend?: string; chg_pct_10d?: number | null; note?: string };
  disclaimer: string;
}

export interface PlaybookCard {
  id: string;
  title: string;
  subtitle: string;
  applies: string[] | "always";
  points: string[];
  theory: string[];
  links: { label: string; to: string }[];
}

export interface RegimeView {
  date: string;
  regime: RegimeResult;
  shortline: { date: string | null; score: number | null; pctile: number | null; rising: boolean | null; trough_days_ago: number | null; trend: string | null };
  playbooks: PlaybookCard[];
  disclaimer: string;
  notes: string[];
  source: string;
}

/** 信源地图(静态数据,前端自带):重要信息都在哪里发、什么时候发、本系统接没接。 */
export interface SourceMapRow {
  what: string;
  where: string;
  when: string;
  how: string;
  status: "已接入" | "部分接入" | "本系统已有" | "未接入";
  link?: string;
}
