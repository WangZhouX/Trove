package io.trove.backend.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.math.BigInteger;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * 每行对应一盒订单，记录库存占位、固定报价、最终付款凭证和分配的唯一实物。
 * One row per box order, recording the capacity hold, fixed quote, finalized payment proof, and single allocated unit.
 *
 * @param orderId 后端生成的订单 UUID，也是派生单次付款凭证地址的业务标识。
 *        Server-generated order UUID used to derive the single-payment receipt address.
 * @param seriesId 购买的盲盒批次 UUID。
 *        UUID of the purchased blind-box batch.
 * @param network 订单付款和 NFT 发放的 Solana 网络，与批次网络一致。
 *        Solana network for payment and NFT delivery, matching the release network.
 * @param buyerWallet 提交订单的已认证钱包地址，也是领取 NFT 的钱包。
 *        Authenticated ordering wallet and NFT recipient.
 * @param clientRequestId 客户端生成的幂等请求 UUID，在网络和买家钱包范围内唯一。
 *        Client-generated idempotency UUID unique within a network and buyer wallet.
 * @param priceLamports 下单时锁定的单盒价格，单位为 lamports。
 *        Price for one box fixed when the order is created, in lamports.
 * @param treasuryWallet 下单时固定的收款钱包 Base58 地址。
 *        Base58 recipient wallet fixed at order creation.
 * @param status 付款状态，PENDING_PAYMENT 占可售名额，PAID 已最终确认付款并分配实物，EXPIRED 已释放占位。
 *        Payment state: PENDING_PAYMENT holds capacity, PAID has finalized payment and a prize, and EXPIRED has released the hold.
 * @param expiresAtSlot Anchor 付款授权的截止 Solana 槽编号，付款指令仅接受不晚于此槽的授权。
 *        Last Solana slot at which the Anchor payment authorization is valid.
 * @param paymentReceiptAddress 按订单和链上程序派生的付款凭证 PDA 地址，创建订单时记录。
 *        Order-specific payment receipt PDA derived using the on-chain program and recorded at order creation.
 * @param paymentTxSignature 经核验的最终付款交易签名，付款未确认时为空。
 *        Verified finalized payment transaction signature, null without finalized payment.
 * @param paymentEventIndex 最终付款交易中的事件序号，从 0 开始，付款未确认时为空。
 *        Zero-based event ordinal within the finalized payment transaction, null without finalized payment.
 * @param allocatedInventoryId 付款最终确认后分配的同批次唯一实物库存 UUID，付款未确认时为空。
 *        Unique same-batch inventory UUID assigned after payment finality, null without finalized payment.
 * @param createdAt 下单占位和固定报价的时间。
 *        Time the order reserved capacity and fixed its quote.
 * @param updatedAt 订单最近一次更新时间。
 *        Time of the latest order update.
 * @param paidAt 后端记录最终付款并分配实物的时间，付款未确认时为空。
 *        Time the backend recorded finalized payment and allocated a prize, null without finalized payment.
 * @param expiredAt 核对链上凭证未创建后释放占位的时间，非过期订单为空。
 *        Time the hold was released after verifying the absence of a payment receipt, null for orders that did not expire.
 */
@TableName("blind_box_order")
public record BlindBoxOrderDO(
        @TableId(value = "order_id", type = IdType.INPUT) UUID orderId,
        @TableField("series_id") UUID seriesId,
        @TableField("network") String network,
        @TableField("buyer_wallet") String buyerWallet,
        @TableField("client_request_id") UUID clientRequestId,
        @TableField("price_lamports") BigInteger priceLamports,
        @TableField("treasury_wallet") String treasuryWallet,
        @TableField("status") String status,
        @TableField("expires_at_slot") BigInteger expiresAtSlot,
        @TableField("payment_receipt_address") String paymentReceiptAddress,
        @TableField("payment_tx_signature") String paymentTxSignature,
        @TableField("payment_event_index") Integer paymentEventIndex,
        @TableField("allocated_inventory_id") UUID allocatedInventoryId,
        @TableField("created_at") OffsetDateTime createdAt,
        @TableField("updated_at") OffsetDateTime updatedAt,
        @TableField("paid_at") OffsetDateTime paidAt,
        @TableField("expired_at") OffsetDateTime expiredAt
) {

    /** @return 后端生成的订单 UUID，也是派生单次付款凭证地址的业务标识。 / Server-generated order UUID used to derive the single-payment receipt address. */
    public UUID getOrderId() {
        return orderId;
    }

    /** @return 购买的盲盒批次 UUID。 / UUID of the purchased blind-box batch. */
    public UUID getSeriesId() {
        return seriesId;
    }

    /** @return 订单付款和 NFT 发放的 Solana 网络，与批次网络一致。 / Solana network for payment and NFT delivery, matching the release network. */
    public String getNetwork() {
        return network;
    }

    /** @return 提交订单的已认证钱包地址，也是领取 NFT 的钱包。 / Authenticated ordering wallet and NFT recipient. */
    public String getBuyerWallet() {
        return buyerWallet;
    }

    /** @return 客户端生成的幂等请求 UUID，在网络和买家钱包范围内唯一。 / Client-generated idempotency UUID unique within a network and buyer wallet. */
    public UUID getClientRequestId() {
        return clientRequestId;
    }

    /** @return 下单时锁定的单盒价格，单位为 lamports。 / Price for one box fixed when the order is created, in lamports. */
    public BigInteger getPriceLamports() {
        return priceLamports;
    }

    /** @return 下单时固定的收款钱包 Base58 地址。 / Base58 recipient wallet fixed at order creation. */
    public String getTreasuryWallet() {
        return treasuryWallet;
    }

    /** @return 付款状态，PENDING_PAYMENT 占可售名额，PAID 已最终确认付款并分配实物，EXPIRED 已释放占位。 / Payment state: PENDING_PAYMENT holds capacity, PAID has finalized payment and a prize, and EXPIRED has released the hold. */
    public String getStatus() {
        return status;
    }

    /** @return Anchor 付款授权的截止 Solana 槽编号，付款指令仅接受不晚于此槽的授权。 / Last Solana slot at which the Anchor payment authorization is valid. */
    public BigInteger getExpiresAtSlot() {
        return expiresAtSlot;
    }

    /** @return 按订单和链上程序派生的付款凭证 PDA 地址，创建订单时记录。 / Order-specific payment receipt PDA derived using the on-chain program and recorded at order creation. */
    public String getPaymentReceiptAddress() {
        return paymentReceiptAddress;
    }

    /** @return 经核验的最终付款交易签名，付款未确认时为空。 / Verified finalized payment transaction signature, null without finalized payment. */
    public String getPaymentTxSignature() {
        return paymentTxSignature;
    }

    /** @return 最终付款交易中的事件序号，从 0 开始，付款未确认时为空。 / Zero-based event ordinal within the finalized payment transaction, null without finalized payment. */
    public Integer getPaymentEventIndex() {
        return paymentEventIndex;
    }

    /** @return 付款最终确认后分配的同批次唯一实物库存 UUID，付款未确认时为空。 / Unique same-batch inventory UUID assigned after payment finality, null without finalized payment. */
    public UUID getAllocatedInventoryId() {
        return allocatedInventoryId;
    }

    /** @return 下单占位和固定报价的时间。 / Time the order reserved capacity and fixed its quote. */
    public OffsetDateTime getCreatedAt() {
        return createdAt;
    }

    /** @return 订单最近一次更新时间。 / Time of the latest order update. */
    public OffsetDateTime getUpdatedAt() {
        return updatedAt;
    }

    /** @return 后端记录最终付款并分配实物的时间，付款未确认时为空。 / Time the backend recorded finalized payment and allocated a prize, null without finalized payment. */
    public OffsetDateTime getPaidAt() {
        return paidAt;
    }

    /** @return 核对链上凭证未创建后释放占位的时间，非过期订单为空。 / Time the hold was released after verifying the absence of a payment receipt, null for orders that did not expire. */
    public OffsetDateTime getExpiredAt() {
        return expiredAt;
    }
}
