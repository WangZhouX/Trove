import { apiFetch } from "../../../shared/http/apiFetch";

/** 用户确认销毁后，由后端授权器部分签署的兑换交易。 / Redemption transaction partially signed by the backend after the holder approves burning. */
export interface PrepareRedemptionTransactionResponse {
  /** 草稿及待兑换实物的 UUID。 / UUIDs of the draft and physical collectible to redeem. */
  draftId: string;
  itemId: string;
  /** 草稿所属网络及支付网络费用的持有人公钥。 / Draft network and fee-paying holder's public key. */
  network: string;
  redeemerWallet: string;
  /** 待销毁的 NFT Mint 与程序派生的唯一兑换凭证。 / NFT mint to burn and its unique program-derived redemption receipt. */
  mintAddress: string;
  receiptAddress: string;
  /** 传统 Solana 协签交易的 Base64 字节与消息块哈希。 / Base64 legacy transaction with its partial signature and message blockhash. */
  serializedTransaction: string;
  blockhash: string;
  /** 块哈希的最后有效区块高度，采用十进制字符串。 / Last valid block height for the blockhash, as a decimal string. */
  lastValidBlockHeight: string;
}

/**
 * 请求后端核对持有资格并为同一草稿协签。 / Request the backend to verify ownership and authorize the same draft.
 * @param token 当前持有人的钱包会话。 / Active wallet session of the holder.
 * @param draftId 已保存草稿的 UUID。 / UUID of the saved draft.
 * @param signal 离开页面或切换钱包时取消请求。 / Cancels the request on exit or wallet switch.
 * @returns 仅包含公开元数据和部分签名的交易。 / Transaction containing only public metadata and the partial signature.
 */
export function prepareRedemptionTransaction(
  token: string, draftId: string, signal: AbortSignal,
): Promise<PrepareRedemptionTransactionResponse> {
  return apiFetch(`/api/v1/redemption-drafts/${encodeURIComponent(draftId)}/transaction`, {
    method: "POST", token, signal,
  });
}
