# API 类型 / API Types

HTTP 请求、响应和业务错误类型放在此处。持久化实体由 `entity/` 管理。
This package holds HTTP requests, responses and business errors. Persistence records live in `entity/`.

`WalletAuthApi` 对应连接 Phantom、查询当前登录状态与进入仓库工作台的调用。
`WalletAuthApi` covers Phantom sign-in, the current session, and Warehouse Workbench access.

`ConsignmentApi` 对应寄存申请、本人进度查询和库管员处理。`ConsignmentException` 定义可供页面区分的错误码。
`ConsignmentApi` covers applications, depositor progress, and warehouse operations. `ConsignmentException` defines error codes the UI can distinguish.

`MarketApi` 定义市场、藏品、成交和收藏的公开字段。 `MarketApi` defines the fields for listings, items, sales, and collections.

`ListingApi` 定义挂售、改价、撤单和购买的确认、同步状态及回执。`ListingException` 定义对应错误码。
`ListingApi` defines confirmation, synchronization states and receipts for openings, reprices, cancellations and purchases. `ListingException` defines the corresponding error codes.

`ChainTransactionApi` 只返回当前钱包可见的已索引事件摘要。 `ChainTransactionApi` returns indexed event summaries visible to the current wallet. `ChainTransactionException` 定义交易回执的查询错误。 `ChainTransactionException` defines receipt lookup errors.

`RedemptionDraftCreationApi` 定义私有兑换草稿请求与安全响应，`FulfillmentApi` 定义兑换进度、仓库发货队列和事件登记。 `RedemptionDraftCreationApi` defines private draft submissions and safe responses. `FulfillmentApi` defines redemption progress, the shipment queue, and event registration.

`ConsignmentMintApi` 定义仓管铸造签名和最终确认同步模型，`ConsignmentMintException` 定义错误码。
`ConsignmentMintApi` defines warehouse mint signing and finality synchronization models. `ConsignmentMintException` defines the error codes.

## 盲盒

`BlindBoxCatalogApi` 和 `BlindBoxOrderApi` 定义公开、库管和买家 DTO。`BlindBoxException` 提供对应状态与稳定业务码。
