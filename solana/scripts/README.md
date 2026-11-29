# Trove 链上验证脚本

`test-mint-localnet.sh` 启动独立的 Solana Localnet，加载本次构建的 Trove 及官方 Metaplex Token Metadata 程序。`test-mint-localnet.mjs` 验证寄存铸造，并调用 `test-listing-localnet.mjs` 验证同一藏品的固定价挂售。测试使用临时升级权限、库管员、审核方、寄存人和无权钱包。

在 WSL 中进入 `Trove/solana`，执行以下命令。

```bash
anchor build
npm ci --prefix scripts
bash scripts/test-mint-localnet.sh
```

验证器 RPC 默认为 `127.0.0.1:18899`，WebSocket 为下一端口，gossip 为 `18898`，测试水龙头为 `19900`。如需并行运行或端口冲突，可用 `TROVE_LOCALNET_RPC_PORT`、`TROVE_LOCALNET_GOSSIP_PORT`、`TROVE_LOCALNET_FAUCET_PORT` 及 `TROVE_LOCALNET_DYNAMIC_PORT_RANGE` 指定各自端口。测试前脚本从 Devnet 下载公开的 Metaplex 程序文件，已有文件时可通过 `TROVE_LOCALNET_METADATA_ELF` 提供路径。Trove 部署、初始化、铸造与挂售交易均在本次 Localnet 实例上执行。

铸造测试验证升级权限、双签名权限、关联代币账户、失败回滚、单枚 NFT、已验证集合、Master Edition 和最终确认事件。挂售测试先模拟同一指令创建挂单和托管账户，再用持有人的非 ATA 账户提交真实挂售。测试确认 NFT 转入挂单 PDA 持有的预建托管 ATA，并核对 `0.5 SOL` 报价、首个挂单编号、修订号和最终确认事件。脚本还验证错误卖家、空余额、错误 Mint、零报价回滚和重复挂售。成功后输出铸造与挂售公开回执。

如需让后端联调复用同一验证器，设置 `TROVE_LOCALNET_POST_TEST` 为可执行脚本路径。验证完成后，指定脚本接收四个参数，依次为 Localnet RPC、Trove 程序地址、临时库管密钥路径和临时审核密钥路径。另一可选脚本 `TROVE_LOCALNET_POST_LISTING_TEST` 在挂售最终确认后接收四个参数，依次为 Localnet RPC、Trove 程序地址、临时卖家密钥路径和挂售回执 JSON 路径。回执给出实物 UUID、Mint、卖家和托管账户、报价、挂单编号、修订号、交易签名及区块槽，同时包含原铸造签名、藏品账户和集合 Mint。验证器等待上述脚本退出后停止，并清理本轮临时文件。

## 初始化 Devnet 市场和集合

程序部署并达到 `finalized` 后，在 WSL 的 `Trove/solana` 目录运行以下命令。升级权限钱包支付这两笔初始化交易和账户租金，库管员与后端审核方只传公钥。

```bash
npm ci --prefix scripts
node scripts/initialize-mint-market.mjs \
  https://api.devnet.solana.com \
  <Trove程序地址> <升级权限密钥文件> <库管钱包公钥> <审核公钥> <集合元数据URI>
```

将占位值替换为实际参数，并对 URI 使用单引号。脚本校验 RPC 的 Devnet genesis hash，在链上分别初始化市场和集合。每步都会查询 `finalized` 账户，匹配时直接复用，角色公钥或集合 URI 不一致会停止。输出只包含公共地址和本次提交的交易签名。
