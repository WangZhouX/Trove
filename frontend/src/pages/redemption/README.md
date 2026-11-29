# 兑换进度

`/redemption` 展示当前登录钱包的兑换草稿、已确认凭证和物流进度。未登录时页面提示使用 Phantom 签名登录。查看未签名草稿时可以返回该藏品的兑换表单更新资料。

页面使用 [兑换接口](../../features/redemption/README.md)，切换钱包会清除上一身份的记录和分页状态。草稿保存、兑换确认和仓库配送分别显示对应状态。[前端运行与构建](../../../README.md)

## 兑换草稿

`/redemption/new/:itemId` 从「我的收藏」进入，显示当前藏品的收件资料表单。 [createRedemptionDraft](../../features/redemption/api/createRedemptionDraft.ts) 保存草稿后返回编号和有效期。草稿页从 [RedemptionDraftPage.tsx](RedemptionDraftPage.tsx) 进入。
