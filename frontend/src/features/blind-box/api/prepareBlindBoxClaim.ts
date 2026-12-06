import { apiFetch } from "../../../shared/http/apiFetch";
import type { BuyerBlindBoxOrder } from "../blindBoxTypes";

/** 本人可领取已揭晓奖品的订单。 / Wallet-owned order from which the revealed prize may be claimed. */
export interface PrepareBlindBoxClaimRequest {
  /** 已开盒订单的 UUID。 / UUID of the opened order. */
  orderId: string;
}

/** 同一奖品的客户端审核数据和后端协签交易。 / Review data and backend co-signed transaction for the same prize. */
export interface BlindBoxClaimTransaction {
  /** Base64 协签交易仅在内存等待钱包补签。 / Co-signed Base64 transaction held in memory while awaiting the wallet signature. */
  transactionBase64: string;
  /** 最后有效区块高度，十进制字符串。 / Last valid block height as decimal text. */
  lastValidBlockHeight: string;
  /** 固定实物 UUID、接收人公钥和派生的登记与 Mint 地址。 / Fixed item UUID, recipient key, and derived item record and Mint addresses. */
  itemId: string;
  recipientWallet: string;
  itemRecordAddress: string;
  expectedMintAddress: string;
}

/** 领取订单和可继续签名的授权。 / Claim order and any authorization that remains available for signing. */
export interface PrepareBlindBoxClaimResponse {
  /** 买家已开盒订单。 / Buyer's opened order. */
  order: BuyerBlindBoxOrder;
  /** 已确认到账时为空。 / Null once issuance has already been confirmed. */
  claimTransaction: BlindBoxClaimTransaction | null;
}

/**
 * 在已开盒的订单详情点击「领取 NFT」时核对本次铸造。 / Prepares the same prize mint when the buyer selects Claim NFT in an opened order.
 * @param token 当前买家的签名会话。 / Current buyer's signed session.
 * @param request 已开盒的本人订单 UUID。 / UUID of the current buyer's opened order.
 * @param signal 钱包会话变化或页面关闭时取消。 / Cancels on wallet changes or page exit.
 * @returns 订单和原奖品的协签交易。 / Order and co-signed transaction for the original prize.
 */
export function prepareBlindBoxClaim(
  token: string, { orderId }: PrepareBlindBoxClaimRequest, signal?: AbortSignal,
): Promise<PrepareBlindBoxClaimResponse> {
  return apiFetch("/api/v1/blind-box-orders/" + encodeURIComponent(orderId) + "/claim-transaction", {
    method: "POST", token, signal,
  });
}
