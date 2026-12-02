# 买家盲盒查询接口

公开浏览通过网络参数读取已发布批次。订单使用现有钱包 Bearer 会话。接口接收页面提供的取消信号，钱包或页面变化时可停止等待旧请求。

Public browsing reads published releases by network. Order endpoints use the current wallet Bearer session. Callers may abort stale requests on wallet or page changes.

| 文件 | 页面使用 |
| --- | --- |
| [listBlindBoxSeries.ts](listBlindBoxSeries.ts) | 盲盒市场分页 / Paged blind-box market |
| [getBlindBoxSeries.ts](getBlindBoxSeries.ts) | 系列详情、发售状态与公开奖池 / Release detail, sale state, and public prize pool |
| [listBlindBoxOrders.ts](listBlindBoxOrders.ts) | 我的盲盒订单分页与筛选 / Wallet order paging and filters |
| [getBlindBoxOrder.ts](getBlindBoxOrder.ts) | 钱包订单详情、付款回执及开盒和领取状态 / Wallet order detail, payment receipt, and reveal or claim state |
