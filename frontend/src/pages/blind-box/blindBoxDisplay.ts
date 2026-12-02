import type {
  BlindBoxAvailability,
  BlindBoxRarity,
  BuyerBlindBoxOrder,
} from "../../features/blind-box/blindBoxTypes";

/** 公开发售状态标签，反映后端统计的实际库存。 / Public release labels reflecting backend inventory. */
export const availabilityLabels: Record<BlindBoxAvailability, string> = {
  AVAILABLE: "有库存",
  TEMPORARILY_UNAVAILABLE: "暂时无货",
  SOLD_OUT: "已售罄",
  PAUSED: "已暂停",
};

/** 款式和奖品共用的稀有度标签。 / Rarity labels shared by lineup and prize views. */
export const rarityLabels: Record<BlindBoxRarity, string> = {
  STANDARD: "普通款",
  RARE: "稀有款",
  SECRET: "隐藏款",
};

/** 概率小数最多显示四位，时间按浏览器所在时区展示。 / Show up to four probability decimals and use the browser time zone. */
const probabilityFormat = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 4 });
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

/**
 * 读取 URL 中的 1 起始分页参数。 / Reads a one-based page from the URL.
 * @param value URL 的 page 值，未设置时为空。 / URL page value, or null when absent.
 * @returns 合法的 Java int 页码，非法值返回 1。 / Valid Java int page number, with 1 as the fallback.
 */
export function readBlindBoxPage(value: string | null): number {
  const page = value === null ? 0 : Number(value);
  return Number.isInteger(page) && page > 0 && page <= 2_147_483_647 ? page : 1;
}

/**
 * 将发售时的件数占比转换成可读的初始概率。 / Turns the release quantity ratio into readable initial odds.
 * @param quantity 发布时该款实物件数。 / Quantity of this variant at launch.
 * @param total 发布时该系列实物总件数。 / Total quantity of the release at launch.
 * @returns 百分比或数据不可用时的占位符。 / Percentage or a placeholder if the data is unavailable.
 */
export function formatBlindBoxProbability(quantity: number, total: number): string {
  if (total <= 0) return "—";
  const fraction = quantity / total;
  return fraction > 0 && fraction < 0.000001 ? "<0.0001%" : probabilityFormat.format(fraction);
}

/**
 * 格式化订单时间，保留有效的缺省显示。 / Formats an order timestamp with a safe fallback.
 * @param timestamp 后端 ISO 8601 时间字符串。 / Backend ISO 8601 timestamp.
 * @returns 本地时间标签。 / Localized time label.
 */
export function formatBlindBoxTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "—" : dateFormat.format(date);
}

/**
 * 将付款和开盒进度映射成同一个界面状态。 / Maps payment and reveal progress to one UI status.
 * @param order 后端返回的本人订单。 / An order returned for the signed-in wallet.
 * @returns 可显示的订单进度。 / Displayed order state.
 */
export function getBlindBoxOrderLabel(order: BuyerBlindBoxOrder): string {
  if (order.status === "PENDING_PAYMENT") return "待付款";
  if (order.status === "EXPIRED") return "已过期";
  if (order.opening === null) return "待开盒";
  return order.opening.status === "COMPLETED" ? "已领取" : "待领取";
}
