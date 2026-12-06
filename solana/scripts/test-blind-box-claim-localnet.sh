#!/usr/bin/env bash
# 在独立的回环验证器上测试已付款奖品领取。 / Verify paid prize claims on an isolated loopback validator.
set -euo pipefail

# 使用工作区刚构建的 Trove ELF 和 IDL。 / Use the current workspace's built Trove ELF and IDL.
scripts_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
solana_dir=$(dirname -- "$scripts_dir")
program="$solana_dir/target/deploy/trove.so"
idl="$solana_dir/target/idl/trove.json"
[[ -s "$program" && -s "$idl" ]] || { echo "Run anchor build first." >&2; exit 1; }
[[ -d "$scripts_dir/node_modules" ]] || { echo "Run npm ci --prefix scripts first." >&2; exit 1; }
node "$scripts_dir/test-blind-box-claim-localnet.mjs" "$idl"

# 默认端口与付款及市场回归隔离。 / Default ports are separate from payment and marketplace regression suites.
rpc_port=${TROVE_LOCALNET_RPC_PORT:-18993}
gossip_port=${TROVE_LOCALNET_GOSSIP_PORT:-18992}
faucet_port=${TROVE_LOCALNET_FAUCET_PORT:-19993}
dynamic_ports=${TROVE_LOCALNET_DYNAMIC_PORT_RANGE:-1024-65535}
rpc="http://127.0.0.1:$rpc_port"
metadata_program="metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"
metadata_elf=${TROVE_LOCALNET_METADATA_ELF:-}
run_dir=$(mktemp -d -t trove-localnet-claim.XXXXXXXX)
validator_pid=
cleanup() {
  # 仅关闭本轮验证器并清理本轮密钥，失败时输出账本日志。 / Stops only this validator and removes this run's keys, printing ledger logs on failure.
  local result=$?
  if [[ -n "$validator_pid" ]]; then
    kill "$validator_pid" 2>/dev/null || true
    wait "$validator_pid" 2>/dev/null || true
  fi
  if [[ "$result" -ne 0 ]]; then
    [[ ! -f "$run_dir/validator.log" ]] || tail -n 20 "$run_dir/validator.log" >&2
    [[ ! -f "$run_dir/ledger/validator.log" ]] || tail -n 20 "$run_dir/ledger/validator.log" >&2
  fi
  rm -rf -- "$run_dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# 只读取官方 Metaplex 程序文件，所有测试交易仍写入本次本地账本。 / Read only the official Metaplex ELF; test transactions all use the local ledger.
if [[ -z "$metadata_elf" ]]; then
  metadata_elf="$run_dir/metaplex.so"
  solana -u devnet program dump "$metadata_program" "$metadata_elf"
fi
[[ -s "$metadata_elf" ]] || { echo "Metaplex ELF not found." >&2; exit 1; }
program_id=$(node -p 'require(process.argv[1]).address' "$idl")
authority="$run_dir/upgrade-authority.json"
solana-keygen new --silent --no-bip39-passphrase --outfile "$authority"
authority_address=$(solana-keygen pubkey "$authority")
solana-test-validator \
  --ledger "$run_dir/ledger" --rpc-port "$rpc_port" --gossip-port "$gossip_port" \
  --faucet-port "$faucet_port" --dynamic-port-range "$dynamic_ports" --bind-address 127.0.0.1 \
  --mint "$authority_address" --upgradeable-program "$program_id" "$program" "$authority_address" \
  --bpf-program "$metadata_program" "$metadata_elf" --quiet >"$run_dir/validator.log" 2>&1 &
validator_pid=$!

# RPC 可读后才提交临时钱包的付款和铸造。 / Submit temporary-wallet payment and mint transactions once the RPC is available.
for attempt in $(seq 1 30); do
  kill -0 "$validator_pid" || exit 1
  if solana -u "$rpc" cluster-version >/dev/null 2>&1; then
    node "$scripts_dir/test-blind-box-claim-localnet.mjs" "$idl" "$rpc" "$authority"
    exit
  fi
  sleep 1
done
echo "Localnet RPC did not become ready at $rpc." >&2
exit 1
