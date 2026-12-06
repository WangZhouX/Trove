# Trove 指令

- `initialize_market.rs` 校验程序升级权限并登记仓管与后端授权公钥。
- `initialize_collection.rs` 由市场管理员创建唯一集合 NFT。
- `register_and_mint.rs` 校验藏品 UUID、两份签名、寄存人及确定性 PDA，在同一交易中登记与铸造。
- `list_item.rs` 校验藏品登记、卖家签名和 NFT 余额，原子创建挂单并将 NFT 转入挂单的托管账户。
- `relist_item.rs` 要求同一实物的上一笔挂单已结束，并复用挂售转账与记录逻辑。
- `change_price.rs` 由卖家核对当前版本后修改挂单报价并推进版本。
- `cancel_listing.rs` 由卖家撤单，把 NFT 退回卖家 ATA。
- `buy.rs` 校验买家审核的报价版本及金额，原子支付 SOL、转移 NFT 并更新成交次数。
- `redeem.rs` 校验当前持有人及后端协签，销毁这件实物的 NFT，并写入永久兑换凭证。 / Checks holder and backend co-signatures, burns the item's NFT, and records the permanent redemption receipt.
- `pay_blind_box.rs` 校验盲盒订单的双签报价、收款钱包和截止槽，原子完成 SOL 付款与永久凭证。 / Validates the co-signed quote, treasury and deadline, then atomically settles SOL and records a permanent receipt.
- `claim_blind_box.rs` 验证原付款人和后端授权，铸造奖品 NFT 与集合验证，创建订单唯一领取凭证。 / Verifies the original paid wallet and backend authorization, mints and verifies the prize NFT, and records the order's one-time claim.
- `listing_escrow.rs` 为撤单和购买提供共用的挂单 PDA 托管转出签名。
- `nft_cpi.rs` 封装集合和藏品共用的 Metaplex 元数据、主版和 SPL Token 铸造操作。
- `ping.rs` 验证使用签名的钱包能调用程序。

撤单或成交后，挂单保留且标记为结束，托管 ATA 余额归零并保留。在当前版本，新挂售会为新序号单独建立挂单和托管账户，相应的账户免租金余额继续留在其链上账户中。
