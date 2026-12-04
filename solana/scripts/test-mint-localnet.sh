#!/usr/bin/env bash
# 在独占的 Localnet 上启动 Trove 和 Metaplex，验证单件 NFT 铸造、托管、交易和兑换。
# Start Trove and Metaplex on an isolated Localnet to verify single-item NFT minting, escrow, trading, and redemption.
set -euo pipefail

# 从当前脚本位置定位构建产物。 / Locate the build outputs relative to this script.
scripts_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
solana_dir=$(dirname -- "$scripts_dir")
program="$solana_dir/target/deploy/trove.so"
idl="$solana_dir/target/idl/trove.json"
metadata_program="metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"

# 可选指定本地 RPC 端口和官方 Metaplex ELF 路径。 / Optionally override the local RPC port and official Metaplex ELF path.
rpc_port=${TROVE_LOCALNET_RPC_PORT:-18899}
faucet_port=${TROVE_LOCALNET_FAUCET_PORT:-19900}
gossip_port=${TROVE_LOCALNET_GOSSIP_PORT:-18898}
dynamic_ports=${TROVE_LOCALNET_DYNAMIC_PORT_RANGE:-1024-65535}
rpc="http://127.0.0.1:$rpc_port"
metadata_elf=${TROVE_LOCALNET_METADATA_ELF:-}
# 默认在市场回归之后验证兑换。 / Verify redemption after the marketplace regression by default.
export TROVE_LOCALNET_REDEMPTION_TEST=${TROVE_LOCALNET_REDEMPTION_TEST:-1}
[[ -s "$program" && -s "$idl" ]] || {
  echo "Run anchor build in $solana_dir first." >&2
  exit 1
}
[[ -d "$scripts_dir/node_modules" ]] || {
  echo "Run npm ci --prefix $scripts_dir first." >&2
  exit 1
}

# 只在当前运行生成的目录存储账本和临时升级密钥。
# Store the ledger and temporary upgrade authority only in the directory created for this run.
run_dir=$(mktemp -d -t trove-localnet-mint.XXXXXXXX)
validator_pid=
cleanup() {
  # 无参数。退出时关闭本次验证器，失败时输出它的日志。
  # No arguments. Stop this run's validator on exit and print its log on failure.
  local result=$?
  if [[ -n "$validator_pid" ]]; then
    kill "$validator_pid" 2>/dev/null || true
    wait "$validator_pid" 2>/dev/null || true
  fi
  if [[ "$result" -ne 0 ]]; then
    [[ ! -f "$run_dir/validator.log" ]] || tail -n 50 "$run_dir/validator.log" >&2
    if [[ -f "$run_dir/ledger/validator.log" ]]; then
      tail -n 50 "$run_dir/ledger/validator.log" >&2
    fi
  fi
  rm -rf -- "$run_dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# 只从 Devnet 下载已部署的依赖程序。所有测试交易仍发到回环地址。
# Download only the deployed dependency program from Devnet. All test transactions use the loopback address.
if [[ -z "$metadata_elf" ]]; then
  metadata_elf="$run_dir/metaplex.so"
  solana -u devnet program dump "$metadata_program" "$metadata_elf"
fi
[[ -s "$metadata_elf" ]] || {
  echo "Metaplex ELF missing at $metadata_elf." >&2
  exit 1
}

# 使用构建版本的 IDL 地址和临时权限，不读取真实钱包。
# Use the build's IDL address and temporary authority without reading any real wallet.
program_id=$(node -p 'require(process.argv[1]).address' "$idl")
authority="$run_dir/upgrade-authority.json"
solana-keygen new --silent --no-bip39-passphrase --outfile "$authority"
authority_address=$(solana-keygen pubkey "$authority")
solana-test-validator \
  --ledger "$run_dir/ledger" \
  --rpc-port "$rpc_port" \
  --faucet-port "$faucet_port" \
  --gossip-port "$gossip_port" \
  --dynamic-port-range "$dynamic_ports" \
  --bind-address 127.0.0.1 \
  --mint "$authority_address" \
  --upgradeable-program "$program_id" "$program" "$authority_address" \
  --bpf-program "$metadata_program" "$metadata_elf" \
  --quiet >"$run_dir/validator.log" 2>&1 &
validator_pid=$!

# 等待当前验证器就绪，程序退出时立刻报错。
# Wait for this validator to become ready and report an early exit immediately.
for attempt in $(seq 1 30); do
  kill -0 "$validator_pid" || exit 1
  if solana -u "$rpc" cluster-version >/dev/null 2>&1; then
    TROVE_LOCALNET_TRADE_TEST=1 node "$scripts_dir/test-mint-localnet.mjs" "$rpc" "$program_id" "$authority"
    # 可选进行后端联调，脚本运行完才停止验证器并清理临时密钥。
    # Optionally verify the backend before stopping the validator and removing temporary keys.
    if [[ -n "${TROVE_LOCALNET_POST_TEST:-}" ]]; then
      "$TROVE_LOCALNET_POST_TEST" "$rpc" "$program_id" "$run_dir/operator.json" "$run_dir/mint-authorizer.json"
    fi
    # 挂售集成钩子可使用同一验证器、卖家临时密钥和已确认回执。
    # The listing integration hook uses the same validator, ephemeral seller key, and finalized receipt.
    if [[ -n "${TROVE_LOCALNET_POST_LISTING_TEST:-}" ]]; then
      "$TROVE_LOCALNET_POST_LISTING_TEST" "$rpc" "$program_id" "$run_dir/seller.json" "$run_dir/listing-receipt.json"
    fi
    # 先保留首次挂牌联调的初始状态，再在同一隔离链重放完整的卖家与买家流程。
    # Preserve the first-listing state for its integration hook, then replay seller and buyer flows on the same isolated chain.
    node "$scripts_dir/test-trade-localnet.mjs" "$rpc" "$program_id" "$authority" \
      "$run_dir/seller.json" "$run_dir/listing-receipt.json"
    # 可选联调读取已最终确认的交易序列，并可用本轮三个测试钱包登录。
    # Optionally integrate finalized market receipts and sign in using this run's three test wallets.
    if [[ -n "${TROVE_LOCALNET_POST_TRADE_TEST:-}" ]]; then
      "$TROVE_LOCALNET_POST_TRADE_TEST" "$rpc" "$program_id" "$run_dir/trade-proof.json" \
        "$run_dir/seller.json" "$run_dir/buyer-1.json" "$run_dir/buyer-2.json"
    fi
    # 联调钩子可先验证未兑换的藏品。随后只销毁本轮账本上的临时 NFT。
    # Let integration hooks exercise the unredeemed collectible first. Then burn only this run's temporary NFT.
    if [[ "$TROVE_LOCALNET_REDEMPTION_TEST" == 1 ]]; then
      node "$scripts_dir/test-redemption-localnet.mjs" "$rpc" "$program_id" \
        "$run_dir/trade-proof.json" "$run_dir/mint-authorizer.json"
    fi
    exit
  fi
  sleep 1
done
echo "Localnet RPC did not become ready at $rpc." >&2
exit 1
