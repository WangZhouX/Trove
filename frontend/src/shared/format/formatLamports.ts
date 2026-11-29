/** 单个 SOL 包含的整数 lamports。 / Integer lamports in one SOL. */
const lamportsPerSol = 1_000_000_000n;

/**
 * 把后端的整数 lamports 字符串精确转换成用于展示的 SOL。 / Formats backend integer lamports as exact display SOL.
 * @param lamports 后端传回的非负十进制整数字符串。 / Non-negative base-ten integer from the backend.
 * @returns 不带单位的十进制 SOL。格式无效时返回占位符。 / Decimal SOL without the unit, or a placeholder for malformed data.
 */
export function formatLamports(lamports: string): string {
  if (!/^\d+$/.test(lamports)) return "—";

  // 使用整数运算保留全部九位小数，避免 JavaScript Number 对大金额舍入。
  // Use integer arithmetic to preserve all nine fractional digits without rounding large amounts.
  const amount = BigInt(lamports);
  const whole = amount / lamportsPerSol;
  const fraction = (amount % lamportsPerSol).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}
