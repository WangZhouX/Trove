import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxCategory, WarehouseBlindBoxIdentityKind, WarehouseBlindBoxInventory } from "../warehouseBlindBoxTypes";

/** 已建档实物关联方式，服务端检查实物仍在库且未绑定 Mint。 / Attaches stock already registered in custody, subject to the server's in-vault and unminted checks. */
interface ExistingBlindBoxStock {
  /** 目标款式及已登记的实物 UUID。 / Target variant UUID and existing custody item UUID. */
  variantId: string;
  itemId: string;
}

/** 首次建档方式，提交已核对的仓库验收信息。 / Registers a new physical item using verified warehouse inspection details. */
interface NewBlindBoxStock {
  /** 目标款式 UUID，新建档不传实物 UUID。 / Target variant UUID, with no existing item UUID for new intake. */
  variantId: string;
  itemId?: null;
  /** 藏品类别和凭据类型。 / Collectible category and evidence kind. */
  category: WarehouseBlindBoxCategory;
  identityKind: WarehouseBlindBoxIdentityKind;
  /** 鉴定机构或厂商及唯一凭据编号。 / Grading issuer or manufacturer and the unique certificate or serial number. */
  identityIssuer: string;
  identityNumber: string;
  /** 验收后的实物名称和品相，各最多 120 字符。 / Verified physical title and condition, up to 120 characters each. */
  displayTitle: string;
  verifiedCondition: string;
  /** 内部仓位，最多 100 字符。 / Internal warehouse location, up to 100 characters. */
  warehouseLocation: string;
  /** 可公开展示的图片 URI，最多 1024 字符。 / Optional public image URI, up to 1024 characters. */
  publicImageUri?: string | null;
}

/** 使用已有档案关联或验收新实物的入池请求。 / Enrollment request for existing or newly verified physical stock. */
export type AddWarehouseBlindBoxInventoryRequest = ExistingBlindBoxStock | NewBlindBoxStock;

/** 当前库管会话范围内的库存记录和验收信息。 / Stock record and inspection details in the operator's session scope. */
export type AddWarehouseBlindBoxInventoryResponse = WarehouseBlindBoxInventory;

/**
 * 将已建档奖品或本次新验收的仓库实物加入指定款式。 / Adds a previously registered prize or a newly inspected warehouse item to the selected variant.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param request 已建档编号或新实物验收资料。 / Existing custody ID or new inspection details.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 已登记的奖池库存记录及稳定的实物档案 UUID。 / Registered pool stock and its stable custody item UUID.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function addWarehouseBlindBoxInventory(
  token: string,
  seriesId: string,
  request: AddWarehouseBlindBoxInventoryRequest,
  signal?: AbortSignal,
): Promise<AddWarehouseBlindBoxInventoryResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/inventory`, { method: "POST", token, body: request, signal });
}
