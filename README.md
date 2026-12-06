# Trove

Trove 是一个基于 Solana 的实体收藏品市场演示项目。卡牌和潮玩从仓库验收入库后对应一枚 NFT。用户可以用钱包购买、转售或兑换实物，仓库根据已确认的兑换凭证处理寄回。

当前提供三个可独立构建的模块。前端已接入 Phantom 登录、寄存页面与仓库工作台。后端提供市场与收藏查询、交易回执、兑换协签、链上确认与仓库履约。演示以 Solana Devnet、Phantom 和测试 SOL 为目标环境。盲盒支持核对报价、Phantom 付款、稍后开盒和签名领取 NFT。奖品到账后可在「我的收藏」挂售，当前持有人也可以兑换实物。

| 模块 | 技术栈 | 构建命令 |
| --- | --- | --- |
| [前端](frontend/README.md) | React、TypeScript、Vite、React Router、TanStack Query | `npm ci` 后执行 `npm run build` |
| [后端](backend/README.md) | Spring Boot、OpenJDK 25、PostgreSQL、MyBatis-Plus、Flyway | `./mvnw clean package` |
| [链上程序](solana/README.md) | Rust、Anchor、Solana | `anchor build` |

在 WSL 中进入对应模块目录运行构建命令。各模块的 README 说明环境变量、运行方式和构建产物。

[演示数据](demo-data/README.md) 提供卡牌、潮玩、盲盒奖池和模拟物流样例，用于手动演示和联调。

## 盲盒演示

1. 使用 Devnet 买家钱包签名登录，在「盲盒」打开已发布的「云野邮差」。核对单价和收款钱包，然后在 Phantom 签署付款。
2. 订单变为「可开盒」后，可以从「我的盲盒订单」随时返回。点击「开盒」揭晓实物，再用同一个钱包签署领取交易。领取时支付链上费用及账户租金。
3. 领取最终确认后，从订单打开「我的收藏」或查看奖品详情。用买家钱包挂售，换另一个钱包购买。新持有人可以退回市场转售，或发起实物兑换。
4. 在仓库工作台核对兑换生成的待发货任务，登记模拟运单后签收。买家可从「兑换进度」查看。

项目采用 [MIT 协议](LICENSE)。
