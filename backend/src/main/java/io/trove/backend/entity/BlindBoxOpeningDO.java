package io.trove.backend.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * 一单一次的奖品揭晓与 NFT 领取状态，最终 NFT 绑定通过订单实物查 chain_asset。
 * One prize reveal and NFT claim per order, with the finalized NFT binding obtained through the order item in chain_asset.
 *
 * @param orderId 已付款且分配实物的唯一订单 UUID，主键兼外键确保每单最多一次开盒。
 *        UUID of the paid, allocated order. The shared primary and foreign key allows at most one opening per order.
 * @param status 领取状态，MINT_PENDING 为已开盒待领取，COMPLETED 为 NFT 已最终确认到账。
 *        Claim state: MINT_PENDING after reveal and before delivery, or COMPLETED after finalized NFT delivery.
 * @param expectedMintAddress 首次开盒按奖品实物 item_id 派生的预期 Mint 地址，补查和重试沿用此值。
 *        Expected mint address derived from the physical item ID on first opening and reused for reconciliation and retries.
 * @param mintTxSignature 待确认时为已知的最近一次领取交易签名，未提交时为空，完成时为最终确认签名。
 *        Latest known claim signature while pending, null before submission, and the finalized signature on completion.
 * @param lastErrorCode 最近一次可重试失败的内部错误代码，未记录失败或已完成时为空。
 *        Internal code for the latest retryable failure, null when no failure is recorded or the claim is complete.
 * @param openedAt 首次揭晓已分配实物的时间。
 *        Time the assigned prize was first revealed.
 * @param updatedAt 开盒与领奖记录最近一次更新时间。
 *        Time of the latest opening and claim update.
 * @param completedAt 后端核对最终铸造并同步实物和 NFT 的时间，领取未完成时为空。
 *        Time the backend verified finalized minting and synchronized the physical unit and NFT, null while the claim is pending.
 */
@TableName("blind_box_opening")
public record BlindBoxOpeningDO(
        @TableId(value = "order_id", type = IdType.INPUT) UUID orderId,
        @TableField("status") String status,
        @TableField("expected_mint_address") String expectedMintAddress,
        @TableField("mint_tx_signature") String mintTxSignature,
        @TableField("last_error_code") String lastErrorCode,
        @TableField("opened_at") OffsetDateTime openedAt,
        @TableField("updated_at") OffsetDateTime updatedAt,
        @TableField("completed_at") OffsetDateTime completedAt
) {

    /** @return 已付款且分配实物的唯一订单 UUID，主键兼外键确保每单最多一次开盒。 / UUID of the paid, allocated order. The shared primary and foreign key allows at most one opening per order. */
    public UUID getOrderId() {
        return orderId;
    }

    /** @return 领取状态，MINT_PENDING 为已开盒待领取，COMPLETED 为 NFT 已最终确认到账。 / Claim state: MINT_PENDING after reveal and before delivery, or COMPLETED after finalized NFT delivery. */
    public String getStatus() {
        return status;
    }

    /** @return 首次开盒按奖品实物 item_id 派生的预期 Mint 地址，补查和重试沿用此值。 / Expected mint address derived from the physical item ID on first opening and reused for reconciliation and retries. */
    public String getExpectedMintAddress() {
        return expectedMintAddress;
    }

    /** @return 待确认时为已知的最近一次领取交易签名，未提交时为空，完成时为最终确认签名。 / Latest known claim signature while pending, null before submission, and the finalized signature on completion. */
    public String getMintTxSignature() {
        return mintTxSignature;
    }

    /** @return 最近一次可重试失败的内部错误代码，未记录失败或已完成时为空。 / Internal code for the latest retryable failure, null when no failure is recorded or the claim is complete. */
    public String getLastErrorCode() {
        return lastErrorCode;
    }

    /** @return 首次揭晓已分配实物的时间。 / Time the assigned prize was first revealed. */
    public OffsetDateTime getOpenedAt() {
        return openedAt;
    }

    /** @return 开盒与领奖记录最近一次更新时间。 / Time of the latest opening and claim update. */
    public OffsetDateTime getUpdatedAt() {
        return updatedAt;
    }

    /** @return 后端核对最终铸造并同步实物和 NFT 的时间，领取未完成时为空。 / Time the backend verified finalized minting and synchronized the physical unit and NFT, null while the claim is pending. */
    public OffsetDateTime getCompletedAt() {
        return completedAt;
    }
}
