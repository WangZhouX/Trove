package io.trove.backend.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import io.trove.backend.api.ListingApi;
import io.trove.backend.service.ListingActionConfirmationService;
import io.trove.backend.service.ListingConfirmationService;
import io.trove.backend.service.WalletSessionService;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * 接收「我的收藏」中的挂售确认并同步市场。 / Confirms listing transactions from My Collection and synchronizes the marketplace.
 */
@RestController
@RequestMapping("/api/v1/items/{itemId}")
@Tag(name = "藏品市场")
public class ListingConfirmationController {

    /** 校验链上托管并更新市场投影的业务服务。 / Service for verifying on-chain escrow and applying market projections. */
    private final ListingConfirmationService listings;
    /** 核验已确认的改价、撤单和购买。 / Verifies finalized price changes, cancellations and purchases. */
    private final ListingActionConfirmationService actions;

    /**
     * 装配市场写操作的确认入口。 / Creates the endpoints that confirm marketplace writes.
     *
     * @param listings 挂售核验与投影服务 / listing verification and projection service
     * @param actions 挂单动作核验与投影服务 / listing-action verification and projection service
     */
    public ListingConfirmationController(ListingConfirmationService listings, ListingActionConfirmationService actions) {
        this.listings = listings;
        this.actions = actions;
    }

    /**
     * 「我的收藏」广播挂售交易后提交签名，或丢失签名时按实物补查。成功后刷新收藏和市场。
     * My Collection sends the signature after broadcasting a listing or recovers it by item if lost. Successful confirmation refreshes collection and market.
     *
     * @param identity 登录会话绑定的钱包与网络 / wallet and cluster bound to the session
     * @param itemId 卖家挂售的实物 UUID / physical item UUID listed by the seller
     * @param request 可省略交易签名的确认正文 / confirmation request with optional transaction signature
     * @return 已同步时为 200，待最终确认时为 202 / 200 when indexed, 202 while awaiting finality
     */
    @PostMapping("/listing-confirmation")
    @Operation(summary = "确认 NFT 托管并同步挂售报价", security = @SecurityRequirement(name = "walletBearer"))
    @ApiResponse(responseCode = "200", description = "链上托管已最终确认，挂单已同步到市场")
    @ApiResponse(responseCode = "202", description = "暂时没有可核验的最终确认挂单")
    public ResponseEntity<ListingApi.Confirmation> confirm(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("itemId") UUID itemId,
            @RequestBody(required = false) ListingApi.ConfirmRequest request
    ) {
        // 签名是查单线索，钱包和网络由服务端会话确定。 / The signature locates the transaction; the session determines its wallet and cluster.
        String signature = request == null ? null : request.signature();
        String listingNo = request == null ? null : request.listingNo();
        var result = listings.confirm(identity, itemId, signature, listingNo);
        var response = result.status() == ListingApi.Status.LISTED
                ? ResponseEntity.ok() : ResponseEntity.accepted();
        return response.cacheControl(CacheControl.noStore()).body(result);
    }

    /**
     * 「我的收藏」广播改价或撤单后，或「藏品详情」广播购买后，提交交易签名并在等待期间重试。
     * My Collection calls after submitting a price change or cancellation, and Item Details calls after submitting a purchase.
     * Both can retry the signature while waiting for finality.
     *
     * @param identity 会话绑定的签名钱包和集群 / signing wallet and cluster bound to the session
     * @param itemId 已核对的藏品 UUID / reviewed item UUID
     * @param request 已核对的网络、动作、挂单编号及交易签名 / reviewed network, action, listing number and transaction signature
     * @return 刷新页面所需的确认状态和已核验回执 / confirmation status and verified receipt for refreshing the page
     */
    @PostMapping("/listing-action-confirmation")
    @Operation(summary = "确认挂单改价、撤单或购买", security = @SecurityRequirement(name = "walletBearer"))
    @ApiResponse(responseCode = "200", description = "链上交易已最终确认，返回同步结果")
    @ApiResponse(responseCode = "202", description = "等待链上交易最终确认")
    public ResponseEntity<ListingApi.ActionConfirmation> confirmAction(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("itemId") UUID itemId,
            @RequestBody ListingApi.ActionRequest request
    ) {
        var result = actions.confirm(identity, itemId, request);
        var response = result.status() == ListingApi.ActionStatus.PENDING
                ? ResponseEntity.accepted() : ResponseEntity.ok();
        return response.cacheControl(CacheControl.noStore()).body(result);
    }
}
