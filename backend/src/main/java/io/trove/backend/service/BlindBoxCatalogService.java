package io.trove.backend.service;

import io.trove.backend.api.BlindBoxCatalogApi.*;
import io.trove.backend.api.MarketApi.PageResult;
import io.trove.backend.service.WalletSessionService.Identity;
import tools.jackson.databind.JsonNode;

import java.util.List;
import java.util.UUID;

/** 读取公开系列并负责仓库的草稿、入池、复核及发售状态。 / Public reads and warehouse lifecycle for blind-box releases. */
public interface BlindBoxCatalogService {

    /** 查询公开系列。 / Page through public releases.
     * @param network 公开查询网络 / requested network
     * @param page 页码 / page number
     * @param size 每页数量 / page size
     * @return 公开系列页 / public release page
     */
    PageResult<PublicSeries> listPublic(String network, int page, int size);

    /** 查询含款式的公开详情。 / Load public detail with prize variants.
     * @param network 公开查询网络 / requested network
     * @param seriesId 系列编号 / release ID
     * @return 买家可见详情 / buyer-visible detail
     */
    PublicSeries getPublic(String network, UUID seriesId);

    /** 读取买家可见的款式图片。 / Read an image visible to a buyer.
     * @param network 公开查询网络 / requested network
     * @param seriesId 系列编号 / release ID
     * @param variantId 款式编号 / variant ID
     * @return 已公开的 WebP 正文 / public WebP bytes
     * @throws io.trove.backend.api.BlindBoxException 系列、款式或公开图片不可见 / series, variant, or image is unavailable
     */
    byte[] readPublicVariantImage(String network, UUID seriesId, UUID variantId);

    /** 查询库管的系列列表。 / Page through releases for warehouse staff.
     * @param actor 库管会话 / operator session
     * @param status 可选状态 / optional lifecycle filter
     * @param page 页码 / page number
     * @param size 每页数量 / page size
     * @return 同网络系列页 / same-network release page
     */
    PageResult<WarehouseSeries> listWarehouse(Identity actor, String status, int page, int size);

    /** 查询库管系列详情。 / Load private release details.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @return 库管可见详情 / operator-visible release
     */
    WarehouseSeries getWarehouse(Identity actor, UUID seriesId);

    /** 创建系列草稿。 / Create a release draft.
     * @param actor 创建库管 / creating operator
     * @param request 新建表单 / creation form
     * @return 新建草稿 / created draft
     */
    WarehouseSeries createSeries(Identity actor, SeriesRequest request);

    /** 部分更新草稿条款。 / Partially update a draft.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @param patch 提交的变更字段 / submitted changed fields
     * @return 更新后的草稿 / updated draft
     */
    WarehouseSeries updateSeries(Identity actor, UUID seriesId, JsonNode patch);

    /** 查询库管完整款式。 / Load full variants for warehouse staff.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @return 已排序的款式 / ordered variants
     */
    List<WarehouseVariant> listVariants(Identity actor, UUID seriesId);

    /** 新建草稿款式。 / Create a draft variant.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @param request 款式表单 / variant form
     * @return 新建款式 / created variant
     */
    WarehouseVariant createVariant(Identity actor, UUID seriesId, VariantRequest request);

    /** 修改草稿款式。 / Update a draft variant.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @param variantId 款式编号 / variant ID
     * @param patch 提交的变更字段 / submitted changed fields
     * @return 更新后的款式 / updated variant
     */
    WarehouseVariant updateVariant(Identity actor, UUID seriesId, UUID variantId, JsonNode patch);

    /** 为当前网络的草稿或发售系列设置款式照片。 / Set a variant photo for a draft or released series on the session network.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @param variantId 款式编号 / variant ID
     * @param imageBytes 已通过上传校验的 WebP 正文 / validated WebP upload bytes
     * @throws io.trove.backend.api.BlindBoxException 会话无权写入或找不到款式 / unauthorized session or missing variant
     */
    void uploadVariantImage(Identity actor, UUID seriesId, UUID variantId, byte[] imageBytes);

    /** 移除尚无实物的草稿款式。 / Remove a draft variant with no enrolled pieces.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @param variantId 款式编号 / variant ID
     */
    void deleteVariant(Identity actor, UUID seriesId, UUID variantId);

    /** 分页查阅逐件奖池库存。 / Page through individual prize stock.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @param variantId 可选款式 / optional variant
     * @param status 可选库存状态 / optional stock status
     * @param page 页码 / page number
     * @param size 每页数量 / page size
     * @return 逐件实物页 / page of individual items
     */
    PageResult<WarehouseInventory> listInventory(Identity actor, UUID seriesId, UUID variantId, String status,
                                                 int page, int size);

    /** 查询单件库管库存。 / Load one warehouse inventory entry.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @param inventoryId 库存编号 / inventory ID
     * @return 库管可见的实物资料 / private physical details
     */
    WarehouseInventory getInventory(Identity actor, UUID seriesId, UUID inventoryId);

    /** 为草稿验收入池或附加已建档的奖品。 / Register or enroll an accepted prize in a draft.
     * @param actor 验收入池的库管 / enrolling operator
     * @param seriesId 系列编号 / release ID
     * @param request 验收入池表单 / inspection and enrollment form
     * @return 新入池库存 / newly enrolled entry
     */
    WarehouseInventory addInventory(Identity actor, UUID seriesId, InventoryRequest request);

    /** 更正草稿的实物信息或改选款式。 / Correct a draft prize or move it to another variant.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @param inventoryId 库存编号 / inventory ID
     * @param patch 提交的更正字段 / submitted corrections
     * @return 更正后的库存 / corrected inventory entry
     */
    WarehouseInventory updateInventory(Identity actor, UUID seriesId, UUID inventoryId, JsonNode patch);

    /** 草稿移出实物，保留原验收档案。 / Remove a piece from a draft while retaining its custody record.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @param inventoryId 库存编号 / inventory ID
     */
    void deleteInventory(Identity actor, UUID seriesId, UUID inventoryId);

    /** 复核买家看到的条款与发布条件。 / Preview public terms and verify publication prerequisites.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @return 买家视角和阻塞信息 / buyer-facing view and blockers
     */
    PublishPreview preview(Identity actor, UUID seriesId);

    /** 发布并冻结系列数量。 / Publish and freeze initial unit counts.
     * @param actor 发布库管 / publishing operator
     * @param seriesId 系列编号 / release ID
     * @return 已发布系列 / published release
     */
    WarehouseSeries publish(Identity actor, UUID seriesId);

    /** 暂停新占位。 / Pause new payment holds.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @return 暂停后的系列 / paused release
     */
    WarehouseSeries pause(Identity actor, UUID seriesId);

    /** 恢复新占位。 / Resume new payment holds.
     * @param actor 库管会话 / operator session
     * @param seriesId 系列编号 / release ID
     * @return 恢复发售的系列 / reopened release
     */
    WarehouseSeries resume(Identity actor, UUID seriesId);
}
