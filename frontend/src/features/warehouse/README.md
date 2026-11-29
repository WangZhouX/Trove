# 仓库权限

`api/checkWarehouseAccess.ts` 请求后端验证仓库工作台权限。工作台页面和加载、错误状态放在 `src/pages/warehouse/`。

「出库与履约」沿用当前仓库权限和会话网络，使用 [履约接口](api/README.md)。[fulfillmentTypes.ts](fulfillmentTypes.ts) 为仓库工作台与兑换进度提供共同的发货状态和任务摘要。
