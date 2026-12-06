# Trove 后端

Spring Boot 4.2、OpenJDK 25、PostgreSQL、MyBatis-Plus、Flyway、Spring Security 和 springdoc OpenAPI。后端采用单应用 Maven 构建，默认入口为 `io.trove.backend.TroveApplication`。

## 项目结构

后端以 `src/main/java/io/trove/backend/` 为基础包，使用 `Controller → Service → Mapper → PostgreSQL` 的依赖方向。

| 包 | 内容 |
| --- | --- |
| [controller](src/main/java/io/trove/backend/controller/README.md) | 业务 HTTP 路由、入参绑定和正常响应。 |
| [advice](src/main/java/io/trove/backend/advice/README.md) | 按控制器范围把业务异常和请求绑定失败转换成 HTTP 错误响应。 |
| [service](src/main/java/io/trove/backend/service/README.md) 和 [service.impl](src/main/java/io/trove/backend/service/impl/README.md) | 钱包会话、角色查询、寄存状态流转与实物档案写入。 |
| [mapper](src/main/java/io/trove/backend/mapper/README.md) | 20 个 MyBatis-Plus Mapper 接口，含盲盒系列、款式、库存、订单与开盒。 |
| [entity](src/main/java/io/trove/backend/entity/README.md) | 20 个与 PostgreSQL 表对应的 DO，包含实物来源和品类映射。 |
| [api](src/main/java/io/trove/backend/api/README.md) | 钱包登录、仓库权限与寄存的请求、响应和错误定义。 |
| `config` | Spring Security、前端 Origin 白名单、MyBatis 类型映射和 PostgreSQL 分页。 |

当前提供 Phantom 登录、寄存验收、已验收实物 NFT 铸造、市场与收藏查询、兑换草稿、履约进度和已索引交易回执。实物验收后保留 `itemId`。铸造在链上最终确认后写入寄存状态和收藏查询投影。

## WSL 构建

在 `backend/` 目录运行，Maven Wrapper 使用 Maven 3.9.15。构建需要 OpenJDK 25，无需数据库连接。

```bash
java -version
./mvnw clean package
```

生成的可执行 JAR 位于 `target/trove-backend-0.1.0-SNAPSHOT.jar`。

## 本地启动

在 PostgreSQL 准备独立的 Trove 数据库和用户，然后在启动进程的环境中配置以下变量。WSL 的后端需要填写它可以访问的数据库地址。

| 环境变量 | 用途 |
| --- | --- |
| `TROVE_DB_URL` | PostgreSQL JDBC URL，例如 `jdbc:postgresql://localhost:5432/trove`。 |
| `TROVE_DB_USER` | 数据库用户名。 |
| `TROVE_DB_PASSWORD` | 数据库密码。 |
| `TROVE_HTTP_HOST` | HTTP 监听地址，默认为 `127.0.0.1`。 |
| `TROVE_HTTP_PORT` | HTTP 端口，默认为 `8080`。 |
| `TROVE_ALLOWED_FRONTEND_ORIGINS` | 逗号分隔的前端 `scheme://host[:port]`，默认为 `http://localhost:5173,http://127.0.0.1:5173`。以实际浏览器 Origin 为准，不带末尾斜杠。 |
| `TROVE_SOLANA_DEVNET_RPC_URL` | 服务端 Devnet RPC，默认 `https://api.devnet.solana.com`。 |
| `TROVE_SOLANA_LOCALNET_RPC_URL` | 服务端 Localnet RPC，默认 `http://127.0.0.1:8899`。 |
| `TROVE_BLIND_BOX_DEVNET_TREASURY_WALLET`、`TROVE_BLIND_BOX_LOCALNET_TREASURY_WALLET` | 对应网络的盲盒收款公钥。仓库保存新系列时从服务配置取值。 |
| `TROVE_SOLANA_DEVNET_TROVE_PROGRAM_ID`、`TROVE_SOLANA_LOCALNET_TROVE_PROGRAM_ID` | 对应网络的 Trove 程序公钥。 |
| `TROVE_SOLANA_DEVNET_MINT_AUTHORIZER_KEYPAIR`、`TROVE_SOLANA_LOCALNET_MINT_AUTHORIZER_KEYPAIR` | 与链上配置匹配的 Solana 授权签名密钥文件的绝对路径。密钥文件仅向后端运行用户开放。 |
| `TROVE_REDEMPTION_RECIPIENT_KEY_BASE64` | 首版收件资料的 Base64 编码 32 字节 AES 密钥，保存在运行环境。缺少有效密钥时兑换草稿写入和收件资料读取返回 `503`。 |
| `TROVE_PRIVATE_PHOTO_DIR` | WSL 中服务用户专用的绝对目录，权限 `0700`，位于任何静态文件服务目录之外。缺少有效目录时照片上传和文件下载返回 `503`。 |

新数据库首次启动时，Flyway 依序执行 V1 至 V4。V3 建立五张盲盒表，V4 在款式表添加库管员上传的图片字节字段。已记录 V1、V2 且手动应用过盲盒建表草案的数据库，先让 Flyway 校验并登记 V3，再继续应用 V4。

使用 `SPRING_FLYWAY_ENABLED=false` 的手工环境，按顺序确认 V2 铸造网络字段和 V3 盲盒表已就绪，再执行 V4。已经完整手工执行 V4 的数据库，可在 V3 已登记后让 Flyway 核对并登记 V4。手工库启用 Flyway 前应先核对并登记基线版本。 [盲盒增量草案](../docs/backend/blind-box-schema.sql) · [V4 图片迁移](src/main/resources/db/migration/V4__store_blind_box_variant_images.sql)

```bash
SPRING_FLYWAY_ENABLED=false ./mvnw spring-boot:run
```

如果 WSL 内能访问后端，而 Windows Chrome 访问 `127.0.0.1:8080` 失败，可以在后端启动进程中设置 `JAVA_TOOL_OPTIONS=-Djava.net.preferIPv4Stack=true`，让 WSL 的 localhost 转发识别 IPv4 监听。

Swagger UI 在 `/swagger-ui.html`，OpenAPI JSON 在 `/v3/api-docs`。钱包功能使用 `wallet_account`、`wallet_login_challenge` 和 `wallet_account_role` 三张现有表。建表设计见 [schema.sql](../docs/backend/schema.sql)。新增数据库结构采用 `src/main/resources/db/migration/` 中的后续版本。

## 钱包认证与工作台权限

1. 前端把当前钱包地址和网络发给 `POST /api/v1/auth/wallet/challenges`，后端校验浏览器 `Origin`，生成有效期 5 分钟的消息。数据库保存 nonce 摘要。
2. Phantom 签名后，前端把原挑战、地址、网络、nonce 和 Base64 签名提交到 `POST /api/v1/auth/wallet/sessions`。后端验证 Ed25519 签名并原子消费挑战，再发放 30 分钟的 Bearer 会话。
3. 客户端将 token 保存在页面内存，用 `Authorization: Bearer <token>` 查询 `GET /api/v1/auth/wallet/sessions/current`，退出时调用同一路径的 `DELETE`。后端会话存于单实例进程内，应用重启后需重新签名。
4. 访问 `GET /api/v1/warehouse/access` 时，后端查询该会话钱包在 `wallet_account_role` 的当前角色。会话缺失、失效或撤销返回 `401`，普通钱包返回 `403`，拥有 `WAREHOUSE_OPERATOR` 的钱包得到当前地址、网络和角色。后续仓库业务沿用同一角色检查。

本地仓管角色由运维在数据库预先绑定给对应的公钥。实际登录通过 Phantom 签名验证公钥归属，初始化角色记录时验证时间保持未登记。跨域联调时，挑战、签名验证和会话访问使用同一个前端 Origin。

## 寄存与仓库验收

以下路径以 `/api/v1` 为前缀，调用时发送 `Authorization: Bearer <token>`。仓库路径还要求 `WAREHOUSE_OPERATOR` 角色。

| 接口 | 用途 |
| --- | --- |
| `POST /consignments` | 提交寄存申请。新建返回 `201`，相同请求重试返回原单及 `200`。 |
| `GET /consignments/me`、`GET /consignments/{id}` | 查看本人分页列表和寄存单详情。 |
| `GET /warehouse/consignments`、`GET /warehouse/consignments/{id}` | 查看仓库分页队列和寄存单详情。 |
| `POST /warehouse/consignments/{id}/receive` | 登记收货。 |
| `POST /warehouse/consignments/{id}/approve` | 提交 `displayTitle`、`verifiedCondition` 和 `warehouseLocation`，创建在库实物并返回 `itemId`。 |
| `POST /warehouse/consignments/{id}/reject` | 提交 `rejectionReason`，登记拒收。 |
| `POST /warehouse/consignments/{id}/return` | 登记退回。可提供 JSON 请求体和 `returnTrackingNumber`。 |

提交时由客户端生成 `clientRequestId`（UUID），并提供 `category`（`CARD` 或 `TOY`）、`submittedTitle`、`submittedCondition`、`identityKind`（`GRADING_CERTIFICATE` 或 `ITEM_SERIAL`）、`identityIssuer`、`identityNumber`。`inboundCarrier` 和 `inboundTrackingNumber` 可选。会话决定寄存人。重试应沿用同一个请求 UUID 和相同资料。

列表可传 `status`、`page` 和 `size`，默认第 1 页、每页 20 条，单页上限为 100 条。详情还会返回进度时间、拒收原因、运单和已生成的 `itemId`。访问其他钱包的单据返回 `404`，重复实物、已占用请求编号或错误状态流转返回 `409`。验收通过时状态为 `APPROVED_PENDING_MINT`，返回的 `itemId` 用于后续授权铸造。

### 已验收实物铸造

| 接口 | 用途 |
| --- | --- |
| POST `/warehouse/consignments/{id}/mint-transaction` | 「入库与验真」点击「铸造 NFT」时准备交易。网络取自会话，接收钱包为原寄存人，实物 UUID 来自验收记录。返回部分签名的交易和预期地址，仓管通过 Phantom 签名并广播。 |
| POST `/warehouse/consignments/{id}/mint-confirmation` | 广播后传入 `signature` 同步。页面中断后可传 `{}` 从链上实物账户恢复。等待最终确认时返回 `202 PENDING`，投影已写入时返回 `200 MINTED`。 |

后端在首次返回授权交易之前固定此寄存单的铸造网络。使用同一网络可重试过期的交易。后端核验最终确认的成功交易、铸造事件及实物账户后，在同一事务将寄存状态推进为 `MINTED` 并登记 `chain_event`、`chain_asset`。重复同步返回已有结果。「我的收藏」从该投影匹配钱包在所属网络的最终确认持仓。

### 私有寄存照片

申请人可在「待寄入」阶段向 `POST /consignments/{id}/photos` 发送原始 JPEG 或 PNG 图片。使用对应的 `Content-Type`，每张最大 5 MiB，每单最多八张。响应提供图片 UUID、MIME、展示顺序和上传时间。列表与下载使用 `GET /consignments/{id}/photos` 和 `GET /consignments/{id}/photos/{photoId}`。仓管员可通过 `/warehouse/consignments/{id}/photos` 下的对应 GET 路径读取。前端经 Bearer 请求获取图片。

## 市场、收藏、交易回执与兑换履约

| 接口 | 用途 |
| --- | --- |
| `GET /market/listings` | 按 `network`、可选 `category`（`CARD`、`TOY`）、`sort`（`NEWEST`、`PRICE_ASC`、`PRICE_DESC`）、`page` 和 `size` 查有效挂单。 |
| `POST /items/{itemId}/listing-confirmation` | 「我的收藏」广播挂售后提交 `signature` 和十进制 `listingNo`。首次挂售可省略编号。签名丢失时按编号定位挂单 PDA 补查。待最终确认返回 `202 PENDING`，开单同步后返回 `200 LISTED`。 |
| `POST /items/{itemId}/listing-action-confirmation` | 「我的收藏」改价或撤单后，或「藏品详情」购买后，提交 `network`、`action`（`CHANGE_PRICE`、`CANCEL`、`BUY`）、`listingNo` 和 `signature`。返回 `202 PENDING`、`200 CONFIRMED` 或 `200 FAILED`。 |
| `GET /items/{itemId}`、`GET /items/{itemId}/sales` | 按 `network` 查公开藏品及已确认成交历史。金额和链上序号以十进制字符串返回。 |
| `GET /collection/me` | 钱包登录后查询。钱包直接持有取 Solana 最终确认槽，并返回建议的 `nextListingNo`。托管来自有效挂单投影。RPC 不可用时返回 `503`。 |
| `GET /chain/transactions/{signature}` | 查询当前会话网络中与钱包相关且已索引的最终确认交易事件。未索引、未知或无权访问时统一返回 `404`。 |
| `POST /items/{itemId}/redemption-drafts` | 当前持有人提交 `recipientName`、`recipientPhone` 和 `recipientAddress`，领取或更新待签名草稿。响应只包含草稿信息。 |
| `POST /redemption-drafts/{draftId}/transaction` | 持有人确认销毁后，冻结已加密的收件资料并返回经后端协签的交易、兑换凭证 PDA 和块哈希有效期。Phantom 签名钱包必须与登录钱包一致。 |
| `POST /redemption-drafts/{draftId}/confirmation` | 广播后提交 `signature`，或用空对象按 PDA 补查。最终确认前返回 `202 PENDING`，成功后返回兑换凭证和发货任务编号。 |
| `GET /redemptions/me` | 查看当前钱包在该网络的兑换草稿和履约进度。 |
| `GET /warehouse/shipments` | 库管员分页查询由已确认兑换凭证生成的发货任务，可按 `status` 筛选。 |
| `GET /warehouse/shipments/{id}/recipient` | 库管员按单查看当前网络、未签收任务的姓名、电话和地址。响应禁止缓存。 |
| `POST /warehouse/shipments/{id}/events` | 库管员登记发货、签收、异常或异常解决。重试时沿用 `eventKey`，同键不同操作返回 `409`。 |

市场同步使用会话钱包和会话网络，从已登记的实物读取 NFT Mint。后端核验最终确认的程序指令、签名人、事件和账户，在撤单或购买时核对托管及 NFT 接收余额，并在购买时核对向卖家支付的完整成交款。在同一 PostgreSQL 事务中应用事件、挂单和成交投影。改价只推进报价版本，撤单和购买将挂单标记为已结束。较早的改价可补录回执，市场仍保持当下报价和挂单状态。挂单、金额、版本和成交序号使用十进制字符串。

市场、藏品和成交列表可匿名读取。收藏、挂售确认、回执、草稿和本人进度要求钱包会话。仓库操作要求库管角色。收件资料经认证加密，收件人姓名、电话及地址仅在授权的单笔库管响应中返回。私有运单仅由对应兑换人和库管员查看。

兑换协签沿用当前网络的铸造授权密钥。交易指令只包含实物与草稿 UUID 和完成销毁的公开账户。页面确认与 [后台补查](src/main/java/io/trove/backend/indexer/README.md) 共用同一写入流程。后端核验 `finalized` 成功交易、兑换凭证、Mint 和钱包绑定后，在同一事务登记链上事件、确认草稿并生成唯一的待发货任务。以已有 V1 中的兑换及履约表存储，数据库无需执行新增迁移。确认失败或 RPC 暂不可用时不会建单。

## 盲盒市场和奖池管理

- `/api/v1/blind-box-series` 提供公开系列、初始概率所需的冻结件数和可售数量。隐藏款由服务端统一遮盖。
- `/api/v1/warehouse/blind-box-series` 提供草稿、款式、实物入池、预览、发布、暂停和恢复，以及仓库订单查询。新建系列需配置当前网络的收款公钥。
- 库管员通过 `POST /api/v1/warehouse/blind-box-series/{seriesId}/variants/{variantId}/image` 上传或更换 WebP。请求正文为原始图片字节，单张最多 512 KiB，宽和高各最多 2048 像素，仅支持静态 WebP。保存成功返回 `204`。`blind_box_variant.image_bytes` 保存图片，`public_image_uri` 保存访问路径。公开详情按网络提供已发布或暂停系列的非隐藏款图片链接，图片由独立接口下载。
- `POST /api/v1/blind-box-orders` 在报价有效及库存可用时预留一盒，返回后端协签的付款交易，由买家 Phantom 签名和广播。原请求号可恢复同一订单。
- `POST /api/v1/blind-box-orders/{orderId}/confirm-payment` 或后台补查在链上最终确认后校验付款凭证、`BlindBoxPaid` 事件及 SOL 划转。事务内登记付款并分配一件实物，「我的盲盒订单」随即显示「可开盒」。
- 买家点击「开盒」调用 `POST /api/v1/blind-box-orders/{orderId}/open`。服务揭晓付款时已分配的实物，重复点击返回同一个结果。奖品有专属封面时优先使用，否则普通款和稀有款可以复用公开款式图。
- `POST /api/v1/blind-box-orders/{orderId}/claim-transaction` 返回双签交易供买家 Phantom 签名。领取铸造映射绑定该订单的付款凭证、实物和买家；页面不再次支付售价。
- `POST /api/v1/blind-box-orders/{orderId}/confirm-claim` 和后台补查核验最终确认的 `BlindBoxClaimed` 事件、唯一领取凭证、实物登记以及本笔交易的 NFT 收益账户。投影、库存发放和订单领取状态同事务入库，收藏、市场及兑换复用该实物和 Mint。
- 付款和领取沿用当前 Trove 程序与铸造授权人公钥，并复用 V3 的数据表。最终确认槽超过截止槽且付款凭证缺失时释放占位，已付款订单一直可以开盒和领取。
- HTTP 契约和表关系见本地的 `docs/backend/blind-box-api.md` 与 `docs/backend/blind-box-data.md`。建表草案见 [盲盒增量 DDL](../docs/backend/blind-box-schema.sql)。

项目概况见 [Trove](../README.md)。
