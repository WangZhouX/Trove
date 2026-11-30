# 服务实现层

表级 `XxxServiceImpl` 继承 MyBatis-Plus 的 `ServiceImpl<XxxMapper, XxxDO>` 并实现同名[服务接口](../README.md)。[ConsignmentServiceImpl](ConsignmentServiceImpl.java) 使用 MyBatis-Plus 分页查询，按状态推进寄存单，验收通过时在同一事务创建在库实物。

[WalletAuthServiceImpl](WalletAuthServiceImpl.java) 在同一事务中消费挑战并登记签名验证时间。[WalletSessionServiceImpl](WalletSessionServiceImpl.java) 在签名验证提交后发放进程内会话，调用注册后的 [WalletAccountRoleServiceImpl](WalletAccountRoleServiceImpl.java) 解析当前角色。后续业务按需注册相应表级服务。

[MarketplaceQueryServiceImpl](MarketplaceQueryServiceImpl.java) 关联实物、链上资产和挂单投影。 [FinalizedTokenOwnershipServiceImpl](FinalizedTokenOwnershipServiceImpl.java) 从会话网络的 Solana 节点核实直接持有状态。 [ChainEventServiceImpl](ChainEventServiceImpl.java) 返回经关联关系校验的回执摘要。

[ListingConfirmationServiceImpl](ListingConfirmationServiceImpl.java) 在同一事务投影已核验的挂售事件与有效挂单，并利用数据库唯一约束处理并发重放。
[ListingConfirmationServiceImpl](ListingConfirmationServiceImpl.java) atomically indexes the verified listing event and active listing, using database uniqueness to handle concurrent replays.

[ListingActionConfirmationServiceImpl](ListingActionConfirmationServiceImpl.java) 原子写入动作事件、挂单变更和成交。迟到的改价仅推进更早版本的有效挂单。
[ListingActionConfirmationServiceImpl](ListingActionConfirmationServiceImpl.java) atomically writes action events, listing changes and sales. Delayed reprices only advance active listings with earlier revisions.

[RedemptionDraftCreationServiceImpl](RedemptionDraftCreationServiceImpl.java) 对草稿进行资格校验、加密和事务处理。 [ShipmentServiceImpl](ShipmentServiceImpl.java) 在同一事务登记发货、更新库存与记录履约事件。

[ConsignmentMintServiceImpl](ConsignmentMintServiceImpl.java) 固定寄存单的铸造网络，核验最终确认后在同一 PostgreSQL 事务登记铸造事件、NFT 绑定及寄存状态。
[ConsignmentMintServiceImpl](ConsignmentMintServiceImpl.java) reserves the mint network and atomically records the finalized mint event, creates its NFT binding and advances the consignment.

[BlindBoxCatalogServiceImpl](BlindBoxCatalogServiceImpl.java) 管理批次、款式、库存与上架状态，并提供经字段筛选的公开视图。
[BlindBoxCatalogServiceImpl](BlindBoxCatalogServiceImpl.java) manages batches, variants, inventory and release states, and exposes filtered public views.

[BlindBoxOrderServiceImpl](BlindBoxOrderServiceImpl.java) 在最终付款核验后分配实物，开盒后固定奖品并核验 NFT 领取。[BlindBoxOrderReadService](BlindBoxOrderReadService.java) 组装买家及库管订单视图。
[BlindBoxOrderServiceImpl](BlindBoxOrderServiceImpl.java) allocates a prize after finalized payment, preserves the reveal and verifies NFT claims. [BlindBoxOrderReadService](BlindBoxOrderReadService.java) builds buyer and warehouse views.
