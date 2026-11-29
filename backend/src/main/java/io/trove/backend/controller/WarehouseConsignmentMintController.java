package io.trove.backend.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import io.trove.backend.api.ConsignmentMintApi;
import io.trove.backend.service.ConsignmentMintService;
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

/** 提供「入库与验真」中仓管铸造 NFT 的准备及确认入口。 / Prepares and confirms warehouse NFT mints from Intake and Inspection. */
@RestController
@RequestMapping("/api/v1/warehouse/consignments/{id}")
@Tag(name = "仓库管理")
public class WarehouseConsignmentMintController {

    /** 负责铸造交易授权和最终确认结果同步的业务服务。 / Service for mint transaction authorization and finalized projection. */
    private final ConsignmentMintService mints;

    /**
     * 创建仓库铸造控制器。 / Creates the warehouse mint controller.
     *
     * @param mints 寄存 NFT 铸造服务 / consignment NFT mint service
     */
    public WarehouseConsignmentMintController(ConsignmentMintService mints) {
        this.mints = mints;
    }

    /**
     * 库管员对已验收实物点击「铸造 NFT」后调用，交给 Phantom 确认前显示预期接收钱包。
     * Called after the operator clicks Mint NFT on an inspected item. Shows the expected recipient before Phantom confirmation.
     *
     * @param identity 已通过仓库权限检查的登录身份和链上网络 / warehouse-authorized wallet identity and network
     * @param id 已验收待铸造的寄存单 UUID / inspected consignment UUID pending mint
     * @return 供钱包签名的部分签名交易 / partially signed transaction for wallet signing
     */
    @PostMapping("/mint-transaction")
    @Operation(summary = "准备寄存 NFT 铸造交易", security = @SecurityRequirement(name = "walletBearer"))
    public ResponseEntity<ConsignmentMintApi.Transaction> prepare(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("id") UUID id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(mints.prepare(identity, id));
    }

    /**
     * Phantom 广播后用签名查询确认结果。中断后点击「同步铸造结果」可省略签名，直接按实物账户恢复。
     * Checks finality after Phantom broadcasts a signature. Sync Mint Result can recover by on-chain item after interruption.
     *
     * @param identity 已通过仓库权限检查的登录身份和链上网络 / warehouse-authorized wallet identity and network
     * @param id 要同步结果的寄存单 UUID / consignment UUID whose result is being synchronized
     * @param request 可选的交易签名请求 / request with an optional transaction signature
     * @return 对最终确认且已索引的结果返回 200，等待最终确认时返回 202 / 200 when finalized and indexed, 202 while pending
     */
    @PostMapping("/mint-confirmation")
    @Operation(summary = "确认并同步寄存 NFT 铸造结果", security = @SecurityRequirement(name = "walletBearer"))
    @ApiResponse(responseCode = "200", description = "已核验最终确认的铸造交易并完成索引")
    @ApiResponse(responseCode = "202", description = "铸造交易仍在等待最终确认或恢复")
    public ResponseEntity<ConsignmentMintApi.Confirmation> confirm(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("id") UUID id,
            @RequestBody(required = false) ConsignmentMintApi.ConfirmRequest request) {
        String signature = request == null ? null : request.signature();
        var result = mints.confirm(identity, id, signature);
        var response = result.status() == ConsignmentMintApi.Status.MINTED
                ? ResponseEntity.ok() : ResponseEntity.accepted();
        return response.cacheControl(CacheControl.noStore()).body(result);
    }
}
