import { apiFetch } from "../../../shared/http/apiFetch";

/** 当前钱包有权限读取的链上事件。 / Indexed event accessible to the active wallet. */
export interface TransactionReceiptEvent {
  /** 本笔交易内从零开始的事件序号。 / Zero-based event ordinal within the transaction. */
  eventIndex: number;
  /** 事件所属程序与索引后的事件类型。 / Emitting program and indexed event type. */
  programId: string;
  eventType: string;
  /** 最终确认区块槽，用十进制字符串保留精度。 / Finalized slot as an exact decimal string. */
  slot: string;
  /** 区块时间可能缺失，索引时间始终存在。 / Block time may be absent; the index time is always present. */
  blockTime: string | null;
  indexedAt: string;
}

/** 已完成索引并授权当前钱包查看的交易回执。 / Indexed receipt visible to the authenticated wallet. */
export interface TransactionReceiptResponse {
  /** 此次签名所在的 Solana 网络与交易签名。 / Solana network and transaction signature for this lookup. */
  network: string;
  signature: string;
  /** 结果只包含完成最终确认和索引的记录。 / The result represents finalized indexed data. */
  status: "FINALIZED_INDEXED";
  /** 该会话钱包可见的事件摘要。 / Event summaries visible to this wallet session. */
  events: TransactionReceiptEvent[];
}

/** 站内交易回执路由提供的交易标识。 / Transaction identifier supplied by the receipt route. */
export interface TransactionReceiptRequest {
  /** Solana 交易的 Base58 签名字符串。 / Base58 Solana transaction signature. */
  signature: string;
}

/**
 * 查询已登录钱包可访问的回执。 / Fetches a transaction receipt accessible to the signed-in wallet.
 * @param request 当前页面的签名。 / Signature selected on the page.
 * @param token 当前钱包会话令牌。 / Token for the current wallet session.
 * @param signal 切换账户或离开页面时取消请求。 / Cancels the request after a wallet switch or route exit.
 * @returns 已索引的交易和事件。 / Indexed transaction and event data.
 */
export function getTransactionReceipt(
  request: TransactionReceiptRequest,
  token: string,
  signal?: AbortSignal,
): Promise<TransactionReceiptResponse> {
  return apiFetch(`/api/v1/chain/transactions/${encodeURIComponent(request.signature)}`, { token, signal });
}
