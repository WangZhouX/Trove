package io.trove.backend.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import io.trove.backend.api.BlindBoxCatalogApi;
import io.trove.backend.api.MarketApi;
import io.trove.backend.service.BlindBoxCatalogService;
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
}
