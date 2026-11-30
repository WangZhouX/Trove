package io.trove.backend.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import io.trove.backend.api.BlindBoxOrderApi;
import io.trove.backend.service.BlindBoxOrderService;
import io.trove.backend.service.WalletSessionService;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * 「仓库工作台 › 盲盒奖池管理」的当前网络批次订单查询。
 * Queries release orders in the current network for the Warehouse Workbench blind-box pool.
 */
@RestController
@RequestMapping("/api/v1/warehouse/blind-box-series/{seriesId}/orders")
@Tag(name = "库管盲盒订单")
@SecurityRequirement(name = "walletBearer")
public class WarehouseBlindBoxOrdersController {

    /** 核验仓库范围后读取订单及已索引进度。 / Reads orders and indexed progress under warehouse scope. */
    private final BlindBoxOrderService orders;

    /**
     * 注入盲盒订单业务服务。 / Injects the blind-box order service.
     *
     * @param orders 盲盒订单及进度服务 / blind-box order and progress service
     */
    public WarehouseBlindBoxOrdersController(BlindBoxOrderService orders) {
        this.orders = orders;
    }

    /**
     * 库管员打开批次「订单管理」、切换状态或买家筛选、翻页时调用。
     * Operators call when opening release Order Management, filtering by state or buyer, or paging.
     *
     * @param identity 含仓库角色的会话，网络限定可见批次 / operator session whose network scopes the release
     * @param seriesId 正在管理的盲盒批次 UUID / blind-box release UUID under management
     * @param status 可选付款状态筛选 / optional payment-state filter
     * @param openingStatus 可选开盒与领取状态筛选 / optional reveal and claim-state filter
     * @param buyerWallet 可选买家钱包 Base58 公钥 / optional buyer wallet Base58 public key
     * @param page 从 1 开始的页码 / one-based page number
     * @param size 当前页大小，最大 100 / page size up to 100
     * @return 批次的订单分页及其付款、开盒和铸造信息 / page of release orders with payment, reveal and mint details
     */
    @GetMapping
    @Operation(summary = "分页查询盲盒批次订单")
    public ResponseEntity<BlindBoxOrderApi.PageResult<BlindBoxOrderApi.BuyerOrder>> list(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("seriesId") UUID seriesId,
            @RequestParam(value = "status", required = false) BlindBoxOrderApi.OrderStatus status,
            @RequestParam(value = "openingStatus", required = false) BlindBoxOrderApi.OpeningStatus openingStatus,
            @RequestParam(value = "buyerWallet", required = false) String buyerWallet,
            @RequestParam(value = "page", defaultValue = "1") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(orders.listWarehouse(identity, seriesId, status, openingStatus, buyerWallet, page, size));
    }

    /**
     * 库管员打开「订单详情」核对该批次订单的付款凭证和领取进度时调用。
     * Operators call when viewing Order Details to review payment proof and claim progress in the release.
     *
     * @param identity 含仓库角色的会话，网络限定可见批次 / operator session whose network scopes the release
     * @param seriesId 正在管理的盲盒批次 UUID / blind-box release UUID under management
     * @param orderId 要核对的订单 UUID / order UUID to review
     * @return 当前网络与该批次内可见的订单 / visible order in the current network and specified release
     */
    @GetMapping("/{orderId}")
    @Operation(summary = "查看盲盒批次订单详情")
    public ResponseEntity<BlindBoxOrderApi.BuyerOrder> get(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("seriesId") UUID seriesId, @PathVariable("orderId") UUID orderId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(orders.getWarehouse(identity, seriesId, orderId));
    }
}
