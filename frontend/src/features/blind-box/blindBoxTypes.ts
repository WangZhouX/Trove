import type { SolanaNetwork } from "../../shared/config/appConfig";

/** 买家可见的发售状态。 / Release lifecycle states visible to buyers. */
export type BlindBoxSeriesStatus = "PUBLISHED" | "PAUSED";

/** 实际库存和发售状态共同决定的可用性。 / Availability derived from stock and release state. */
export type BlindBoxAvailability = "AVAILABLE" | "TEMPORARILY_UNAVAILABLE" | "SOLD_OUT" | "PAUSED";

/** 奖池的款式稀有度。 / Rarity of a prize-pool variant. */
export type BlindBoxRarity = "STANDARD" | "RARE" | "SECRET";

/** 市场列表使用的公开系列。 / Public releases shown on the market list. */
export interface BlindBoxSeriesSummary {
  /** 系列 UUID 与发售所属网络。 / Release UUID and its Solana network. */
  seriesId: string;
  network: SolanaNetwork;
  /** 公开名称、可选介绍和封面。 / Public title, optional description, and optional cover. */
  title: string;
  description: string | null;
  publicCoverUri: string | null;
  /** 单盒整数 lamports 价格，以十进制字符串返回。 / Whole-lamport unit price as a decimal string. */
  priceLamports: string;
  /** 发布状态与当前可用性，暂停优先。 / Publication state and current availability, with pauses taking precedence. */
  status: BlindBoxSeriesStatus;
  availability: BlindBoxAvailability;
  /** 发布时的总盒数和当前未被占用的可售数量。 / Total boxes at release and the current unheld quantity. */
  initialTotal: number;
  availableCount: number;
  /** 发布日期和时间，附时区。 / Publication timestamp with offset. */
  publishedAt: string;
}

/** 系列详情返回的脱敏款式。 / Sanitized variant returned on a release detail. */
export interface BlindBoxVariant {
  /** 款式 UUID 与稀有度。 / Variant UUID and rarity. */
  variantId: string;
  rarity: BlindBoxRarity;
  /** 隐藏款使用通用名称，且公开图为空。 / Secret variants use a generic title and no public image. */
  title: string;
  publicImageUri: string | null;
  /** 发布时的款式件数及展示顺序。 / Variant count at publication and display order. */
  initialQuantity: number;
  displayOrder: number;
}

/** 详情接口在公开摘要基础上带有公开奖池。 / Public summary with a prize pool attached by the detail endpoint. */
export interface BlindBoxSeriesDetail extends BlindBoxSeriesSummary {
  /** 按展示顺序和款式 UUID 排序。 / Sorted by display order and variant UUID. */
  variants: BlindBoxVariant[];
}

/** 付款授权与确认状态。 / Payment authorization and settlement states. */
export type BlindBoxOrderStatus = "PENDING_PAYMENT" | "PAID" | "EXPIRED";

/** 仅匹配已付款订单的开盒或领取筛选值。 / Reveal or claim filters that match only paid orders. */
export type BlindBoxOpeningStatus = "UNOPENED" | "MINT_PENDING" | "COMPLETED";

/** 最终确认并已入库的付款回执。 / A finalized and indexed payment receipt. */
export interface BlindBoxPaymentReceipt {
  /** 付款凭证 PDA 和最终确认的 Base58 签名。 / Payment receipt PDA and finalized Base58 signature. */
  receiptAddress: string;
  signature: string;
  /** 从零开始的事件序号及十进制字符串槽位。 / Zero-based event index and slot as a decimal string. */
  eventIndex: number;
  finalizedSlot: string;
}

/** 开盒后才向买家揭晓的实物奖品。 / Physical prize disclosed to the buyer only after opening. */
export interface BlindBoxPrize {
  /** 实物及款式 UUID。 / Physical item and variant UUIDs. */
  itemId: string;
  variantId: string;
  /** 已揭晓名称、稀有度及已验收品类。 / Revealed title, rarity, and verified category. */
  title: string;
  rarity: BlindBoxRarity;
  category: "CARD" | "TOY";
  /** 可选奖品公开图。 / Optional public prize image. */
  publicImageUri: string | null;
}

/** 开盒云端视图与奖品领取进度。 / Server opening record and prize claim progress. */
export interface BlindBoxOpening {
  /** 有开盒记录时才返回领取进度。 / Claim state is available once an opening record exists. */
  status: Exclude<BlindBoxOpeningStatus, "UNOPENED">;
  /** 开盒和领取完成时间，均为附时区时间。 / Opening and claim completion timestamps with offset. */
  openedAt: string;
  completedAt: string | null;
  /** 已揭晓奖品。 / Revealed prize. */
  prize: BlindBoxPrize;
  /** 最终确认并入库后的 Mint 与铸造签名。 / Finalized and indexed mint address and mint signature. */
  mintAddress: string | null;
  mintSignature: string | null;
  /** 最近的公开领取错误码，正常时为空。 / Most recent public claim error code, null when absent. */
  lastErrorCode: string | null;
}

/** 会话范围内的盲盒订单。 / Blind-box order scoped to the current session. */
export interface BuyerBlindBoxOrder {
  /** 订单 UUID、系列 UUID 及系列公开名称。 / Order UUID, release UUID, and public series title. */
  orderId: string;
  seriesId: string;
  seriesTitle: string;
  /** 付款与领取所用的网络和钱包。 / Solana network and wallet used to pay and claim. */
  network: SolanaNetwork;
  buyerWallet: string;
  /** 原下单请求号，用于恢复同一订单付款。 / Original checkout key for resuming payment on this order. */
  clientRequestId: string;
  /** 首版固定一盒，报价为整数 lamports 的十进制字符串。 / One box in the first version, quoted as whole lamports in a decimal string. */
  quantity: 1;
  priceLamports: string;
  /** 核验付款状态及允许付款的最后槽位，槽位为十进制字符串。 / Verified payment state and the last eligible slot as a decimal string. */
  status: BlindBoxOrderStatus;
  expiresAtSlot: string;
  /** 下单、付款核验及释放占位时间，后两项未发生时为空。 / Created, payment-indexed, and reservation-release times, with null for pending events. */
  createdAt: string;
  paidAt: string | null;
  expiredAt: string | null;
  /** 未核验付款时为空，开盒前没有开盒记录。 / Payment is null before verification and opening is null before reveal. */
  payment: BlindBoxPaymentReceipt | null;
  opening: BlindBoxOpening | null;
}

/**
 * 包含精确匹配数的后端分页响应。 / Backend page with the exact match count.
 * @template T 当前页中的记录类型。 / Record type on the current page.
 */
export interface BlindBoxPageResult<T> {
  /** 当前记录、从 1 开始的页码、页容量及匹配总数。 / Records, one-based page, page size, and total number of matches. */
  items: T[];
  page: number;
  size: number;
  total: number;
}
