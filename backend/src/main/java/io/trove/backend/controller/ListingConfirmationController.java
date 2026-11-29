package io.trove.backend.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import io.trove.backend.api.ListingApi;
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
@RequestMapping("/api/v1/items/{itemId}/listing-confirmation")
@Tag(name = "藏品市场")
public class ListingConfirmationController {

    /** 校验链上托管并更新市场投影的业务服务。 / Service for verifying on-chain escrow and applying market projections. */
    private final ListingConfirmationService listings;

    /**
     * 装配挂售确认接口。 / Creates the listing confirmation endpoint.
     *
     * @param listings 挂售核验与投影服务 / listing verification and projection service
     */
    public ListingConfirmationController(ListingConfirmationService listings) {
        this.listings = listings;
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
    @PostMapping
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
        var result = listings.confirm(identity, itemId, signature);
        var response = result.status() == ListingApi.Status.LISTED
                ? ResponseEntity.ok() : ResponseEntity.accepted();
        return response.cacheControl(CacheControl.noStore()).body(result);
    }
}
