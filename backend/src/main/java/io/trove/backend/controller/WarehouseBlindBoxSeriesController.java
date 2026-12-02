package io.trove.backend.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import io.trove.backend.api.BlindBoxCatalogApi;
import io.trove.backend.api.BlindBoxException;
import io.trove.backend.api.MarketApi;
import io.trove.backend.service.BlindBoxCatalogService;
import io.trove.backend.service.WalletSessionService.Identity;
import io.trove.backend.utils.BlindBoxVariantImageUtil;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.InvalidMediaTypeException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.io.IOException;
import java.util.List;
import java.util.UUID;

/**
 * 「盲盒奖池管理」的系列、款式、库存和发售操作，使用库管员的会话网络。
 * Series, variant, inventory, and release operations for Blind Box Pool Management, scoped to the operator's session network.
 */
@RestController
@RequestMapping("/api/v1/warehouse/blind-box-series")
@Tag(name = "盲盒奖池管理")
@SecurityRequirement(name = "walletBearer")
public class WarehouseBlindBoxSeriesController {

    /** 款式图片上传接受的媒体类型。 / Supported variant image upload media type. */
    private static final MediaType WEBP = MediaType.valueOf("image/webp");

    /** 负责奖池草稿、实物库存和发售状态的服务。 / Service for drafts, physical stock and sale states. */
    private final BlindBoxCatalogService catalog;

    /**
     * 注入奖池管理服务。 / Inject the prize pool management service.
     *
     * @param catalog 盲盒目录和运营服务 / blind box catalog and operations service
     */
    public WarehouseBlindBoxSeriesController(BlindBoxCatalogService catalog) {
        this.catalog = catalog;
    }

    /**
     * 「盲盒奖池管理」打开列表、改变筛选或翻页时查询当前网络的批次。
     * Lists batches on the operator's network when opening, filtering, or paging Blind Box Pool Management.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param status 可选的批次状态 / optional release status
     * @param page 从 1 开始的页码 / one-based page number
     * @param size 每页条数，最多 100 / page size, up to 100
     * @return 批次名称、草稿或发售状态、已登记和可售数量、分页总数 / batch names, release states, stock counts and page totals
     */
    @GetMapping
    @Operation(summary = "分页查询库管盲盒系列")
    public ResponseEntity<MarketApi.PageResult<BlindBoxCatalogApi.WarehouseSeries>> list(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @RequestParam(value = "status", required = false) String status,
            @RequestParam(value = "page", defaultValue = "1") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return privateResponse(HttpStatus.OK, catalog.listWarehouse(actor, status, page, size));
    }

    /**
     * 「盲盒奖池管理」打开系列详情时，读取基础资料和当前发售状态。
     * Loads series terms and the current sale state when opening a batch in Blind Box Pool Management.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 当前网络的系列批次 UUID / series batch UUID on the current network
     * @return 草稿编辑或发售详情需要的资料和库存数量 / data and stock totals for editing or reviewing the release
     */
    @GetMapping("/{seriesId}")
    @Operation(summary = "查询库管盲盒系列详情")
    public ResponseEntity<BlindBoxCatalogApi.WarehouseSeries> detail(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId) {
        return privateResponse(HttpStatus.OK, catalog.getWarehouse(actor, seriesId));
    }

    /**
     * 「填写系列信息」点保存草稿时，创建当前网络的系列。
     * Creates a series on the current network when the operator saves the draft in Series Information.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param request 系列名称、单盒售价及可选展示资料 / series name, price per box and optional display details
     * @return 新草稿和继续登记款式所需的系列编号 / new draft and series ID needed to register variants
     */
    @PostMapping
    @Operation(summary = "创建盲盒系列草稿")
    public ResponseEntity<BlindBoxCatalogApi.WarehouseSeries> createSeries(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @RequestBody BlindBoxCatalogApi.SeriesRequest request) {
        return privateResponse(HttpStatus.CREATED, catalog.createSeries(actor, request));
    }

    /**
     * 「填写系列信息」重新保存草稿时，更新已提交的展示资料和售价。
     * Updates the supplied display details and price when the operator saves edits to a draft in Series Information.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 要更正的草稿 UUID / draft UUID to correct
     * @param request 变更字段，空值仅清除可选资料 / changed fields, with explicit null clearing optional details only
     * @return 草稿当前的名称、售价及展示资料 / current name, price and display details of the draft
     */
    @PatchMapping("/{seriesId}")
    @Operation(summary = "修改盲盒系列草稿")
    public ResponseEntity<BlindBoxCatalogApi.WarehouseSeries> updateSeries(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId, @RequestBody JsonNode request) {
        return privateResponse(HttpStatus.OK, catalog.updateSeries(actor, seriesId, request));
    }

    /**
     * 「登记实物」加载款式选项及各款库存，在已发布详情中展示冻结数量。
     * Loads variant choices and stock totals for Register Items and shows fixed counts after publication.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 所属系列批次 UUID / parent series batch UUID
     * @return 按展示顺序排列的款式、稀有度和数量 / display-ordered variants, rarities and counts
     */
    @GetMapping("/{seriesId}/variants")
    @Operation(summary = "查询奖池款式")
    public ResponseEntity<List<BlindBoxCatalogApi.WarehouseVariant>> listVariants(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId) {
        return privateResponse(HttpStatus.OK, catalog.listVariants(actor, seriesId));
    }

    /**
     * 「登记实物」新增款式时，保存草稿批次中的款式资料。
     * Saves the variant details for a draft batch when a warehouse operator adds a variant in Register Items.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 所属草稿 UUID / parent draft UUID
     * @param request 款式名称、稀有度和可选展示信息 / variant name, rarity and optional display data
     * @return 可供登记奖品时选择的新款式 / newly selectable prize variant
     */
    @PostMapping("/{seriesId}/variants")
    @Operation(summary = "新增盲盒奖池款式")
    public ResponseEntity<BlindBoxCatalogApi.WarehouseVariant> createVariant(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId, @RequestBody BlindBoxCatalogApi.VariantRequest request) {
        return privateResponse(HttpStatus.CREATED, catalog.createVariant(actor, seriesId, request));
    }

    /**
     * 「登记实物」更正款式时，更新草稿中的指定款式。
     * Updates the selected draft variant when its details are corrected in Register Items.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 所属草稿 UUID / parent draft UUID
     * @param variantId 要更正的款式 UUID / variant UUID to correct
     * @param request 要修改的款式字段 / variant fields to change
     * @return 最新款式资料和数量 / updated variant details and stock counts
     */
    @PatchMapping("/{seriesId}/variants/{variantId}")
    @Operation(summary = "修改盲盒奖池款式")
    public ResponseEntity<BlindBoxCatalogApi.WarehouseVariant> updateVariant(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId, @PathVariable("variantId") UUID variantId,
            @RequestBody JsonNode request) {
        return privateResponse(HttpStatus.OK, catalog.updateVariant(actor, seriesId, variantId, request));
    }

    /**
     * 「盲盒奖池管理 › 款式」上传或替换照片时调用，以原始 WebP 正文保存到当前网络的款式。
     * Uploads or replaces a variant photo from Blind Box Pool Management using raw WebP bytes on the session network.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 款式所属系列 / owning release ID
     * @param variantId 需要上传照片的款式 / variant receiving the photo
     * @param request 提供媒体类型和受限的上传流 / request carrying the media type and bounded upload stream
     * @return 已更新图片后返回 204，前端刷新款式资料以获取新地址 / 204 after saving, then reload variant metadata for the new URL
     * @throws BlindBoxException 媒体类型、大小、内容或仓库权限校验失败 / media type, size, content, or operator check failed
     */
    @PostMapping("/{seriesId}/variants/{variantId}/image")
    @Operation(summary = "上传或替换盲盒款式图片",
            requestBody = @io.swagger.v3.oas.annotations.parameters.RequestBody(required = true,
                    content = @Content(mediaType = "image/webp", schema = @Schema(type = "string", format = "binary"))),
            responses = @ApiResponse(responseCode = "204", description = "已保存图片"))
    public ResponseEntity<Void> uploadVariantImage(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId, @PathVariable("variantId") UUID variantId,
            HttpServletRequest request) {
        requireWebpContentType(request.getContentType());
        // 读取经过大小限制的原始正文，避免 MVC 提前缓冲上传。
        // Read the raw body with a size bound before MVC can buffer the upload.
        byte[] imageBytes;
        try {
            imageBytes = BlindBoxVariantImageUtil.readUpload(request.getInputStream(), request.getContentLengthLong());
        } catch (IOException exception) {
            throw new BlindBoxException(HttpStatus.BAD_REQUEST, "BLIND_BOX_INVALID_IMAGE", "无法读取上传的图片。");
        }
        catalog.uploadVariantImage(actor, seriesId, variantId, imageBytes);
        return privateResponse(HttpStatus.NO_CONTENT, null);
    }

    /**
     * 要求请求正文具备 WebP 媒体类型。 / Require the WebP request media type.
     * @param contentType 请求的 Content-Type 头 / declared Content-Type header
     * @throws BlindBoxException 缺少、无效或不支持的媒体类型 / missing, invalid, or unsupported media type
     */
    private static void requireWebpContentType(String contentType) {
        try {
            if (contentType != null && WEBP.equalsTypeAndSubtype(MediaType.parseMediaType(contentType))) {
                return;
            }
        } catch (InvalidMediaTypeException exception) {
            // 格式错误的类型与缺失类型使用同一公开错误。 / Use the same public error for malformed and missing types.
        }
        throw new BlindBoxException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "BLIND_BOX_UNSUPPORTED_IMAGE_TYPE",
                "请使用 image/webp 上传图片。");
    }

    /**
     * 「登记实物」确认移除草稿中尚未使用的款式，成功后刷新款式选项。
     * Removes an unused draft variant from Register Items and lets the client refresh the list on success.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 所属草稿 UUID / parent draft UUID
     * @param variantId 尚未关联库存的款式 UUID / UUID of the variant with no stock assigned
     * @return 成功时返回空响应 / empty response on success
     */
    @DeleteMapping("/{seriesId}/variants/{variantId}")
    @Operation(summary = "删除未使用的盲盒款式")
    public ResponseEntity<Void> deleteVariant(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId, @PathVariable("variantId") UUID variantId) {
        catalog.deleteVariant(actor, seriesId, variantId);
        return privateResponse(HttpStatus.NO_CONTENT, null);
    }

    /**
     * 「登记实物」打开库存、筛选款式或状态以及翻页时，读取实物记录。
     * Loads physical stock when opening Inventory, filtering by variant or status, or paging.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 所属系列批次 UUID / parent series batch UUID
     * @param variantId 可选的款式过滤项 / optional variant filter
     * @param status 可选的库存状态过滤项 / optional inventory status filter
     * @param page 从 1 开始的页码 / one-based page number
     * @param size 每页条数，最多 100 / page size, up to 100
     * @return 带内部实物编号、仓位、状态及总数的库存页 / stock page with private item identity, location, status and total
     */
    @GetMapping("/{seriesId}/inventory")
    @Operation(summary = "分页查询盲盒奖池库存")
    public ResponseEntity<MarketApi.PageResult<BlindBoxCatalogApi.WarehouseInventory>> listInventory(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId,
            @RequestParam(value = "variantId", required = false) UUID variantId,
            @RequestParam(value = "status", required = false) String status,
            @RequestParam(value = "page", defaultValue = "1") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return privateResponse(HttpStatus.OK, catalog.listInventory(actor, seriesId, variantId, status, page, size));
    }

    /**
     * 「登记实物」打开一条库存时，显示库管验收核对用的实物详情。
     * Shows physical item details for staff verification when a stock row is opened in Register Items.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 所属系列批次 UUID / parent series batch UUID
     * @param inventoryId 所选库存 UUID / selected inventory UUID
     * @return 当前库存的实物标识、品相和状态 / physical identifier, condition and state for the selected stock
     */
    @GetMapping("/{seriesId}/inventory/{inventoryId}")
    @Operation(summary = "查询盲盒奖池实物详情")
    public ResponseEntity<BlindBoxCatalogApi.WarehouseInventory> getInventory(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId, @PathVariable("inventoryId") UUID inventoryId) {
        return privateResponse(HttpStatus.OK, catalog.getInventory(actor, seriesId, inventoryId));
    }

    /**
     * 「登记实物」确认验收入池时，将仓库自有实物登记到指定款式。
     * Registers a warehouse-owned physical item for the chosen variant when staff confirm intake in Register Items.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 所属草稿 UUID / parent draft UUID
     * @param request 款式和现有实物编号，或新编号和验收资料 / variant and an existing item ID, or a new identifier and inspection details
     * @return 新库存记录和稳定实物编号 / added inventory record and stable physical item ID
     */
    @PostMapping("/{seriesId}/inventory")
    @Operation(summary = "验收实物并登记入池")
    public ResponseEntity<BlindBoxCatalogApi.WarehouseInventory> addInventory(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId, @RequestBody BlindBoxCatalogApi.InventoryRequest request) {
        return privateResponse(HttpStatus.CREATED, catalog.addInventory(actor, seriesId, request));
    }

    /**
     * 「登记实物」修改草稿实物或调整所属款式时保存变更。
     * Saves corrections to a draft stock record or changes its variant in Register Items.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 所属草稿 UUID / parent draft UUID
     * @param inventoryId 要更正的库存 UUID / stock UUID to correct
     * @param request 变更的款式或已核验实物资料 / changed variant or verified physical details
     * @return 更正后的库存和实物详情 / updated inventory and physical item details
     */
    @PatchMapping("/{seriesId}/inventory/{inventoryId}")
    @Operation(summary = "修改草稿奖池实物")
    public ResponseEntity<BlindBoxCatalogApi.WarehouseInventory> updateInventory(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId, @PathVariable("inventoryId") UUID inventoryId,
            @RequestBody JsonNode request) {
        return privateResponse(HttpStatus.OK, catalog.updateInventory(actor, seriesId, inventoryId, request));
    }

    /**
     * 「登记实物」确认移出草稿库存时解除奖池关联，页面随后刷新库存。
     * Detaches a draft stock record from its pool when removal is confirmed and lets the page refresh.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 所属草稿 UUID / parent draft UUID
     * @param inventoryId 要移出的库存 UUID / stock UUID to detach
     * @return 成功时返回空响应 / empty response on success
     */
    @DeleteMapping("/{seriesId}/inventory/{inventoryId}")
    @Operation(summary = "移出草稿奖池实物")
    public ResponseEntity<Void> deleteInventory(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId, @PathVariable("inventoryId") UUID inventoryId) {
        catalog.deleteInventory(actor, seriesId, inventoryId);
        return privateResponse(HttpStatus.NO_CONTENT, null);
    }

    /**
     * 「复核发布」打开时读取买家可见的系列预览，并显示当前发布条件。
     * Loads the buyer-facing preview and publication checks when Review Publication is opened.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 待复核的系列 UUID / series UUID to review
     * @return 预览初始数量、发布可行性及阻塞原因 / preview counts, publication eligibility and blockers
     */
    @GetMapping("/{seriesId}/preview")
    @Operation(summary = "预览盲盒系列发布内容")
    public ResponseEntity<BlindBoxCatalogApi.PublishPreview> preview(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId) {
        return privateResponse(HttpStatus.OK, catalog.preview(actor, seriesId));
    }

    /**
     * 「复核发布」确认后发布系列，并将已核对的售价和各款初始件数固定。
     * Publishes the series after confirmation in Review Publication and fixes the reviewed price and initial counts.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 待发布的系列 UUID / draft series UUID to publish
     * @return 已发布的系列和发售快照 / published series with its sale snapshot
     */
    @PostMapping("/{seriesId}/publish")
    @Operation(summary = "确认发布盲盒系列")
    public ResponseEntity<BlindBoxCatalogApi.WarehouseSeries> publish(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId) {
        return privateResponse(HttpStatus.OK, catalog.publish(actor, seriesId));
    }

    /**
     * 「系列详情」暂停正在发售的批次时，停止接受新订单。
     * Stops accepting new orders when an operator pauses an active batch in Series Details.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 当前发售的系列 UUID / currently released series UUID
     * @return 暂停后的系列状态和更新时间 / paused series state and update time
     */
    @PostMapping("/{seriesId}/pause")
    @Operation(summary = "暂停盲盒系列发售")
    public ResponseEntity<BlindBoxCatalogApi.WarehouseSeries> pause(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId) {
        return privateResponse(HttpStatus.OK, catalog.pause(actor, seriesId));
    }

    /**
     * 「系列详情」恢复已暂停批次的发售时，启用原批次及发布条款。
     * Reopens the original batch with its published terms when the operator resumes sales in Series Details.
     *
     * @param actor 已授权库管员的会话 / authorized operator session
     * @param seriesId 暂停的系列 UUID / paused series UUID
     * @return 恢复发售后的系列状态和库存 / resumed series state and stock
     */
    @PostMapping("/{seriesId}/resume")
    @Operation(summary = "恢复盲盒系列发售")
    public ResponseEntity<BlindBoxCatalogApi.WarehouseSeries> resume(
            @Parameter(hidden = true) @AuthenticationPrincipal Identity actor,
            @PathVariable("seriesId") UUID seriesId) {
        return privateResponse(HttpStatus.OK, catalog.resume(actor, seriesId));
    }

    /**
     * 禁止缓存带内部库存数据的库管响应。 / Prevent caching of warehouse responses with internal stock data.
     *
     * @param <T> 端点响应类型 / endpoint response type
     * @param status 操作完成状态 / operation response status
     * @param body 业务数据，删除成功时为空 / business payload, null on successful deletion
     * @return 标注不缓存的 HTTP 响应 / HTTP response carrying no-store
     */
    private static <T> ResponseEntity<T> privateResponse(HttpStatus status, T body) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(body);
    }
}
