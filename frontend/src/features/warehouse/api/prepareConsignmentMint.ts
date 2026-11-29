import { apiFetch } from "../../../shared/http/apiFetch";
import type { SolanaNetwork } from "../../../shared/config/appConfig";

/** 原样交给钱包审核的后端授权交易。 / Backend-authorized transaction to show the wallet unchanged. */
export interface PrepareConsignmentMintResponse {
  /** 准备交易时使用的 Solana 网络。 / Solana network used to prepare the transaction. */
  network: SolanaNetwork;
  /** 状态为已验收待铸造的寄存单 UUID。 / UUID of the approved consignment awaiting mint. */
  consignmentId: string;
  /** 仓库验收时确定的实物 UUID。 / Custody item UUID assigned at inspection. */
  itemId: string;
  /** 原寄存人接收 NFT 的 Base58 地址。 / Original depositor's Base58 address that receives the NFT. */
  recipientWallet: string;
  /** 使用实物编号派生的唯一 NFT Mint。 / Unique NFT mint derived from the custody item ID. */
  mintAddress: string;
  /** 链上实物登记账户的 Base58 地址。 / Base58 address of the on-chain item record. */
  itemRecordAddress: string;
  /** 带后台授权签名、缺少库管钱包签名的交易字节。 / Transaction bytes with the backend authorization but without the operator signature. */
  transactionBase64: string;
  /** 允许广播该交易的最后一个区块高度。 / Last block height at which this transaction can be broadcast. */
  lastValidBlockHeight: number;
}

/**
 * 仓库单据验收通过后，库管员点击准备铸造时加载交易和接收人。 / Load the transaction and recipient when the operator prepares to mint an approved warehouse record.
 * @param token 当前库管会话令牌。 / Current operator session token.
 * @param consignmentId 寄存单 UUID，由所选详情提供。 / Consignment UUID from the selected record.
 * @param signal 离开详情或切换账户时取消。 / Cancels the request on record exit or account switch.
 * @returns 可审核的交易及其关联账户。 / Reviewable transaction and its associated accounts.
 */
export function prepareConsignmentMint(
  token: string,
  consignmentId: string,
  signal?: AbortSignal,
): Promise<PrepareConsignmentMintResponse> {
  return apiFetch(`/api/v1/warehouse/consignments/${encodeURIComponent(consignmentId)}/mint-transaction`, {
    method: "POST",
    token,
    signal,
  });
}
