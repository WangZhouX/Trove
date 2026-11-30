package io.trove.backend.api;

import com.fasterxml.jackson.annotation.JsonIgnore;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * 买家与库管员共用的盲盒订单 JSON 模型。
 * JSON models for buyer and warehouse blind-box orders.
 */
public final class BlindBoxOrderApi {

    /** 组织盲盒订单接口的模型。 / Groups blind-box order API models. */
    private BlindBoxOrderApi() {
    }

    /**
     * 买家确认当前报价并申请一盒付款资格。 / Requests checkout for one box at the reviewed price.
     *
     * @param seriesId 购买页选中的盲盒批次 / release selected on the checkout page
     * @param clientRequestId 买家单次下单操作的重试标识 / idempotency key for one checkout attempt
     * @param expectedPriceLamports 页面核对的每盒整数 lamports 价格，以十进制字符串传递 /
     *        reviewed whole-lamport price per box, supplied as a decimal string
     */
    public record CreateRequest(UUID seriesId, UUID clientRequestId, String expectedPriceLamports) {
    }

    /**
     * 买家广播交易后的同步请求。 / Synchronization request after the buyer broadcasts a transaction.
     *
     * @param signature Base58 交易签名，省略时按订单的链上地址补查 /
     *        Base58 transaction signature, omitted to recover by the order's on-chain address
     */
    public record ConfirmRequest(String signature) {
    }

    /** 盲盒订单的付款状态。 / Payment state of a blind-box order. */
    public enum OrderStatus {
        /** 订单占用一盒名额，等待核验付款。 / The order holds one unit of capacity while awaiting payment proof. */
        PENDING_PAYMENT,
        /** 付款已最终确认，已分配一件实物。 / Payment is finalized and one physical item has been allocated. */
        PAID,
        /** 截止槽之后确认未付款，已释放名额。 / Absence of payment was verified after the cutoff and the hold was released. */
        EXPIRED
    }

    /** 开盒和 NFT 领取进度，也用于订单筛选。 / Reveal and NFT claim progress, also used by order filters. */
    public enum OpeningStatus {
        /** 已付款但尚未揭晓，订单的 opening 对象为空。 / Paid and unrevealed, represented by a null opening on the order. */
        UNOPENED,
        /** 奖品已揭晓，领取尚未完成。 / Prize revealed and its claim is pending. */
        MINT_PENDING,
        /** NFT 已通过最终确认并同步。 / The NFT was finalized and indexed. */
        COMPLETED
    }

    /**
     * 买家订单详情及库管员在当前网络可核对的订单视图。
     * Buyer order details also available to the operator on the current network.
     *
     * @param orderId 盲盒订单 UUID / blind-box order UUID
     * @param seriesId 发售批次 UUID / release batch UUID
     * @param seriesTitle 已选批次的公开名称 / public title of the selected release
     * @param network 订单所属 Solana 网络 / Solana network of the order
     * @param buyerWallet 付款和领取使用的钱包地址 / paying and claiming wallet address
     * @param clientRequestId 原下单请求标识，用于恢复同一订单的付款授权 /
     *        original checkout key for restoring payment on the same order
     * @param quantity 本订单盒数，首版固定为 1 / number of boxes on the order, fixed at one
     * @param priceLamports 订单锁定的整数 lamports 价格，以十进制字符串返回 /
     *        locked whole-lamport order price as a decimal string
     * @param status 付款状态 / payment state
     * @param expiresAtSlot 付款授权允许的最后一个区块槽，以十进制字符串返回 /
     *        last slot accepted by payment authorization, as a decimal string
     * @param createdAt 后端创建订单及占位的 UTC 时间 / UTC time when the order and hold were created
     * @param paidAt 付款核验并分配实物的 UTC 时间，未支付时为空 / UTC time of payment indexing and allocation, null when unpaid
     * @param expiredAt 核对没有链上付款并释放占位的 UTC 时间，仅过期时有值 /
     *        UTC time a proven unpaid hold was released, set only when expired
     * @param payment 付款回执，核验入库前为空 / payment receipt, null until verification and indexing
     * @param opening 开盒与领奖进度，首次开盒前为空 / reveal and claim progress, null before opening
     */
    public record BuyerOrder(
            UUID orderId, UUID seriesId, String seriesTitle, String network, String buyerWallet,
            UUID clientRequestId, int quantity, String priceLamports, OrderStatus status, String expiresAtSlot,
            OffsetDateTime createdAt, OffsetDateTime paidAt, OffsetDateTime expiredAt, PaymentReceipt payment,
            OpeningView opening
    ) {
    }

    /**
     * 单笔盲盒订单的已核验链上付款回执。 / Verified on-chain payment receipt for one blind-box order.
     *
     * @param receiptAddress 此订单的付款凭证 PDA / payment receipt PDA for this order
     * @param signature 最终确认的 Base58 交易签名 / finalized Base58 transaction signature
     * @param eventIndex 从 0 开始的付款事件序号 / zero-based payment event ordinal
     * @param finalizedSlot 付款交易所在区块槽，以十进制字符串返回 / finalized transaction slot as a decimal string
     */
    public record PaymentReceipt(String receiptAddress, String signature, int eventIndex, String finalizedSlot) {
    }

    /**
     * 已开盒订单的奖品与铸造状态。 / Prize and mint state for a revealed order.
     *
     * @param status 已揭晓待领取或已完成 / revealed and awaiting claim, or completed
     * @param openedAt 首次开盒的 UTC 时间 / UTC time of the first reveal
     * @param completedAt 铸造已最终确认并索引的 UTC 时间，完成前为空 /
     *        UTC time the finalized mint was indexed, null before completion
     * @param prize 已分配的奖品资料 / allocated prize information
     * @param mintAddress 最终确认并索引的 Mint，完成前为空 / finalized and indexed mint, null until completion
     * @param mintSignature 最终确认铸造签名，完成前为空 / finalized mint signature, null until completion
     * @param lastErrorCode 可向当前订单买家展示的失败原因代码，没有错误时为空 /
     *        buyer-visible claim error code, null if no error is recorded
     */
    public record OpeningView(
            OpeningStatus status, OffsetDateTime openedAt, OffsetDateTime completedAt, Prize prize,
            String mintAddress, String mintSignature, String lastErrorCode
    ) {
    }

    /**
     * 开盒后可展示给订单买家的奖品资料。 / Prize information shown to the order buyer after opening.
     *
     * @param itemId 实物档案 UUID，领取完成后用来跳转藏品详情 /
     *        custody item UUID used to open the collectible detail after claiming
     * @param variantId 已分配奖品对应的系列款式 / release variant of the allocated prize
     * @param title 揭晓后的展示名称 / display title after reveal
     * @param rarity 款式稀有度 / variant rarity
     * @param category 已验收实物品类 / verified physical collectible category
     * @param publicImageUri 可公开的奖品图，未设置时为空 / public prize image URI, null when unset
     */
    public record Prize(
            UUID itemId, UUID variantId, String title, String rarity, String category, String publicImageUri
    ) {
    }

    /**
     * 等待买家钱包签名的付款交易。 / Payment transaction awaiting the buyer's wallet signature.
     *
     * @param transactionBase64 后端协签的 Base64 交易 / backend co-signed transaction encoded in Base64
     * @param lastValidBlockHeight 该交易区块哈希的最后有效区块高度，以十进制字符串返回 /
     *        last valid block height for this transaction blockhash, as a decimal string
     * @param receiptAddress 此订单唯一付款凭证 PDA / unique payment receipt PDA for this order
     * @param treasuryWallet 订单锁定的收款钱包地址 / treasury wallet fixed by the order
     */
    public record PaymentTransaction(
            String transactionBase64, String lastValidBlockHeight, String receiptAddress, String treasuryWallet
    ) {
    }

    /**
     * 等待买家钱包签名的 NFT 领取交易。 / NFT claim transaction awaiting the buyer's wallet signature.
     *
     * @param transactionBase64 后端协签的 Base64 交易 / backend co-signed transaction encoded in Base64
     * @param lastValidBlockHeight 该交易区块哈希的最后有效区块高度，以十进制字符串返回 /
     *        last valid block height for this transaction blockhash, as a decimal string
     * @param itemId 此订单固定的实物 UUID / physical item UUID fixed by the order
     * @param recipientWallet 有权领取的原订单买家钱包 / original order buyer entitled to claim the NFT
     * @param itemRecordAddress 实物登记 PDA / item record PDA
     * @param expectedMintAddress 签名前核对的预期 Mint，重试时沿用 / expected mint for review before signing, reused on retries
     */
    public record ClaimTransaction(
            String transactionBase64, String lastValidBlockHeight, UUID itemId, String recipientWallet,
            String itemRecordAddress, String expectedMintAddress
    ) {
    }

    /**
     * 购买确认页所需的订单及可选付款授权。 / Order and optional payment authorization used by checkout.
     *
     * @param order 本次创建或查回的订单 / newly created or recovered order
     * @param paymentTransaction 当前签名交易，订单无法继续付款时为空 /
     *        transaction for signing, null when the order can no longer be paid
     * @param created 内部标记首次创建，HTTP 使用 201，重试使用 200 /
     *        internal flag for HTTP 201 on creation and 200 on retry
     */
    public record Checkout(BuyerOrder order, PaymentTransaction paymentTransaction, @JsonIgnore boolean created) {
    }

    /**
     * 领取页所需的订单及可选铸造授权。 / Order and optional mint authorization used by the claim page.
     *
     * @param order 当前开盒与领取进度 / current reveal and claim progress
     * @param claimTransaction 当前签名交易，铸造已索引时为空 / transaction for signing, null once the mint is indexed
     */
    public record Claim(BuyerOrder order, ClaimTransaction claimTransaction) {
    }

    /**
     * 拥有稳定顺序的订单分页结果。 / Stably ordered order page.
     *
     * @param items 当前页记录，可以为空数组 / records for this page, possibly empty
     * @param page 从 1 开始的页码 / one-based page number
     * @param size 每页最多返回的记录数 / maximum number of records returned per page
     * @param total 满足筛选条件的总记录数 / total number of records satisfying the filters
     * @param <T> 当前页的订单视图类型 / order view type returned by the page
     */
    public record PageResult<T>(List<T> items, int page, int size, long total) {
    }
}
