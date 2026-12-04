# 实物兑换

从「我的收藏」选择仍由钱包直接持有的藏品，打开 /redemption/new/:itemId。填写并保存私有收件资料后，页面显示草稿、藏品 NFT Mint、钱包和网络。持有人核对不可逆销毁提示，勾选同意并点击签名，才会打开 Phantom。

[RedemptionDraftPage.tsx](RedemptionDraftPage.tsx) 管理资料填写，[RedemptionReview.tsx](RedemptionReview.tsx) 管理签名前核对和结果展示。[useRedemptionExecution.ts](useRedemptionExecution.ts) 通过[兑换接口](../../features/redemption/README.md)提交和恢复同一草稿，将公开交易签名保存在钱包、网络、草稿限定的浏览器键下。收件资料只在填写时暂存于组件内存。

/redemption 展示当前登录钱包的草稿、最终确认凭证和物流进度。刷新或重新登录后，可从进度页选择草稿继续签署，或点击「查询链上确认」恢复原交易。后端查到最终确认后，界面提供交易回执和仓库发货状态。
