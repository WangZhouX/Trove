# Trove 指令

- `initialize_market.rs` 校验程序升级权限并登记仓管与后端授权公钥。
- `initialize_collection.rs` 由市场管理员创建唯一集合 NFT。
- `register_and_mint.rs` 校验藏品 UUID、两份签名、寄存人及确定性 PDA，在同一交易中登记与铸造。
- `list_item.rs` 校验藏品登记、卖家签名和 NFT 余额，原子创建挂单并将 NFT 转入挂单的托管账户。
- `nft_cpi.rs` 封装集合和藏品共用的 Metaplex 元数据、主版和 SPL Token 铸造操作。
- `ping.rs` 验证使用签名的钱包能调用程序。