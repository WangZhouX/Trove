# 兑换 API

- [createRedemptionDraft](createRedemptionDraft.ts) 保存当前钱包持有藏品的兑换草稿，仅发送表单中的私有收件资料。
- [prepareRedemptionTransaction](prepareRedemptionTransaction.ts) 获取当前草稿绑定的部分签名交易，只在用户同意销毁后调用。
- [confirmRedemptionTransaction](confirmRedemptionTransaction.ts) 查询原交易签名的最终确认；签名丢失时用草稿关联的链上凭证恢复。
- [listMyRedemptions](listMyRedemptions.ts) 以当前会话分页读取私有兑换进度和授权物流摘要。

界面在 [兑换页面](../../../pages/redemption/README.md) 中维护。
