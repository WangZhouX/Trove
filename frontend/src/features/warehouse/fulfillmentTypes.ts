/** 后端的仓库发货任务状态。 / Backend warehouse shipment states. */
export type ShipmentStatus = "READY" | "SHIPPED" | "DELIVERED" | "EXCEPTION";

/** 当前钱包可见的发货任务摘要。 / Shipment summary visible to the current wallet. */
export interface ShipmentProgress {
  /** 仓库发货任务 UUID。 / Warehouse shipment task UUID. */
  shipmentId: string;
  /** 对应的实体藏品 UUID。 / Associated physical collectible UUID. */
  itemId: string;
  /** 当前仓库履约状态。 / Current warehouse fulfillment state. */
  status: ShipmentStatus;
  /** 发货后登记的承运商和运单号。 / Carrier and tracking identifiers recorded on dispatch. */
  carrierCode: string | null;
  trackingNumber: string | null;
  /** 任务创建、首次出库、签收和最近更新的 ISO 时间。 / ISO timestamps for creation, first dispatch, delivery, and last update. */
  createdAt: string;
  shippedAt: string | null;
  deliveredAt: string | null;
  updatedAt: string;
}

/** 与兑换页和仓库队列共用的履约状态名称。 / Shipment labels shared by redemption progress and the warehouse queue. */
export const shipmentStatusLabels: Record<ShipmentStatus, string> = {
  READY: "待发货",
  SHIPPED: "已发货",
  DELIVERED: "已签收",
  EXCEPTION: "履约异常",
};

/** 页面统一使用本地时区显示完整日期和时间。 / Display full dates and times consistently in the device time zone. */
const fulfillmentDate = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

/**
 * 格式化后端记录时间。 / Format a timestamp from a backend record.
 * @param value 后端 ISO 日期时间。 / Backend ISO date and time.
 * @returns 当前设备时区下的可读时间，非法输入用横线。 / Localized time in the device time zone, or a dash for invalid input.
 */
export function formatFulfillmentTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "—" : fulfillmentDate.format(date);
}
