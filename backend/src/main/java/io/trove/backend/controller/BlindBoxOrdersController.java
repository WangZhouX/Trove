package io.trove.backend.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import io.trove.backend.api.BlindBoxOrderApi;
import io.trove.backend.service.BlindBoxOrderService;
import io.trove.backend.service.WalletSessionService;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * 在盲盒详情及「我的收藏 › 我的盲盒」提供当前钱包的下单、同步、开盒与领取入口。
 * Handles checkout, synchronization, opening and claiming for a wallet on release details and My Blind Boxes.
 */
@RestController
@RequestMapping("/api/v1/blind-box-orders")
@Tag(name = "我的盲盒订单")
@SecurityRequirement(name = "walletBearer")
public class BlindBoxOrdersController {

    /** 按已认证钱包和网络处理订单的服务。 / Service handling orders in the authenticated wallet and network scope. */
    private final BlindBoxOrderService orders;

    /**
     * 注入盲盒订单服务。 / Injects the blind-box order service.
     *
     * @param orders 买家盲盒业务服务 / buyer blind-box service
     */
    public BlindBoxOrdersController(BlindBoxOrderService orders) {
        this.orders = orders;
    }

    /**
     * 「盲盒详情 › 确认付款」核对当前售价后调用，重复下单或恢复付款时沿用原请求号。
     * Checkout calls after reviewing the price, reusing the request key to retry or restore payment.
     *
     * @param identity 会话确定的买家钱包和 Solana 网络 / buyer wallet and Solana network from the session
     * @param request 选中的系列、请求号及预期售价 / selected release, request key and expected price
     * @return 新订单为 201，重试为 200，附当前订单及可选钱包签名交易 /
     *         201 for a new order or 200 on retry, with order details and any transaction for signing
     */
    @PostMapping
    @Operation(summary = "创建盲盒订单并准备付款")
    @ApiResponse(responseCode = "201", description = "本次下单已建立盲盒订单")
    @ApiResponse(responseCode = "200", description = "已查回相同请求建立的现有订单")
    public ResponseEntity<BlindBoxOrderApi.Checkout> create(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @RequestBody BlindBoxOrderApi.CreateRequest request) {
        // 按服务确定的首次创建结果选择 HTTP 状态。 / Use the service result to distinguish creation from a retry.
        var result = orders.create(identity, request);
        var status = result.created() ? HttpStatus.CREATED : HttpStatus.OK;
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(result);
    }

    /**
     * 「我的收藏 › 我的盲盒」打开、切换筛选或翻页时调用，只读取会话钱包及当前网络的订单。
     * My Blind Boxes calls on opening, filtering or paging and only reads orders for the current wallet and network.
     *
     * @param identity 会话确定的买家钱包和网络 / buyer wallet and network from the session
     * @param status 可选付款状态筛选 / optional payment-state filter
     * @param openingStatus 可选开盒或领取状态筛选 / optional reveal or claim-state filter
     * @param page 从 1 开始的页码 / one-based page number
     * @param size 当前页大小，最大 100 / page size up to 100
     * @return 订单分页、回执与当前开盒进度 / order page, receipts and current opening progress
     */
    @GetMapping
    @Operation(summary = "分页查询当前钱包的盲盒订单")
    public ResponseEntity<BlindBoxOrderApi.PageResult<BlindBoxOrderApi.BuyerOrder>> list(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @RequestParam(value = "status", required = false) BlindBoxOrderApi.OrderStatus status,
            @RequestParam(value = "openingStatus", required = false) BlindBoxOrderApi.OpeningStatus openingStatus,
            @RequestParam(value = "page", defaultValue = "1") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(orders.list(identity, status, openingStatus, page, size));
    }

    /**
     * 「我的盲盒 › 订单详情」展示回执、恢复付款、重新进入开盒或轮询领取进度时调用。
     * Order Details calls to show the receipt, resume checkout or opening, and poll claim progress.
     *
     * @param identity 会话确定的买家钱包和网络 / buyer wallet and network from the session
     * @param orderId 当前查看的盲盒订单 UUID / blind-box order UUID being viewed
     * @return 可见的订单详情，首次揭晓后附奖品与领取进度 / visible order details with prize and claim progress after reveal
     */
    @GetMapping("/{orderId}")
    @Operation(summary = "查询当前钱包的盲盒订单详情")
    public ResponseEntity<BlindBoxOrderApi.BuyerOrder> get(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("orderId") UUID orderId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(orders.get(identity, orderId));
    }

    /**
     * 「确认付款」钱包广播后同步，或买家重新进入订单时从付款凭证补查，等待期间可重试。
     * Checkout calls after wallet broadcast or on returning to an order to recover proof, with retries while pending.
     *
     * @param identity 会话确定的买家钱包和网络 / buyer wallet and network from the session
     * @param orderId 待核验付款的订单 UUID / order UUID whose payment is being verified
     * @param request 可省略签名的同步请求 / synchronization request with an optional signature
     * @return 待核验为 202，付款已同步或已核实过期为 200 / 202 while pending, or 200 after payment indexing or verified expiry
     */
    @PostMapping("/{orderId}/confirm-payment")
    @Operation(summary = "核验盲盒付款凭证并同步订单")
    @ApiResponse(responseCode = "202", description = "等待核对最终有效的链上付款凭证")
    @ApiResponse(responseCode = "200", description = "付款已同步或已核对订单过期")
    public ResponseEntity<BlindBoxOrderApi.BuyerOrder> confirmPayment(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("orderId") UUID orderId,
            @RequestBody(required = false) BlindBoxOrderApi.ConfirmRequest request) {
        // 交易签名是核对线索，订单的钱包和网络取自认证会话。
        // Use the signature as a lookup hint and take wallet scope and network from the authenticated session.
        var result = orders.confirmPayment(identity, orderId, request == null ? null : request.signature());
        var status = result.status() == BlindBoxOrderApi.OrderStatus.PENDING_PAYMENT
                ? HttpStatus.ACCEPTED : HttpStatus.OK;
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(result);
    }

    /**
     * 「我的盲盒 › 待开盒」点击开盒时调用，重复点击复用同一奖品和领取状态。
     * My Blind Boxes calls on opening a paid box, returning the same prize and claim state on retry.
     *
     * @param identity 会话确定的买家钱包和网络 / buyer wallet and network from the session
     * @param orderId 待揭晓的订单 UUID / order UUID to reveal
     * @return 当前订单、奖品信息与领取进度 / current order, revealed prize and claim progress
     */
    @PostMapping("/{orderId}/open")
    @Operation(summary = "开盒并揭晓已分配奖品")
    public ResponseEntity<BlindBoxOrderApi.BuyerOrder> open(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("orderId") UUID orderId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(orders.open(identity, orderId));
    }

    /**
     * 「开盒结果 › 领取 NFT」开始签名或上次交易失败后重试时调用。
     * Results calls before the wallet signs a new claim or retries after a failed transaction.
     *
     * @param identity 会话确定的买家钱包和网络 / buyer wallet and network from the session
     * @param orderId 对应已开盒订单 UUID / UUID of the revealed order
     * @return 开盒状态及可选协签交易，已同步的铸造返回空交易 /
     *         reveal status and optional co-signed transaction, absent when the mint is already indexed
     */
    @PostMapping("/{orderId}/claim-transaction")
    @Operation(summary = "准备盲盒奖品的 NFT 领取交易")
    public ResponseEntity<BlindBoxOrderApi.Claim> claimTransaction(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("orderId") UUID orderId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(orders.claimTransaction(identity, orderId));
    }

    /**
     * 「领取 NFT」广播后或买家重新进入订单详情时调用，按签名或订单领取凭证补查。
     * Claim NFT calls after wallet broadcast or on returning to details to recover by signature or the order claim receipt.
     *
     * @param identity 会话确定的买家钱包和网络 / buyer wallet and network from the session
     * @param orderId 待核验铸造的订单 UUID / order UUID whose mint is being verified
     * @param request 可省略签名的确认请求 / confirmation request with an optional signature
     * @return 铸造已最终确认并索引为 200，待核对为 202 / 200 once finalized and indexed, or 202 while pending
     */
    @PostMapping("/{orderId}/confirm-claim")
    @Operation(summary = "核验领取交易并同步奖品 NFT")
    @ApiResponse(responseCode = "202", description = "等待核对最终确认的铸造交易")
    @ApiResponse(responseCode = "200", description = "NFT 铸造和订单领取状态已同步")
    public ResponseEntity<BlindBoxOrderApi.BuyerOrder> confirmClaim(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("orderId") UUID orderId,
            @RequestBody(required = false) BlindBoxOrderApi.ConfirmRequest request) {
        var result = orders.confirmClaim(identity, orderId, request == null ? null : request.signature());
        // 完成状态由已索引的开盒记录给出。 / Completion comes from the indexed opening record.
        boolean completed = result.opening() != null
                && result.opening().status() == BlindBoxOrderApi.OpeningStatus.COMPLETED;
        return ResponseEntity.status(completed ? HttpStatus.OK : HttpStatus.ACCEPTED)
                .cacheControl(CacheControl.noStore()).body(result);
    }
}
