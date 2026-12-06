# Trove 链上程序

`programs/trove/src/lib.rs` 是 Anchor 程序入口。`instructions/` 存放指令和账户约束，`state/` 存放持久化账户与事件，`errors.rs` 定义业务校验错误。项目概况见 [Trove](../README.md)。

## 实体藏品铸造

| 指令 | 权限和结果 |
| --- | --- |
| `ping` | 任意签名钱包可调用，用于确认程序连通。 |
| `initialize_market` | 当前程序升级权限钱包签名，创建唯一市场配置，记录仓管钱包和独立的后端铸造授权公钥。 |
| `initialize_collection` | 市场管理员签名，创建由市场配置 PDA 持有的 Trove 集合 NFT。 |
| `register_and_mint` | 仓管钱包与后端铸造授权方共同签署同一笔交易，为已验收 UUID 铸造一枚 NFT 到寄存人钱包并验证集合归属。 |

后端在已验收且仍待铸造时授权，签名绑定 UUID、接收人、名称和元数据。仓管钱包支付元数据与 Token 账户的租金。寄存人通过自己的 SPL 关联账户接收 NFT。每枚 NFT 的小数位为 0，供给为 1，Metaplex 主版禁止增印。铸造和集合验证都成功后，程序保存不可重复初始化的 `ItemRecord` 并发出 `ItemMinted`。失败时相关账户和 NFT 一并回滚。

| 账户 | PDA 种子 |
| --- | --- |
| 市场配置 | `["market"]` |
| 集合 Mint | `["collection"]` |
| 藏品登记 | `["item", UUID 原始 16 字节]` |
| 藏品 Mint | `["mint", UUID 原始 16 字节]` |

名称最多 32 个 UTF-8 字节，元数据 URI 最多 200 个 UTF-8 字节，支持 HTTPS、IPFS 或内联 JSON 数据引用。只提供公开资料。后端用最终确认的交易及 `ItemRecord` 对账后更新「我的收藏」。

## 固定价挂售、撤单与成交

持有人用自己的钱包签名调用 `list_item(item_id, price_lamports)`。指令从已登记的 `ItemRecord` 取唯一 NFT Mint，检查卖家的来源 Token 账户持有一枚该 NFT，再原子创建挂单并把 NFT 转入托管账户。挂售钱包支付网络费及本次新账户的租金。报价保存在链上，单位为 lamports。

| 账户 | PDA 或归属 |
| --- | --- |
| 首次挂单 | `["listing", UUID 原始 16 字节, 1u64 小端字节]`。挂单编号从 1 开始，初始版本为 0。 |
| NFT 托管 | 挂单 PDA、传统 SPL Token 程序和 NFT Mint 对应的规范关联账户。挂单 PDA 是 Token 权限方。 |

如规范托管账户已预建且为空，指令复用该账户。首次挂单 PDA 只能初始化一次。NFT 转入后，程序保存报价并发出 `ListingOpened`，由后端在最终确认后更新市场与收藏。固定价挂单创建后，支持以下操作。

| 指令 | 权限与结果 |
| --- | --- |
| `change_price(item_id, listing_no, expected_revision, new_price_lamports)` | 挂单卖家签名，原子更新正整数报价并递增报价版本。 |
| `cancel_listing(item_id, listing_no, expected_revision)` | 挂单卖家签名，将 NFT 退至卖家的规范 ATA，标记挂单已结束。 |
| `buy(item_id, listing_no, expected_revision, expected_price_lamports)` | 买家签名，且与卖家不同。按审核版本和价格，将全部成交款支付给卖家，同时把托管 NFT 转给买家并结束挂单。 |
| `relist_item(item_id, listing_no, price_lamports)` | 当前持有人签名，上一笔挂单已结束时从下一个编号重新挂售。新的报价版本从 0 开始。 |

成交次数保存在 `["trade", UUID 原始 16 字节]` 派生的独立 `TradeState`。首次购买创建，后续成交递增。原有 `ItemRecord` 和 `Listing` 布局沿用。终止后保留挂单和空托管 ATA，便于查证历史，原挂售账户的免租金余额保留在链上。

## 实物兑换

`redeem(item_id, draft_id)` 要求当前持有人与市场配置中的后端铸造授权人共同签名。程序核对实物登记、Mint 和持有人规范 ATA，在同一条指令销毁 1 枚经典 SPL NFT，并初始化 `["redemption", 实物 UUID 原始 16 字节]` 的永久兑换凭证。兑换后 Mint 供应量为 0，登记和 Metaplex 元数据保留用于历史查证。

成功事件 `ItemRedeemed` 只包含实物 UUID、草稿 UUID、Mint、持有人和兑换凭证 PDA。后端在交易最终确认后按事件及账户校验生成发货单，收件姓名、电话和地址仅存于加密草稿。

## 盲盒 SOL 付款

`pay_blind_box(order_id, series_id, price_lamports, expires_at_slot)` 由买家和市场配置中的后端授权方共同签名。交易固定订单和系列 UUID、正整数报价、收款钱包及最后可支付槽，系统程序按报价全额转入收款钱包。买家承担链上交易费及付款凭证的账户租金。

程序在同一笔交易创建 `["blind_box_payment", 订单 UUID 原始 16 字节]` 的永久凭证，保存订单、系列、买家、收款钱包、付款金额及授权截止槽，并发出 `BlindBoxPaid`。后端根据最终确认的事件和凭证更新订单。相同订单无法再次创建凭证，付款或交易后续指令失败时转账与凭证一并回滚。

## 盲盒奖品领取

`claim_blind_box(order_id, item_id, name, uri)` 仅接受原订单付款钱包和已配置后端共同签名。它核验按订单 UUID 派生的只读付款凭证，使用原有实物登记与 NFT Mint PDA，把一枚已验证 Trove 集合的 NFT 铸造到原买家的规范 ATA。付款截止槽只限制支付，已付款订单可以在开盒后领取。

领取在同一交易创建 `["blind_box_claim", 订单 UUID 原始 16 字节]` 的永久凭证并发出 `BlindBoxClaimed`。每笔订单只可完成一次，即使尝试改用另一实物。已领取实物沿用普通藏品的挂售和兑换指令。后续指令失败时铸造和两个登记账户一并回滚。

## 构建与 Localnet 验收

在 WSL 的 `Trove/solana` 下运行。构建使用 Anchor CLI 1.2.2 和 Agave 4.1.2。Anchor 使用 SBF 工具链编译链上 ELF，并使用宿主工具链生成 IDL。

```bash
cargo fmt --all --check
(
  umask 077
  anchor build
)
```

- `target/deploy/trove.so` 是 SBF 程序文件。
- `target/idl/trove.json` 描述指令、账户及事件。
- `target/types/trove.ts` 是生成的 TypeScript 类型。
- `target/deploy/trove-keypair.json` 是本机程序密钥对，位于忽略目录。

Localnet 测试在独立的验证器上运行，使用 Devnet 官方 Metaplex Token Metadata 程序的本地副本，覆盖铸造、首次挂售、改价、撤单、购买、二次挂售、转售、旧报价回滚及竞争成交。兑换测试使用转售后的当前持有人，验证 NFT 销毁、唯一凭证、托管期间禁止兑换和后续指令失败时的原子回滚。运行配置和测试入口见 [链上脚本](scripts/README.md)。

## 首次部署到 Devnet 时

1. 准备专用部署钱包并领取测试 SOL。核对部署钱包和市场管理员公钥。
2. 使用 `solana-keygen pubkey target/deploy/trove-keypair.json` 核对本机构建密钥对的公开地址。如果新检出目录生成了不同的程序密钥对，先用 `anchor keys sync` 更新源码和 Localnet 配置，将同一地址写入 `Anchor.toml` 的 `[programs.devnet]`，再构建并核对 IDL。
3. 部署时用 `anchor program deploy --provider.cluster devnet --provider.wallet <钱包文件路径>` 显式指定网络和钱包。以程序升级权限钱包初始化市场，指定仓管钱包和后端授权公钥，再由市场管理员初始化集合。
4. 把公开的程序地址、集合地址、网络和 RPC 同步到前后端。部署钱包与后端授权密钥保存在本机或部署环境的私有位置。