# Solana 客户端

`phantom.ts` 定义浏览器注入的 Solana 钱包连接、签名和事件接口。认证流程由 `src/features/wallet-auth/` 管理。钱包签署后端挑战的 UTF-8 字节，签名按标准 Base64 发回服务端。

`mintTransaction.ts` 校验 Trove 铸造指令和预期账户，保留后台授权签名加上 Phantom 付款签名，再向配置的 RPC 广播。仅签名和区块有效期可保留用于后续确认。这个模块由仓库工作台在铸造时按需加载。

`listingTransaction.ts` 读取当前钱包直接持有的经典 SPL NFT，以实物 UUID 派生挂单 PDA 和托管 ATA，构造 `list_item`。挂售审核前写入固定计算预算和优先费，网络手续费估价包含该优先费。Phantom 签名后核对交易原文，并向同一网络广播。

[Phantom 连接文档](https://docs.phantom.com/solana/establishing-a-connection) · [Phantom 消息签名](https://docs.phantom.com/solana/signing-a-message) · [Phantom 交易签名](https://docs.phantom.com/solana/sending-a-transaction#sign-a-transaction-without-sending)
