package io.trove.backend.indexer;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import io.trove.backend.api.RedemptionExecutionException;
import io.trove.backend.entity.RedemptionDraftDO;
import io.trove.backend.mapper.RedemptionDraftMapper;
import io.trove.backend.service.RedemptionExecutionService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.UUID;

/**
 * 从已发出双签交易的兑换草稿恢复最终确认并触发发货单创建。
 * Recovers finality for issued redemption transactions and triggers shipment creation.
 */
@Component
public class RedemptionRecoveryJob {

    /** 对账日志和每次扫描的最大草稿数。 / Recovery log and maximum drafts per pass. */
    private static final Logger LOGGER = LoggerFactory.getLogger(RedemptionRecoveryJob.class);
    private static final int BATCH_SIZE = 8;

    /** 草稿查询和共用的链上确认服务。 / Draft query and the shared chain-confirmation service. */
    private final RedemptionDraftMapper drafts;
    private final RedemptionExecutionService execution;

    /** 单实例轮询游标，重启后从头扫描。 / Per-instance scan cursor, reset on restart. */
    private UUID lastDraftId;

    /**
     * 接入可签名草稿查询和链上凭证的幂等确认入口。
     * Wires the signing-draft query and idempotent on-chain proof confirmation.
     *
     * @param drafts 兑换草稿查询 / redemption draft query
     * @param execution 复用页面确认逻辑的业务服务 / business service shared by page confirmation
     */
    public RedemptionRecoveryJob(RedemptionDraftMapper drafts, RedemptionExecutionService execution) {
        this.drafts = drafts;
        this.execution = execution;
    }

    /**
     * 轮询已进入签名阶段的草稿，钱包关闭页面或丢失签名也能凭 PDA 恢复发货任务。
     * Polls signing drafts so the receipt PDA can recover fulfillment after a page closes or loses its signature.
     */
    @Scheduled(fixedDelayString = "${trove.redemption.reconcile-delay-ms:20000}",
            initialDelayString = "${trove.redemption.reconcile-delay-ms:20000}")
    public void recover() {
        // 按 UUID 延续游标，避免尚未完成的前几笔占满后续扫描。
        // Advance by UUID so a few unresolved drafts cannot starve later drafts.
        var pending = drafts.selectPage(new Page<RedemptionDraftDO>(1, BATCH_SIZE, false),
                Wrappers.<RedemptionDraftDO>lambdaQuery()
                        .eq(RedemptionDraftDO::getStatus, "SIGNING")
                        .gt(lastDraftId != null, RedemptionDraftDO::getDraftId, lastDraftId)
                        .orderByAsc(RedemptionDraftDO::getDraftId)).getRecords();
        lastDraftId = pending.size() == BATCH_SIZE ? pending.getLast().getDraftId() : null;
        for (var draft : pending) {
            try {
                execution.recoverPending(draft.getDraftId());
            } catch (RedemptionExecutionException unresolved) {
                // RPC 暂时不可用或草稿状态已变化时继续核对其它草稿。
                // Continue with other drafts when RPC is unavailable or a draft has already changed.
                LOGGER.debug("Redemption reconciliation pending for draft {}", draft.getDraftId());
            }
        }
    }
}
