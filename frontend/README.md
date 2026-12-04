# Trove 前端

React、TypeScript 和 Vite 应用，使用 TanStack Query 接入 Trove API，支持 Phantom 钱包登录、市场与收藏、寄存验真和仓库履约。仓库铸造使用后端授权的 Solana 交易、Phantom 签名与 Web3.js v1 广播。

## 本地运行

在本目录使用 WSL Linux Node.js 运行。当前 WSL 的 Node.js 已安装在 `~/.local/bin`。若终端找不到 `node` 或 `npm`，先执行 `export PATH="$HOME/.local/bin:$PATH"`。

```bash
npm ci
npm run dev
```

Vite 默认访问地址为 `http://localhost:5173`。执行 `npm run build` 会先检查 TypeScript 类型，再输出 `dist/`。

默认后端地址为 `http://127.0.0.1:8080`，`VITE_SOLANA_NETWORK` 默认使用 `devnet`。若切换到 `localnet`，同时设置 `VITE_SOLANA_RPC_URL=http://127.0.0.1:8899` 并使用 Localnet 后端配置。`VITE_TROVE_PROGRAM_ID` 应与所用网络的链上程序匹配。将 `.env.example` 复制为 `.env.local` 后修改。`VITE_` 开头的值会进入浏览器构建产物。

## 钱包登录和仓库权限

1. 用安装了 Phantom 的 Chrome 打开 `http://localhost:5173`。在顶栏点击「连接 Phantom」并批准连接后，查看并签署后端发出的一次性登录消息。
2. 若后端为当前公钥授予 `WAREHOUSE_OPERATOR`，顶栏会显示同级的「仓库工作台」和「盲盒奖池管理」。进入任一工作台时，页面向后端重新验证权限。普通账户可直接打开 `/warehouse` 查看权限不足说明。
3. 在 Phantom 中切换账户、主动断开或点击「退出登录」会清理会话和账号查询缓存。切换后按顶栏提示用当前账户重新签名。刷新页面后，用户重新发起登录。

会话令牌保存在页面内存，随后以 Bearer 令牌发送给 Trove 后端。Phantom 签名用于证明公钥所有权。角色由后端判断。Vite 页面地址变化时，需要同步后端的前端来源白名单。

## 寄存与仓库验收

1. 普通钱包登录后进入「寄存」，填写卡牌或潮玩信息、证书或实物序列号及可选运单。在「我的寄存」按状态查询并查看单据详情。
2. 库管员登录后进入「仓库工作台」，从「入库与验真」队列打开单据，登记收货。之后可填写核验信息和仓位验收通过，或登记驳回原因并处理退回。
3. 验收通过后，库管员在同一份单据点击「准备铸造」，核对网络、付款钱包、原寄存钱包及 Mint，再用 Phantom 签名。
4. 后端验证交易最终确认后，单据显示「已铸造」。切回寄存账户并重新签名登录，在「我的收藏」查看到账 NFT。交易尚待确认时，库管员可查询同一笔交易或按实物登记补查。

联调用的虚构藏品、运单和仓位示例参见 [演示数据](../demo-data/README.md)。接口路径与字段参见 [后端说明](../backend/README.md#寄存与仓库验收)。

## 页面与联调范围

| 页面 | 使用方式 |
| --- | --- |
| 市场与藏品详情 | `/market` 支持分类、价格排序和分页。打开在售藏品可查看当前报价、核对购买并查看已索引成交。 |
| 我的收藏 | `/collection` 使用当前钱包会话查看持有或托管藏品，发起挂售、改价和撤单。 |
| 寄存和仓库工作台 | `/consign` 支持申请、查单和待寄入照片上传。`/warehouse` 包含入库验真与出库履约，库管员可按权限查看照片和单笔收件资料并登记物流事件。 |
| 兑换 | `/redemption/new/:itemId` 保存私有收件资料并由当前持有人签名销毁 NFT，`/redemption` 补查确认、查询本人进度和运单。 |
| 交易回执 | `/transactions/:signature` 查询当前签名钱包有权限查看的已索引交易。 |
| 盲盒市场 | `/blind-box` 展示当前网络的公开系列，`/blind-box/series/:seriesId` 查询售价、库存和公开款式。 |
| 我的盲盒订单 | `/blind-box/orders` 和订单详情使用当前钱包会话查询订单、开盒和领取状态。 |
| 盲盒奖池管理 | `/warehouse/blind-box` 仅对库管员开放，支持草稿、款式和 WebP 图片、逐件实物、发布复核、暂停与恢复以及订单查询。 |

「我的收藏」中的已持有卡片可挂售。卖家在「核对挂售」检查报价、付款钱包和链上托管地址，再用 Phantom 签名。后端完成最终确认和同步后，市场展示报价，收藏状态变为「出售中」。出售中的藏品可改价或撤单。买家可在详情页核对实际报价，使用 Phantom 签名购买。成交或撤单确认后，页面刷新收藏和市场。已经签署的市场交易可用原签名重查。持有人在兑换页核对收件资料和销毁后果，再用 Phantom 签署后端协签的交易。广播后等待最终确认与发货单创建，离开页面后可从「兑换进度」补查。

市场和收藏以真实后端结果为准，空列表表示当前没有对应的已索引业务数据。照片上传与读取依赖后端的 `TROVE_PRIVATE_PHOTO_DIR`，收件资料草稿依赖 `TROVE_REDEMPTION_RECIPIENT_KEY_BASE64`。

## 盲盒奖池联调

库管员在「盲盒奖池管理」创建草稿，维护款式并逐件登记已验收实物。通过「发布复核」查看后端校验结果和公开奖池，再发布系列。Devnet 新建系列需要后端设置 `TROVE_BLIND_BOX_DEVNET_TREASURY_WALLET`，Localnet 使用 `TROVE_BLIND_BOX_LOCALNET_TREASURY_WALLET`。

在「款式」中可上传或更换单张静态 WebP 图片，最大 512 KiB，宽和高各最多 2048 像素。款式图片写入 PostgreSQL，公开系列详情通过后端地址加载。

普通买家在「市场」点击「逛盲盒系列」，可以查看已发布系列的价格、可售数量和款式。连接钱包后，「我的盲盒订单」仅展示当前账户和网络的订单。付款与 NFT 领取仍待 Anchor 指令和 RPC 网关联调。

## 目录

- `src/app/` 管理应用入口、路由、全局布局和样式。
- `src/pages/` 按市场、收藏、寄存、兑换和仓库分目录存放页面。
- `src/features/wallet-auth/` 管理登录与会话。仓库权限 API 位于 `src/features/warehouse/api/`。
- `src/features/` 按寄存、仓库、市场、收藏、兑换、盲盒和交易回执组织 API。接口的请求、响应和请求方法放在对应功能文件。
- `src/solana/` 封装 Phantom provider 的连接、消息与交易签名、账户事件及铸造和市场交易的核查与广播。
- `src/shared/config/` 保存后端地址和 Solana RPC 等公开环境配置。

部署静态产物时，站点需要对应用路由回退到 `index.html`，以支持直接打开或刷新页面路径。

项目概况见 [Trove](../README.md)。
