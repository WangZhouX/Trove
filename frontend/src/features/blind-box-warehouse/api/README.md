# 库管盲盒接口

每个请求文件声明对应的请求类型、响应类型和调用方法。私有请求要求当前网络下的库管钱包会话，使用通用 HTTP 客户端传递令牌。信号可在切换系列、账户或离开页面时取消查询。

Each request file declares its own request type, response type, and caller. Private requests use the shared HTTP client and the current operator wallet session. An abort signal lets callers cancel reads when the selected series, account, or page changes.

| 页面操作 | 接口文件 |
| --- | --- |
| 管理系列列表与草稿 | [列表](listWarehouseBlindBoxSeries.ts)、[详情](getWarehouseBlindBoxSeries.ts)、[新建](createWarehouseBlindBoxSeries.ts)、[修改](updateWarehouseBlindBoxSeries.ts) |
| 管理款式 | [列表](listWarehouseBlindBoxVariants.ts)、[新增](createWarehouseBlindBoxVariant.ts)、[修改](updateWarehouseBlindBoxVariant.ts)、[删除](deleteWarehouseBlindBoxVariant.ts)、[上传图片](uploadWarehouseBlindBoxVariantImage.ts) |
| 逐件登记实物 | [列表](listWarehouseBlindBoxInventory.ts)、[详情](getWarehouseBlindBoxInventory.ts)、[登记](addWarehouseBlindBoxInventory.ts)、[更正](updateWarehouseBlindBoxInventory.ts)、[移出](deleteWarehouseBlindBoxInventory.ts) |
| 核对与控制发售 | [复核](previewWarehouseBlindBoxSeries.ts)、[发布](publishWarehouseBlindBoxSeries.ts)、[暂停](pauseWarehouseBlindBoxSeries.ts)、[恢复](resumeWarehouseBlindBoxSeries.ts) |
| 核对订单进度 | [列表](listWarehouseBlindBoxOrders.ts)、[详情](getWarehouseBlindBoxOrder.ts) |
