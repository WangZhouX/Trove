package io.trove.backend.service;

import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;

/**
 * 对已登记的实体藏品协签兑换交易，并独立核验最终确认的链上结果。
 * Co-signs redemptions for registered collectibles and independently verifies finalized on-chain results.
 */
public interface RedemptionChainGateway {

    /**
     * 签署一笔需持有人追加签名的兑换交易。复用签名窗口时保持交易消息不变。
     * Signs a redemption transaction for the holder to complete. Reuses the same message for an existing signing window.
     *
     * @param target 会话和私有草稿关联的公开链上字段 / public on-chain fields associated with the session and private draft
     * @param blockhash 已保留的近期块哈希，新建窗口为空 / reserved recent blockhash, null to open a new window
     * @param lastValidBlockHeight 已保留块哈希的有效高度，新建窗口为空 / validity height of the reserved hash, null for a new window
     * @return 部分签名交易、块哈希、有效高度和待创建凭证 / partially signed transaction, hash, validity height, and expected receipt
     * @throws ChainException 链上状态或本地签名配置不允许协签时 / if chain state or signing configuration prevents co-signing
     */
    Prepared prepare(Target target, String blockhash, Long lastValidBlockHeight);

    /**
     * 验证成功兑换，签名丢失时可通过永久凭证地址恢复。
     * Verifies a successful redemption, recovering it by the permanent receipt address when the signature is lost.
     *
     * @param target 当前钱包和草稿限定的对象 / item scoped to the active wallet and draft
     * @param signature 已广播交易的第一签名，恢复时为空 / first signature of the submitted transaction, null for recovery
     * @return 最终确认的兑换证明，交易待确认或凭证不存在时为空 / finalized proof, empty while pending or before receipt creation
     * @throws ChainException 交易不匹配、执行失败或 RPC 不可用时 / for a mismatched or failed transaction or unavailable RPC
     */
    Optional<Finalized> findFinalized(Target target, String signature);

    /**
     * 读取最终确认的区块高度，用于确定已经过期的签名窗口。
     * Reads the finalized block height to identify an expired signing window.
     *
     * @param network 会话对应的 Solana 网络 / Solana cluster bound to the session
     * @return 最终确认区块高度 / finalized block height
     * @throws ChainException RPC 不可用时 / when the RPC endpoint is unavailable
     */
    long finalizedBlockHeight(String network);

    /**
     * 兑换交易采用的公开标识，不包含收件资料。
     * Public identifiers used by the redemption transaction, with no recipient details.
     *
     * @param network 会话对应的网络 / cluster bound to the session
     * @param itemId 实物 UUID / physical item UUID
     * @param draftId 随机兑换草稿 UUID / random redemption draft UUID
     * @param redeemerWallet 签名持有人钱包 / signing holder wallet
     * @param mintAddress 已登记的 NFT Mint 公钥 / registered NFT mint public key
     */
    record Target(String network, UUID itemId, UUID draftId, String redeemerWallet, String mintAddress) {
    }

    /**
     * 等待用户签名的前端交易参数。
     * Frontend transaction parameters awaiting the user's signature.
     *
     * @param serializedTransaction 带后端部分签名的 Base64 交易 / Base64 transaction partially signed by the backend
     * @param blockhash 交易包含的近期块哈希 / recent blockhash present in the transaction
     * @param lastValidBlockHeight 最近块哈希的最后有效区块高度 / last valid block height for the recent hash
     * @param receiptAddress 按实物派生的兑换凭证地址 / redemption receipt address derived from the item
     */
    record Prepared(String serializedTransaction, String blockhash, long lastValidBlockHeight, String receiptAddress) {
    }

    /**
     * PostgreSQL 投影所需的最终链上凭据。
     * Final on-chain proof needed by the PostgreSQL projection.
     *
     * @param signature 成功交易的第一签名 / first signature of the successful transaction
     * @param receiptAddress 永久兑换凭证 PDA / permanent redemption receipt PDA
     * @param slot 最终确认交易所在的区块槽 / slot of the finalized transaction
     * @param eventIndex 交易内已验证事件的从零开始编号 / zero-based ordinal of the verified event in the transaction
     * @param blockTime RPC 返回的区块时间，未返回时为空 / RPC block time, null when unavailable
     * @param programId 发出兑换事件的 Trove 程序公钥 / public key of the Trove program that emitted the redemption event
     */
    record Finalized(String signature, String receiptAddress, long slot, int eventIndex, OffsetDateTime blockTime,
                     String programId) {
    }

    /** 可映射到业务层的脱敏失败类型。 / Sanitized failure categories mapped by the business layer. */
    enum Failure {
        UNAVAILABLE, MISMATCH, FAILED, ALREADY_REDEEMED, INELIGIBLE
    }

    /** 仅携带稳定失败类型，省去原始 RPC 响应和密钥路径。 / Carries only the stable failure category, omitting RPC responses and key paths. */
    final class ChainException extends RuntimeException {

        /** 供业务层决定响应状态和重试方式。 / Lets the business layer choose a response status and retry strategy. */
        private final Failure failure;

        /**
         * 创建可以安全映射到 API 的失败异常。
         * Creates a failure exception safe to map to the API.
         *
         * @param failure 已脱敏的失败类型 / sanitized failure category
         */
        public ChainException(Failure failure) {
            super(failure.name());
            this.failure = failure;
        }

        /** @return 供业务层映射的失败类型 / failure category for business-layer mapping */
        public Failure failure() {
            return failure;
        }
    }
}
