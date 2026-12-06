# Solana 客户端

`phantom.ts` 定义浏览器注入的 Solana 钱包连接、签名和事件接口。认证流程由 `src/features/wallet-auth/` 管理。钱包签署后端挑战的 UTF-8 字节，签名按标准 Base64 发回服务端。

`mintTransaction.ts` 校验 Trove 铸造指令和预期账户，保留后台授权签名加上 Phantom 付款签名，再向配置的 RPC 广播。仅签名和区块有效期可保留用于后续确认。这个模块由仓库工作台在铸造时按需加载。

`listingTransaction.ts` 读取当前钱包直接持有的经典 SPL NFT，构造 `list_item` 或 `relist_item`，并提供市场交易共用的 Phantom 签名与广播。`listingActionTransaction.ts` 校验卖家、买家、链上报价版本和托管余额，构造 `change_price`、`cancel_listing` 或 `buy`，同时估算收件账户的免租金余额。`listingWire.ts` 负责地址派生、指令编码、挂单账户解析和网络校验。审核前固定计算预算和优先费，Phantom 签名后校验审核原文，再向配置的同一网络广播。

[redemptionTransaction.ts](redemptionTransaction.ts) 核对当前草稿对应的唯一兑换指令、NFT、链上授权方和 RPC 网络。Phantom 补签后核验原消息与后台签名，才将已签名的字节提交到配置的 RPC。

[blindBoxPaymentTransaction.ts](blindBoxPaymentTransaction.ts) 校验单盒订单、金额、截止槽、收款方、付款凭证和链上协签授权。Phantom 完成同一条消息的补签后，浏览器保存公开的恢复签名，并向当前网络 RPC 提交签名交易。

[blindBoxClaimTransaction.ts](blindBoxClaimTransaction.ts) 校验已确认付款、奖品地址、接收钱包、铸造账户及后台授权。Phantom 保留同一交易与协签，签名后提交到当前 Solana 网络。

[Phantom 连接文档](https://docs.phantom.com/solana/establishing-a-connection) · [Phantom 消息签名](https://docs.phantom.com/solana/signing-a-message) · [Phantom 交易签名](https://docs.phantom.com/solana/sending-a-transaction#sign-a-transaction-without-sending)
