# Trove 链上验证脚本

`test-mint-localnet.sh` 启动独立的 Solana Localnet，加载本次构建的 Trove 及官方 Metaplex Token Metadata 程序。`test-mint-localnet.mjs` 验证寄存铸造，并调用 `test-listing-localnet.mjs` 验证同一藏品的固定价挂售。`test-trade-localnet.mjs` 继续验证卖家改价、撤单、买家购买和转售。所有交易使用本轮临时钱包。

在 WSL 中进入 `Trove/solana`，执行以下命令。

```bash
anchor build
npm ci --prefix scripts
bash scripts/test-mint-localnet.sh
```

验证器 RPC 默认为 `127.0.0.1:18899`，WebSocket 为下一端口，gossip 为 `18898`，测试水龙头为 `19900`。如需并行运行或端口冲突，可用 `TROVE_LOCALNET_RPC_PORT`、`TROVE_LOCALNET_GOSSIP_PORT`、`TROVE_LOCALNET_FAUCET_PORT` 及 `TROVE_LOCALNET_DYNAMIC_PORT_RANGE` 指定各自端口。测试前脚本从 Devnet 下载公开的 Metaplex 程序文件，已有文件时可通过 `TROVE_LOCALNET_METADATA_ELF` 提供路径。Trove 部署、初始化、铸造与挂售交易均在本次 Localnet 实例上执行。

铸造测试验证升级权限、双签名权限、关联代币账户、失败回滚、单枚 NFT、已验证集合、Master Edition 和最终确认事件。挂售测试先模拟同一指令创建挂单和托管账户，再用持有人的非 ATA 账户提交真实挂售。测试确认 NFT 转入挂单 PDA 持有的预建托管 ATA，并核对 `0.5 SOL` 报价、首个挂单编号、修订号和最终确认事件。脚本还验证错误卖家、空余额、错误 Mint、零报价回滚和重复挂售。成功后输出铸造与挂售公开回执。

市场交易测试锁定旧报价与修订号，核对拒绝无权改价、撤单、自买、错误收款账户及余额不足。撤单后 NFT 回到卖家 ATA，撤单前已签署的购买随后上链时失败，仅扣该笔网络费。重新挂售采用下一编号。每组竞争交易共用区块哈希后广播，分别让两个买家竞争，以及让撤单与购买竞争，核对只有一个操作成功、另一笔失败回滚，核对卖家全额收款、买家支出、NFT 归属及首次与转售的累计成交次数。

`test-redemption-localnet.mjs` 在市场回归后由当前持有人和本轮临时审核钱包签名，验证托管中拒绝兑换、撤单取回后销毁 NFT、错误签名或 Mint 回滚、重复兑换拒绝，并逐字节核对永久凭证和事件。后端验收钩子需要自行兑换同一实物时，设置 `TROVE_LOCALNET_REDEMPTION_TEST=0`。后端可从市场回执所在目录读取本轮临时 `mint-authorizer.json`。 / Uses the current holder and ephemeral authorizer after market regression to test escrow rejection, burning after cancellation, rollback for invalid signers or mint, replay rejection, and the exact receipt and event bytes. Set `TROVE_LOCALNET_REDEMPTION_TEST=0` if the backend hook redeems the same item. The hook finds the temporary authorizer alongside the trade receipt.

如需让后端联调复用同一验证器，设置 `TROVE_LOCALNET_POST_TEST` 为可执行脚本路径。验证完成后，指定脚本接收四个参数，依次为 Localnet RPC、Trove 程序地址、临时库管密钥路径和临时审核密钥路径。另一可选脚本 `TROVE_LOCALNET_POST_LISTING_TEST` 在挂售最终确认后接收四个参数，依次为 Localnet RPC、Trove 程序地址、临时卖家密钥路径和挂售回执 JSON 路径。回执给出实物 UUID、Mint、卖家和托管账户、报价、挂单编号、修订号、交易签名及区块槽，同时包含原铸造签名、藏品账户和集合 Mint。市场交易验证完成后，`TROVE_LOCALNET_POST_TRADE_TEST` 指定的脚本接收 RPC、程序地址、市场回执 JSON、初始卖家密钥路径及两个买家密钥路径。市场回执的 `operations` 按顺序记录 `OPEN`、`CHANGE_PRICE`、`CANCEL`、`BUY` 的成功签名、区块槽、报价和挂单版本等信息。竞争的实际获胜方可从购买回执的 `buyer` 读取，失败交易列在 `failedTransactions`。验证器等待上述脚本退出后停止，并清理本轮临时文件。

## 盲盒付款 Localnet 验收

构建后在 WSL 的 `Trove/solana` 运行 `bash scripts/test-blind-box-payment-localnet.sh`。脚本使用独立验证器和临时测试钱包，默认 RPC 为 `127.0.0.1:18989`，可沿用上述端口环境变量。测试先由后端授权钱包协签，再由买家补签，校验收款人到账 0.05 SOL、费用和租金、最终确认的事件及凭证字节，并验证错误签名、收款方替换、零金额、过期、余额不足、重复订单和后续指令失败的回滚。 / The isolated test confirms co-signing, exact settlement, receipt bytes and rollback, without external programs.

## 盲盒奖品领取 Localnet 验收

构建后在 WSL 的 `Trove/solana` 运行 `bash scripts/test-blind-box-claim-localnet.sh`。可通过 `TROVE_LOCALNET_METADATA_ELF` 传入官方 Metaplex 程序的本地文件，默认 RPC 为 `127.0.0.1:18993`。运行覆盖付款后过期仍可领取、未付款与权限拒绝、后续指令失败回滚、重复领取拒绝、唯一领取凭证、事件字节和 Trove 集合 NFT 到账。 / Verifies paid-order fulfillment after the payment window, rejection and rollback, and exact finalized receipt and verified NFT delivery.

## 初始化 Devnet 市场和集合

程序部署并达到 `finalized` 后，在 WSL 的 `Trove/solana` 目录运行以下命令。升级权限钱包支付这两笔初始化交易和账户租金，库管员与后端审核方只传公钥。

```bash
npm ci --prefix scripts
node scripts/initialize-mint-market.mjs \
  https://api.devnet.solana.com \
  <Trove程序地址> <升级权限密钥文件> <库管钱包公钥> <审核公钥> <集合元数据URI>
```

将占位值替换为实际参数，并对 URI 使用单引号。脚本校验 RPC 的 Devnet genesis hash，在链上分别初始化市场和集合。每步都会查询 `finalized` 账户，匹配时直接复用，角色公钥或集合 URI 不一致会停止。输出只包含公共地址和本次提交的交易签名。
