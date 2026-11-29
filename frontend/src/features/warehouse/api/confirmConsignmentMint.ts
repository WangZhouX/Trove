import { apiFetch } from "../../../shared/http/apiFetch";
import type { PrepareConsignmentMintResponse } from "./prepareConsignmentMint";

/** 查找链上铸造结果的参数。 / Criteria for finding the on-chain mint result. */
export interface ConfirmConsignmentMintRequest {
  /** 已经提交的 Base58 签名，省略时根据实物登记查找。 / Submitted Base58 signature. Omit to recover from the item record. */
  signature?: string;
}

/** 已提交交易或链上恢复查询对应的寄存信息。 / Consignment associated with a submitted transaction or recovery query. */
type ConfirmConsignmentMintBase = Pick<
  PrepareConsignmentMintResponse,
  "network" | "consignmentId" | "itemId" | "recipientWallet"
>;

/** 后端独立验证并同步的铸造状态。 / Mint state independently verified and indexed by the backend. */
export type ConfirmConsignmentMintResponse = ConfirmConsignmentMintBase & (
  | {
    /** 交易或实物登记尚未达到最终确认。 / The transaction or item record has not finalized. */
    status: "PENDING";
    /** 尚未确认的签名和地址在后端未知时为空。 / Unconfirmed signature and addresses can be absent. */
    signature: string | null;
    mintAddress: string | null;
    itemRecordAddress: string | null;
  }
  | {
    /** 后端已验证最终确认并同步寄存单和收藏。 / The backend verified finality and indexed the consignment and collection. */
    status: "MINTED";
    /** 已最终确认的交易签名、Mint 地址及实物登记地址。 / Finalized signature, mint address, and item record address. */
    signature: string;
    mintAddress: string;
    itemRecordAddress: string;
  }
);

/**
 * 在仓库详情提交签名或补查该单的铸造结果。 / Submit the signature or recover an existing mint from the warehouse record.
 * @param token 当前库管会话令牌。 / Current operator session token.
 * @param consignmentId 寄存单 UUID。 / Consignment UUID.
 * @param body 交易签名，或供链上补查的空对象。 / Transaction signature, or an empty object for on-chain recovery.
 * @param signal 离开详情或切换账户时取消。 / Cancels the request on record exit or account switch.
 * @returns 尚待最终确认或已铸造的业务状态。 / Business status indicating pending finality or successful mint.
 */
export function confirmConsignmentMint(
  token: string,
  consignmentId: string,
  body: ConfirmConsignmentMintRequest,
  signal?: AbortSignal,
): Promise<ConfirmConsignmentMintResponse> {
  return apiFetch(`/api/v1/warehouse/consignments/${encodeURIComponent(consignmentId)}/mint-confirmation`, {
    method: "POST",
    body,
    token,
    signal,
  });
}
