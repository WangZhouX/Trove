/** Trove 当前提供认证和交易功能的 Solana 网络。 / Solana networks Trove supports for authentication and transactions. */
export type SolanaNetwork = "devnet" | "localnet";

/** 指定 Localnet 才使用本地 RPC，默认用于 Devnet 演示。 / Use the local RPC only for explicit Localnet configuration, and default to Devnet. */
const network: SolanaNetwork = import.meta.env.VITE_SOLANA_NETWORK?.trim() === "localnet" ? "localnet" : "devnet";

/** Vite 环境变量会进入浏览器产物，只读取公开的网络和地址。 / Vite environment values are public browser configuration for network and addresses. */
export const appConfig = {
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL?.trim() || "http://127.0.0.1:8080",
  /** 用于查询手续费和广播已签名交易。 / RPC for quoting fees and broadcasting signed transactions. */
  solanaRpcUrl: import.meta.env.VITE_SOLANA_RPC_URL?.trim() ||
    (network === "localnet" ? "http://127.0.0.1:8899" : "https://api.devnet.solana.com"),
  /** 认证网络和链上交易网络使用同一配置。 / Share the network setting between authentication and transactions. */
  network,
  networkLabel: network === "localnet" ? "Solana Localnet" : "Solana Devnet",
  /** 交易必须调用配置的 Trove 程序。 / Prepared transactions must target the configured Trove program. */
  troveProgramId: import.meta.env.VITE_TROVE_PROGRAM_ID?.trim() || "Aksy3SzNJhz65n3UfwJGjPJd2gsTRvuVrKur19ryfEQT",
} as const;
