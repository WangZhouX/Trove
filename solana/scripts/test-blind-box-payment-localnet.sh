#!/usr/bin/env bash
# 在独立的回环验证器上运行盲盒付款测试。 / Run the blind-box payment test on an isolated loopback validator.
set -euo pipefail

# 使用当前工作区构建的 ELF 与 IDL。 / Use the ELF and IDL built in the current workspace.
scripts_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
solana_dir=$(dirname -- "$scripts_dir")
program="$solana_dir/target/deploy/trove.so"
idl="$solana_dir/target/idl/trove.json"
[[ -s "$program" && -s "$idl" ]] || { echo "Run anchor build first." >&2; exit 1; }
[[ -d "$scripts_dir/node_modules" ]] || { echo "Run npm ci --prefix scripts first." >&2; exit 1; }

# 默认端口与市场回归隔离，也可通过环境变量覆盖。 / Defaults are separate from market tests and can be overridden through environment variables.
rpc_port=${TROVE_LOCALNET_RPC_PORT:-18989}
gossip_port=${TROVE_LOCALNET_GOSSIP_PORT:-18988}
faucet_port=${TROVE_LOCALNET_FAUCET_PORT:-19989}
dynamic_ports=${TROVE_LOCALNET_DYNAMIC_PORT_RANGE:-1024-65535}
rpc="http://127.0.0.1:$rpc_port"

# 临时密钥与账本都保留在本轮独占目录。 / Store ephemeral keys and the ledger in this run's private directory.
run_dir=$(mktemp -d -t trove-localnet-payment.XXXXXXXX)
validator_pid=
cleanup() {
  # 结束本轮验证器后清理临时目录，失败时输出日志。 / Stop this validator, remove its temporary directory, and show its logs on failure.
  local result=$?
  if [[ -n "$validator_pid" ]]; then
    kill "$validator_pid" 2>/dev/null || true
    wait "$validator_pid" 2>/dev/null || true
  fi
  if [[ "$result" -ne 0 ]]; then
    [[ ! -f "$run_dir/validator.log" ]] || tail -n 30 "$run_dir/validator.log" >&2
    [[ ! -f "$run_dir/ledger/validator.log" ]] || tail -n 30 "$run_dir/ledger/validator.log" >&2
  fi
  rm -rf -- "$run_dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# 本测试只包含系统 SOL 转账，市场初始化不需要 Metaplex。 / The test only transfers native SOL, and market initialization needs no Metaplex.
program_id=$(node -p 'require(process.argv[1]).address' "$idl")
authority="$run_dir/upgrade-authority.json"
solana-keygen new --silent --no-bip39-passphrase --outfile "$authority"
authority_address=$(solana-keygen pubkey "$authority")
solana-test-validator \
  --ledger "$run_dir/ledger" --rpc-port "$rpc_port" --gossip-port "$gossip_port" \
  --faucet-port "$faucet_port" --dynamic-port-range "$dynamic_ports" --bind-address 127.0.0.1 \
  --mint "$authority_address" --upgradeable-program "$program_id" "$program" "$authority_address" \
  --quiet >"$run_dir/validator.log" 2>&1 &
validator_pid=$!

# 首个区块槽可用后，启动严格只连接回环地址的付款测试。 / Once slots are available, start the payment test that only accepts a loopback endpoint.
for attempt in $(seq 1 30); do
  kill -0 "$validator_pid" || exit 1
  if solana -u "$rpc" cluster-version >/dev/null 2>&1; then
    node "$scripts_dir/test-blind-box-payment-localnet.mjs" "$rpc" "$program_id" "$authority"
    exit
  fi
  sleep 1
done
echo "Localnet RPC did not become ready at $rpc." >&2
exit 1
