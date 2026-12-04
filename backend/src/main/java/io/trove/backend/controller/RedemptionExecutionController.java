package io.trove.backend.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import io.trove.backend.api.RedemptionExecutionApi;
import io.trove.backend.service.RedemptionExecutionService;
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
 * 为「兑换实物」提供 Phantom 共签和最终确认。
 * Provides Phantom co-signing and finalization for Redeem Item.
 */
@RestController
@RequestMapping("/api/v1/redemption-drafts/{draftId}")
@Tag(name = "实物兑换")
public class RedemptionExecutionController {

    /** 兑换执行服务。 / Redemption execution service. */
    private final RedemptionExecutionService execution;

    /**
     * 注入链上兑换执行服务。 / Injects the on-chain redemption execution service.
     *
     * @param execution 准备和确认兑换的业务服务 / business service for preparation and confirmation
     */
    public RedemptionExecutionController(RedemptionExecutionService execution) {
        this.execution = execution;
    }

    /**
     * 「兑换实物」保存私有草稿并确认销毁提示后，向当前持有人提供部分签名交易。
     * Delivers a partially signed transaction to the holder after saving the private draft and reviewing the burn prompt.
     *
     * @param identity 会话绑定的持有人和网络 / holder and cluster bound to the session
     * @param draftId 草稿保存接口返回的引用 / reference from the draft creation API
     * @return Phantom 交易及其有效窗口 / Phantom transaction and validity window
     */
    @PostMapping("/transaction")
    @Operation(summary = "准备实物兑换销毁交易", security = @SecurityRequirement(name = "walletBearer"))
    public ResponseEntity<RedemptionExecutionApi.Transaction> transaction(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("draftId") UUID draftId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(execution.prepare(identity, draftId));
    }

    /**
     * 「兑换实物」在 Phantom 广播后查询最终状态，也可在恢复草稿时按 PDA 补查。
     * Checks finality after Phantom broadcasting on Redeem Item, or recovers by PDA when reopening a draft.
     *
     * @param identity 会话绑定的持有人和网络 / holder and cluster bound to the session
     * @param draftId 草稿引用 / draft reference
     * @param request 可选广播签名，丢失时可传空对象 / optional broadcast signature, with an empty object for recovery
     * @return 等待时返回 202，终态和恢复后的待签名草稿返回 200 /
     *         202 while waiting, or 200 for terminal states and restored editable drafts
     */
    @PostMapping("/confirmation")
    @Operation(summary = "确认销毁并生成履约任务", security = @SecurityRequirement(name = "walletBearer"),
            responses = {
                @ApiResponse(responseCode = "200", description = "已确认或草稿需要重新签名"),
                @ApiResponse(responseCode = "202", description = "等待链上最终确认")
            })
    public ResponseEntity<RedemptionExecutionApi.Confirmation> confirmation(
            @Parameter(hidden = true) @AuthenticationPrincipal WalletSessionService.Identity identity,
            @PathVariable("draftId") UUID draftId,
            @RequestBody(required = false) RedemptionExecutionApi.ConfirmationRequest request) {
        var result = execution.confirm(identity, draftId, request == null ? null : request.signature());
        var response = result.status() == RedemptionExecutionApi.Status.PENDING
                ? ResponseEntity.accepted() : ResponseEntity.ok();
        return response.cacheControl(CacheControl.noStore()).body(result);
    }
}