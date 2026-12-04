package io.trove.backend.service;

import io.trove.backend.api.RedemptionExecutionApi;

import java.util.UUID;

/**
 * 保存签名窗口并把最终确认的兑换连接到仓库履约。
 * Persists the signing window and connects finalized redemptions to warehouse fulfillment.
 */
public interface RedemptionExecutionService {

    /**
     * 为当前钱包准备同一草稿的部分签名交易，首次准备时冻结收件资料。
     * Prepares a partially signed transaction for the wallet's draft and freezes delivery details on first preparation.
     *
     * @param identity 已认证的持有人及网络 / authenticated holder and cluster
     * @param draftId 私有草稿引用 / private draft reference
     * @return 可由 Phantom 追加签名的交易 / transaction for Phantom to co-sign
     */
    RedemptionExecutionApi.Transaction prepare(WalletSessionService.Identity identity, UUID draftId);

    /**
     * 核验最终兑换并创建唯一发货任务，或返回可恢复的当前状态。
     * Verifies the finalized redemption and creates one shipment, or returns the current recoverable state.
     *
     * @param identity 已认证的持有人及网络 / authenticated holder and cluster
     * @param draftId 私有草稿引用 / private draft reference
     * @param signature 可选广播签名，省略时按凭证 PDA 核验 / optional broadcast signature, otherwise verify by receipt PDA
     * @return 兑换及发货任务状态 / redemption and shipment state
     */
    RedemptionExecutionApi.Confirmation confirm(WalletSessionService.Identity identity, UUID draftId, String signature);

    /**
     * 后台可信任务恢复签名中的草稿，从链上凭证独立核验最终结果。
     * Lets trusted background reconciliation independently verify the outcome of a signing draft by on-chain receipt.
     *
     * @param draftId 后台从签名队列取得的草稿引用 / draft reference obtained by the background job from the signing queue
     */
    void recoverPending(UUID draftId);
}