package io.trove.backend.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * 奖池逐件库存，每行关联一件已验收入库的独立实物。
 * Per-unit prize-pool inventory, with each row referencing one independently verified custody item.
 *
 * @param inventoryId 后端生成的奖池库存 UUID。
 *        Server-generated prize inventory UUID.
 * @param seriesId 实物入池的批次 UUID，与款式归属的批次一致。
 *        Prize batch UUID, matched to the variant batch by the composite key.
 * @param variantId 实物所属款式 UUID。
 *        UUID of the variant represented by this physical item.
 * @param itemId 在库实物档案 UUID，同一实物只能关联一个奖池库存记录。
 *        Verified custody item UUID, unique across prize inventory records.
 * @param status 奖池分配状态，AVAILABLE 可分配，ALLOCATED 已分配给付款订单，ISSUED 已最终确认发放 NFT。
 *        Prize allocation state: AVAILABLE, ALLOCATED to a paid order, or ISSUED after NFT delivery is finalized.
 * @param registeredByWallet 登记实物入池的库管员钱包地址。
 *        Wallet of the warehouse operator who registered this prize.
 * @param registeredAt 实物登记入池的时间。
 *        Time the unit was registered in the prize pool.
 * @param updatedAt 奖池库存最近一次更新时间。
 *        Time of the latest prize inventory update.
 */
@TableName("blind_box_inventory")
public record BlindBoxInventoryDO(
        @TableId(value = "inventory_id", type = IdType.INPUT) UUID inventoryId,
        @TableField("series_id") UUID seriesId,
        @TableField("variant_id") UUID variantId,
        @TableField("item_id") UUID itemId,
        @TableField("status") String status,
        @TableField("registered_by_wallet") String registeredByWallet,
        @TableField("registered_at") OffsetDateTime registeredAt,
        @TableField("updated_at") OffsetDateTime updatedAt
) {

    /** @return 后端生成的奖池库存 UUID。 / Server-generated prize inventory UUID. */
    public UUID getInventoryId() {
        return inventoryId;
    }

    /** @return 实物入池的批次 UUID，与款式归属的批次一致。 / Prize batch UUID, matched to the variant batch by the composite key. */
    public UUID getSeriesId() {
        return seriesId;
    }

    /** @return 实物所属款式 UUID。 / UUID of the variant represented by this physical item. */
    public UUID getVariantId() {
        return variantId;
    }

    /** @return 在库实物档案 UUID，同一实物只能关联一个奖池库存记录。 / Verified custody item UUID, unique across prize inventory records. */
    public UUID getItemId() {
        return itemId;
    }

    /** @return 奖池分配状态，AVAILABLE 可分配，ALLOCATED 已分配给付款订单，ISSUED 已最终确认发放 NFT。 / Prize allocation state: AVAILABLE, ALLOCATED to a paid order, or ISSUED after NFT delivery is finalized. */
    public String getStatus() {
        return status;
    }

    /** @return 登记实物入池的库管员钱包地址。 / Wallet of the warehouse operator who registered this prize. */
    public String getRegisteredByWallet() {
        return registeredByWallet;
    }

    /** @return 实物登记入池的时间。 / Time the unit was registered in the prize pool. */
    public OffsetDateTime getRegisteredAt() {
        return registeredAt;
    }

    /** @return 奖池库存最近一次更新时间。 / Time of the latest prize inventory update. */
    public OffsetDateTime getUpdatedAt() {
        return updatedAt;
    }
}
