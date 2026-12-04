package io.trove.backend.api;

import java.util.UUID;

/**
 * 实物兑换签名及最终确认的传输契约。
 * Wire contracts for signing and finalizing a physical redemption.
 */
public final class RedemptionExecutionApi {

    /** 禁止实例化响应容器。 / Prevents instantiating the contract container. */
    private RedemptionExecutionApi() {
    }

    /**
     * 钱包在「兑换实物」签名之前收到的部分签名交易。
     * Partially signed transaction delivered to the Redeem Item form before wallet signing.
     *
     * @param draftId 绑定收件资料的随机引用 / random reference binding the delivery details
     * @param network 会话的 Solana 网络 / Solana cluster of the session
     * @param itemId 实物编号 / physical item identifier
     * @param redeemerWallet 必须为交易签名的持有人 / owner required to sign the transaction
     * @param mintAddress 将销毁一份的 NFT Mint / NFT mint from which one token will be burned
     * @param receiptAddress 唯一兑换凭证 PDA / unique redemption receipt PDA
     * @param serializedTransaction 已获得后端授权签名的 Base64 Solana 交易 / Base64 Solana transaction with the backend authorization signature
     * @param blockhash Solana 近期块哈希 / Solana recent blockhash
     * @param lastValidBlockHeight 最后有效区块高度的十进制字符串 / last valid block height as a decimal string
     */
    public record Transaction(UUID draftId, String network, UUID itemId, String redeemerWallet,
                              String mintAddress, String receiptAddress, String serializedTransaction,
                              String blockhash, String lastValidBlockHeight) {
    }

    /**
     * 广播后或恢复签名时交给后端核验的请求。
     * Verification input after broadcasting or when recovering a signature.
     *
     * @param signature 客户端观察到的交易签名，可空表示从兑换凭证补查 /
     *                  client-observed transaction signature, null to recover by receipt
     */
    public record ConfirmationRequest(String signature) {
    }

    /** 钱包流程的可观察状态。 / Observable states of the wallet flow. */
    public enum Status {
        /** 原交易已失效，草稿仍可签名。 / Prior transaction expired and the draft is still signable. */
        DRAFT,
        /** 等待确认或原签名窗口关闭。 / Awaiting finality or closure of the signing window. */
        PENDING,
        /** 已销毁并建立发货单。 / Burn finalized and shipment created. */
        CONFIRMED,
        /** 应用草稿到期。 / Application draft expired. */
        EXPIRED,
        /** 交易执行失败，且草稿不再签名。 / Transaction failed and this draft is no longer signable. */
        FAILED
    }

    /**
     * 兑换和发货单的安全确认结果。
     * Safe confirmation result for the redemption and its shipment.
     *
     * @param draftId 当前钱包的草稿引用 / current wallet's draft reference
     * @param status 当前兑换确认状态 / current redemption confirmation state
     * @param signature 已确认签名或待查的客户端签名 / finalized signature or client signature being checked
     * @param shipmentId 已建立的唯一发货单号，未确认时为空 / unique created shipment ID, null before confirmation
     * @param receiptAddress 已确认的兑换凭证 PDA，未确认时为空 / finalized redemption receipt PDA, null before confirmation
     */
    public record Confirmation(UUID draftId, Status status, String signature, UUID shipmentId, String receiptAddress) {
    }
}