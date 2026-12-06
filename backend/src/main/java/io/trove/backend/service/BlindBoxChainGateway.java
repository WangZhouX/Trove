package io.trove.backend.service;

import io.trove.backend.api.BlindBoxOrderApi.ClaimTransaction;
import io.trove.backend.api.BlindBoxOrderApi.PaymentTransaction;

import java.math.BigInteger;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;

/**
 * 盲盒链上适配契约，仅接收已验证的交易事实。实现可协签并返回交易，不能广播买家的交易。
 * Blind-box chain contract for verified transaction facts. Implementations may partially sign and return
 * transactions, leaving submission to the buyer.
 */
public interface BlindBoxChainGateway {

    /**
     * 为新订单派生唯一付款回执账户并取得链上截止槽。 / Derives the receipt account and deadline for a new order.
     * @param terms 新订单固定付款条款 / immutable payment terms
     * @return 回执地址与截止槽 / receipt address and deadline
     */
    PaymentWindow paymentWindow(PaymentTerms terms);

    /**
     * 准备绑定原订单、回执和截止槽的部分签名付款交易。 / Prepares a partially signed payment bound to the order and its window.
     * @param subject 固定的订单及期限，已存在订单可更新块哈希 / immutable order and deadline, with refreshable blockhash
     * @return 供买家签名的付款交易 / payment transaction for buyer signing
     */
    PaymentTransaction preparePayment(PaymentSubject subject);

    /**
     * 独立核验付款及期限，用最终确认的账户读取证明缺失。
     * Verifies payment independently and uses finalized account state to establish absence.
     * @param subject 按原单重新构造的完整付款主题 / payment subject reconstructed from the original order
     * @param signature 仅用于定位的可空交易签名 / optional signature used only as a lookup hint
     * @return 待确认、过期证据或成功付款凭证 / pending, proven expiration or finalized payment
     */
    PaymentCheck inspectPayment(PaymentSubject subject, String signature);

    /**
     * 准备同一订单的一次性领取交易。 / Prepares a single-use claim for the same order.
     * @param subject 订单绑定的奖品、付款凭证及接收钱包 / order-bound prize, payment proof and recipient
     * @return 供买家签名的领取交易 / claim transaction for buyer signing
     */
    ClaimTransaction prepareClaim(ClaimSubject subject);

    /**
     * 核验最终领取指令及该笔交易内的 NFT 到账。 / Verifies the finalized claim and delivery within that transaction.
     * @param subject 订单绑定的链上与实物标识 / order-bound chain and custody identifiers
     * @param signature 可空签名，缺失时按订单领取凭证补查 / optional signature, with recovery by order claim receipt
     * @return 经核验的最终领取信息，尚未找到时为空 / verified finalized claim, or empty while none is visible
     * @throws io.trove.backend.api.BlindBoxException 仅在核验这笔领取失败后报告 BLIND_BOX_TRANSACTION_FAILED
     *     / reports BLIND_BOX_TRANSACTION_FAILED only after verifying a finalized failure of this claim
     */
    Optional<FinalizedClaim> findClaim(ClaimSubject subject, String signature);

    /**
     * 固定付款授权所需的全部条款。 / Immutable terms required for payment authorization.
     * @param orderId 服务端分配的唯一订单 UUID / unique server-issued order UUID
     * @param seriesId 发布批次 UUID / release batch UUID
     * @param network Solana 网络 / Solana cluster
     * @param programId 当前网络的 Trove 程序公钥 / configured Trove program public key
     * @param buyerWallet Phantom 签名的钱包 / buyer's Phantom signer
     * @param treasuryWallet 固定收款公钥 / fixed treasury public key
     * @param priceLamports 单盒正整数价格 / positive whole-lamport box price
     */
    record PaymentTerms(UUID orderId, UUID seriesId, String network, String programId, String buyerWallet,
                        String treasuryWallet, BigInteger priceLamports) { }

    /**
     * 付款授权的不可变回执与期限。 / Immutable receipt address and expiration of a payment authorization.
     * @param receiptAddress 按程序及订单派生的付款 PDA / receipt PDA derived from program and order
     * @param expiresAtSlot 最后一个允许付款的链上槽 / last on-chain slot allowing payment
     */
    record PaymentWindow(String receiptAddress, BigInteger expiresAtSlot) { }

    /**
     * 可签名及核验的订单身份。 / Order identity used for authorization and verification.
     * @param terms 付款固定条款 / immutable payment terms
     * @param window 付款凭证 PDA 和截止槽 / payment receipt PDA and expiry slot
     */
    record PaymentSubject(PaymentTerms terms, PaymentWindow window) { }

    /** 最终付款检查的结果类型。 / Finalized payment inspection outcomes. */
    sealed interface PaymentCheck permits PendingPayment, AbsentPayment, FinalizedPayment { }

    /** 付款尚未最终确认且未证明过期。 / Payment is pending and expiration has not been established. */
    record PendingPayment() implements PaymentCheck { }

    /**
     * 最终确认的账户检查证明订单付款凭证不存在。 / Finalized account read proving the receipt is absent.
     * @param finalizedSlot 能证明不存在的账户读取上下文 / finalized account context at which the receipt was absent
     */
    record AbsentPayment(BigInteger finalizedSlot) implements PaymentCheck { }

    /**
     * 按回执 PDA 和成功指令解码的最终付款。 / Finalized payment decoded from the receipt PDA and successful instruction.
     * @param subject 由链上数据解码的付款主题 / payment subject decoded from on-chain data
     * @param event 交易内唯一的最终事件位置 / unique location of the finalized event
     */
    record FinalizedPayment(PaymentSubject subject, Event event) implements PaymentCheck { }

    /**
     * 同一笔已付款订单的领取目标。 / Claim target of a single paid order.
     * @param payment 已付款的原始订单和回执 / original paid order and receipt
     * @param itemId 藏品使用的统一实物 UUID / shared physical item UUID
     * @param itemRecordAddress 确定性实物记录 PDA / deterministic item-record PDA
     * @param expectedMintAddress 确定性 NFT Mint PDA / deterministic NFT mint PDA
     * @param collectionMintAddress 该部署的 Trove 集合 Mint / Trove collection mint of this deployment
     * @param title 经审核可公开的藏品名 / approved public item name
     * @param publicImageUri 可选的公开图 URI / optional public image URI
     */
    record ClaimSubject(PaymentSubject payment, UUID itemId, String itemRecordAddress, String expectedMintAddress,
                        String collectionMintAddress, String title, String publicImageUri) { }

    /**
     * 依据成功指令、实物登记与交易中 NFT 转移后的结果。 / Result verified from the instruction, item record and delivery in the transaction.
     * @param orderId 链上领取指令关联的订单 / order linked by the on-chain claim instruction
     * @param itemId 已注册的实物 UUID / registered physical item UUID
     * @param receiptAddress 已消耗领取资格的付款凭证 / payment receipt used for this claim
     * @param recipientWallet 收到 NFT 的签名钱包 / signing wallet that received the NFT
     * @param itemRecordAddress 链上的实物登记 PDA / on-chain item-record PDA
     * @param mintAddress 实际到账的 NFT Mint / delivered NFT mint
     * @param collectionMintAddress 已核验的 Trove 集合 / verified Trove collection
     * @param event 链上最终领取事件位置 / finalized claim event position
     */
    record FinalizedClaim(UUID orderId, UUID itemId, String receiptAddress, String recipientWallet,
                         String itemRecordAddress, String mintAddress, String collectionMintAddress, Event event) { }

    /**
     * 服务端核验过的成功事件元数据。 / Verified metadata of a successful on-chain event.
     * @param network 核验使用的 Solana 网络 / verified Solana cluster
     * @param programId 发出事件的 Trove 程序 / Trove program emitting the event
     * @param signature 最终确认交易签名 / finalized transaction signature
     * @param eventIndex 交易内稳定事件序号 / stable within-transaction event ordinal
     * @param slot 交易执行区块槽 / slot that executed the transaction
     * @param blockTime 可空的区块时间 / optional block time
     */
    record Event(String network, String programId, String signature, int eventIndex, BigInteger slot,
                 OffsetDateTime blockTime) { }
}
