# 链上对账

`RedemptionRecoveryJob` 默认每 20 秒分页查询处于签名中的兑换草稿。它和页面确认端点共用兑换业务层，按链上凭证 PDA 补查已最终确认的交易，并通过同一事务写入兑换凭证和发货单。可通过 `trove.redemption.reconcile-delay-ms` 设置两次扫描之间的等待时间。RPC 不可用时保留草稿，后续继续扫描。
