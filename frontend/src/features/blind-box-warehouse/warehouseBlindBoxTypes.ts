import type { SolanaNetwork } from "../../shared/config/appConfig";
import type {
  BlindBoxOpeningStatus,
  BlindBoxOrderStatus,
  BlindBoxPageResult,
  BlindBoxRarity,
  BuyerBlindBoxOrder,
} from "../blind-box/blindBoxTypes";

/** 库管可见的系列状态决定可编辑范围。 / Operator-visible series states govern the actions available. */
export type WarehouseBlindBoxSeriesStatus = "DRAFT" | "PUBLISHED" | "PAUSED";

/** 单件库存从可分配到奖品发放的状态。 / Physical stock progresses from availability to prize delivery. */
export type WarehouseBlindBoxInventoryStatus = "AVAILABLE" | "ALLOCATED" | "ISSUED";

/** 盲盒款式的稀有度与公开市场一致。 / The warehouse and public market use the same rarity tiers. */
export type WarehouseBlindBoxRarity = BlindBoxRarity;

/** 入库实物品类。 / Physical stock categories. */
export type WarehouseBlindBoxCategory = "CARD" | "TOY";

/** 验收时核对的实物凭据。 / Physical identifier checked during intake. */
export type WarehouseBlindBoxIdentityKind = "GRADING_CERTIFICATE" | "ITEM_SERIAL";

/** 按付款状态筛选库管订单。 / Filters warehouse orders by payment progress. */
export type WarehouseBlindBoxOrderStatus = BlindBoxOrderStatus;

/** 按开盒和领取状态筛选已付款订单。 / Filters paid orders by reveal and claim progress. */
export type WarehouseBlindBoxOpeningStatus = BlindBoxOpeningStatus;

/** 库管查询返回同一订单视图，由后端限定当前系列和网络。 / The operator sees the same order view scoped to the current series and network by the backend. */
export type WarehouseBlindBoxOrder = BuyerBlindBoxOrder;

/** 受当前库管会话网络限制的系列资料。 / Series details scoped to the operator's current network. */
export interface WarehouseBlindBoxSeries {
  /** 系列 UUID 和所属网络。 / Series UUID and its network. */
  seriesId: string;
  network: SolanaNetwork;
  /** 系列名称和可选买家展示资料。 / Title and optional buyer-facing details. */
  title: string;
  description: string | null;
  publicCoverUri: string | null;
  /** 每盒整数 lamports 的十进制字符串，及该批次固定收款公钥。 / Whole lamports per box as a decimal string and the treasury key fixed for this series. */
  priceLamports: string;
  treasuryWallet: string;
  /** 当前发售状态和冻结的初始件数，草稿初始件数为空。 / Current sale state and fixed initial count, which is null in drafts. */
  status: WarehouseBlindBoxSeriesStatus;
  initialTotal: number | null;
  /** 创建和发布本批次的库管公钥，发布前后者为空。 / Creating and publishing operator keys, with the latter null before publication. */
  createdByWallet: string;
  publishedByWallet: string | null;
  /** ISO 8601 时间，未发布或未暂停时相应字段为空。 / ISO 8601 timestamps, with publication and pause null when inapplicable. */
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  pausedAt: string | null;
  /** 登记实物总件数和未被订单占位的可售件数。 / Registered physical units and sellable units not held by orders. */
  inventoryCount: number;
  availableCount: number;
}

/** 库管可见真实名称的款式资料。 / Variant details including the real title visible to operators. */
export interface WarehouseBlindBoxVariant {
  /** 款式和所属系列 UUID。 / Variant and parent series UUIDs. */
  variantId: string;
  seriesId: string;
  /** 实际名称、稀有度和可选公开图片。 / Actual title, rarity, and optional public image. */
  title: string;
  rarity: WarehouseBlindBoxRarity;
  publicImageUri: string | null;
  /** 冻结的初始件数，发布前为空。 / Frozen initial count, null until publication. */
  initialQuantity: number | null;
  /** 非负展示顺序和当前已登记件数。 / Nonnegative display order and current registered stock. */
  displayOrder: number;
  inventoryCount: number;
}

/** 入池记录及内部验收资料，仅库管界面展示。 / Prize stock record and internal inspection details for warehouse operators. */
export interface WarehouseBlindBoxInventory {
  /** 库存、系列、款式和实物档案 UUID。 / Stock, series, variant, and physical custody UUIDs. */
  inventoryId: string;
  seriesId: string;
  variantId: string;
  itemId: string;
  /** 实物分配与发放状态。 / Allocation and delivery state of the physical item. */
  status: WarehouseBlindBoxInventoryStatus;
  /** 登记人钱包公钥和 ISO 8601 登记、更新时间。 / Registering wallet key and ISO 8601 intake and update times. */
  registeredByWallet: string;
  registeredAt: string;
  updatedAt: string;
  /** 实物品类与规范化唯一核验键。 / Physical category and normalized unique identity key. */
  category: WarehouseBlindBoxCategory;
  physicalIdentity: string;
  /** 验收标题、品相、私有仓位及可选公开图片。 / Verified title, condition, private warehouse location, and optional public image. */
  displayTitle: string;
  verifiedCondition: string;
  warehouseLocation: string;
  publicImageUri: string | null;
}

/**
 * 库管列表响应的通用分页信息。 / Shared pagination shape for operator lists.
 * @template T 当前页的库管视图类型。 / Operator view type for rows on the current page.
 */
export type WarehouseBlindBoxPage<T> = BlindBoxPageResult<T>;
