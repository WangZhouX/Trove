package io.trove.backend.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import io.trove.backend.api.BlindBoxCatalogApi;
import io.trove.backend.api.MarketApi;
import io.trove.backend.service.BlindBoxCatalogService;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * 「盲盒市场」的公开浏览入口。 / Public browsing endpoints for the Blind Box Market.
 */
@RestController
@RequestMapping("/api/v1/blind-box-series")
@Tag(name = "盲盒市场")
public class BlindBoxSeriesController {

    /** 公开奖品图片的响应类型。 / Response type for public prize images. */
    private static final MediaType WEBP = MediaType.valueOf("image/webp");

    /** 发售系列和公开奖池视图。 / Series releases and public prize pool views. */
    private final BlindBoxCatalogService catalog;

    /**
     * 注入盲盒目录查询服务。 / Inject the blind box catalog service.
     *
     * @param catalog 盲盒系列与款式服务 / blind box series and variants service
     */
    public BlindBoxSeriesController(BlindBoxCatalogService catalog) {
        this.catalog = catalog;
    }

    /**
     * 「盲盒市场」首次打开、切换网络和翻页时加载已发布批次，允许匿名访问。
     * Loads released batches when opening the Blind Box Market, changing network, or paging. Authentication is optional.
     *
     * @param network 页面选中的 localnet 或 devnet / localnet or devnet selected on the page
     * @param page 从 1 开始的页码 / one-based page number
     * @param size 每页条数，最多 100 / page size, up to 100
     * @return 批次售价、可售数量、发售状态和分页总数 / prices, purchasable quantities, sale states and total
     */
    @GetMapping
    @Operation(summary = "分页查询公开盲盒系列")
    public MarketApi.PageResult<BlindBoxCatalogApi.PublicSeries> list(
            @Parameter(description = "localnet 或 devnet") @RequestParam("network") String network,
            @RequestParam(value = "page", defaultValue = "1") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return catalog.listPublic(network, page, size);
    }

    /**
     * 「盲盒市场 › 系列详情」打开或刷新库存时查询发售条款和概率，允许匿名访问。
     * Loads terms and odds when opening Series Details in the Blind Box Market or refreshing stock. Authentication is optional.
     *
     * @param network 页面选中的 localnet 或 devnet / localnet or devnet selected on the page
     * @param seriesId 已发布的系列批次 UUID / released series batch UUID
     * @return 公开发售信息及脱敏的款式和初始数量 / public sale details and sanitized variants with initial counts
     */
    @GetMapping("/{seriesId}")
    @Operation(summary = "查询公开盲盒系列详情")
    public BlindBoxCatalogApi.PublicSeries detail(
            @Parameter(description = "localnet 或 devnet") @RequestParam("network") String network,
            @PathVariable("seriesId") UUID seriesId) {
        return catalog.getPublic(network, seriesId);
    }

    /**
     * 「盲盒市场 › 系列详情」渲染款式卡片时用公开地址加载图片，仅已发布或暂停的非隐藏款可读。
     * Loads prize cards in Blind Box Market series details. Only non-secret variants of published or paused series are public.
     *
     * @param network 图片所属的链网络 / image network
     * @param seriesId 款式所属的系列 / owning release ID
     * @param variantId 款式编号 / variant ID
     * @return WebP 图片正文 / WebP image bytes
     * @throws io.trove.backend.api.BlindBoxException 系列、款式或图片不可见 / series, variant, or image is unavailable
     */
    @GetMapping("/{seriesId}/variants/{variantId}/image")
    @Operation(summary = "读取公开盲盒款式图片", responses = @ApiResponse(responseCode = "200", description = "WebP 图片",
            content = @Content(mediaType = "image/webp", schema = @Schema(type = "string", format = "binary"))))
    public ResponseEntity<byte[]> variantImage(
            @Parameter(description = "localnet 或 devnet") @RequestParam("network") String network,
            @PathVariable("seriesId") UUID seriesId, @PathVariable("variantId") UUID variantId) {
        var image = catalog.readPublicVariantImage(network, seriesId, variantId);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(WEBP)
                .contentLength(image.length).header("X-Content-Type-Options", "nosniff").body(image);
    }
}
