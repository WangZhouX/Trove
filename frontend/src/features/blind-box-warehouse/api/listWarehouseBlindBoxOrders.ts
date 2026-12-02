import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type {
  WarehouseBlindBoxOpeningStatus,
  WarehouseBlindBoxOrder,
  WarehouseBlindBoxOrderStatus,
  WarehouseBlindBoxPage,
} from "../warehouseBlindBoxTypes";

/** 系列订单管理的分页和可选筛选。 / Pagination and optional filters for release order management. */
export interface ListWarehouseBlindBoxOrdersRequest {
  /** 从 1 开始的页码及每页大小，分别默认为 1 和 20，最多 100 条。 / One-based page and size, defaulting to 1 and 20, capped at 100 rows. */
  page?: number;
  size?: number;
  /** 可选付款状态和开盒或领取状态，开盒筛选只匹配已付款订单。 / Optional payment and reveal or claim states, with reveal filtering paid orders only. */
  status?: WarehouseBlindBoxOrderStatus;
  openingStatus?: WarehouseBlindBoxOpeningStatus;
  /** 可选的买家 Base58 公钥，精确查询。 / Optional buyer Base58 public key for exact matching. */
  buyerWallet?: string;
}

/** 当前页的订单及符合筛选的总数。 / Current page of orders and total matching rows. */
export type ListWarehouseBlindBoxOrdersResponse = WarehouseBlindBoxPage<WarehouseBlindBoxOrder>;

/**
 * 打开系列订单管理、筛选或翻页时查询当前批次。 / Loads the current release orders when management opens, filters, or pages.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param request 分页、状态及买家筛选。 / Pagination, state, and buyer filters.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 含已核验付款及开盒进度的订单分页。 / Order page with verified payment and reveal progress.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function listWarehouseBlindBoxOrders(
  token: string,
  seriesId: string,
  request: ListWarehouseBlindBoxOrdersRequest = {},
  signal?: AbortSignal,
): Promise<ListWarehouseBlindBoxOrdersResponse> {
  /** 把当前选择的过滤条件交给后端，库管令牌限定网络。 / Send the selected filters to the backend and scope by the operator's token. */
  const query = new URLSearchParams({ page: String(request.page ?? 1), size: String(request.size ?? 20) });
  if (request.status) query.set("status", request.status);
  if (request.openingStatus) query.set("openingStatus", request.openingStatus);
  if (request.buyerWallet) query.set("buyerWallet", request.buyerWallet);
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/orders?${query}`, { token, signal });
}
