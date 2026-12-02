import { useEffect } from "react";
import type { FormEvent } from "react";
import type {
  WarehouseBlindBoxRarity,
  WarehouseBlindBoxSeriesStatus,
} from "../../features/blind-box-warehouse/warehouseBlindBoxTypes";
import { ApiError } from "../../shared/http/apiFetch";

/** 告知上层当前请求的资格是否已失效。 / Tells the owner whether the current request lost access. */
export type WarehouseAuthError = (error: unknown) => boolean;

/** 仅通过授权后传给仓库业务标签页的当前会话作用域。 / Verified session scope passed to warehouse tabs. */
export interface WarehousePanelScope {
  /** 只发给接口的会话令牌。 / Session token sent only to the API. */
  token: string;
  /** 不包含令牌的钱包、网络和会话缓存作用域。 / Wallet, network and session cache scope without the token. */
  queryScope: readonly string[];
  /** 认证和仓库权限失败处理。 / Authentication and warehouse authorization failure handler. */
  onAuthError: WarehouseAuthError;
}

/** 系列状态在列表与复核中的名称。 / Release status labels used in lists and review. */
export const seriesLabels: Record<WarehouseBlindBoxSeriesStatus, string> = {
  DRAFT: "草稿",
  PUBLISHED: "发售中",
  PAUSED: "已暂停",
};

/** 款式稀有度会显示在款式清单和公开复核。 / Variant rarity labels shown in the working list and public review. */
export const rarityLabels: Record<WarehouseBlindBoxRarity, string> = {
  STANDARD: "普通款",
  RARE: "稀有款",
  SECRET: "隐藏款",
};

/**
 * 使用后端可公开的信息说明请求失败。 / Explains request failures using client-safe API feedback.
 * @param error 当前失败的请求或输入校验错误。 / Failed request or input-validation error.
 * @returns 可以显示的错误提示。 / Message suitable for display.
 */
export function warehouseErrorText(error: unknown): string {
  return error instanceof ApiError ? error.message : "请求失败，请检查连接后重试。";
}

/**
 * 请求结束时移除无权访问的仓库会话。 / Drops unauthorized warehouse access when a request resolves.
 * @param error 本次查询的错误状态。 / Error state for the current query.
 * @param onAuthError 当前页面的授权处理。 / Authorization handler for the page.
 */
export function useWarehouseRequestError(error: unknown, onAuthError: WarehouseAuthError) {
  useEffect(() => {
    if (error) onAuthError(error);
  }, [error, onAuthError]);
}

/** 发起下一个分页请求的控制值。 / Controls for loading another page. */
interface WarehousePaginationProps {
  /** 当前页码，第一页为 1。 / Current page number, starting at 1. */
  page: number;
  /** 当前页大小，单位为条。 / Page size in records. */
  size: number;
  /** 满足筛选的总条数。 / Total records matching active filters. */
  total: number;
  /** 换页时提交新的页码。 / Callback to request a different page number. */
  setPage(page: number): void;
}

/**
 * 为多件库存、多个系列或订单提供紧凑分页。 / Shows compact pagination for inventory, releases, or orders.
 * @param props 当前页、总量和换页回调。 / Page state, result count, and page callback.
 * @returns 需要换页时的导航。 / Navigation when other pages are available.
 */
export function WarehousePagination({ page, size, total, setPage }: WarehousePaginationProps) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1 && page <= 1) return null;

  return (
    <nav className="bb-warehouse-pagination" aria-label="分页">
      <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
      <span>第 {page} 页，共 {pages} 页</span>
      <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>下一页</button>
    </nav>
  );
}

/**
 * 展示失败请求和保持当前输入的重试操作。 / Shows a failed request and an optional retry that preserves input.
 * @param props.error 所需显示的请求错误。 / Error to display.
 * @param props.retry 可重试的只读请求，省略时只显示错误。 / Optional retry for a read request.
 * @returns 屏幕阅读器可以获知的失败说明。 / Screen-reader accessible error feedback.
 */
export function WarehouseRequestError({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="bb-warehouse-error">
      <p role="alert">{warehouseErrorText(error)}</p>
      {retry && <button type="button" onClick={retry}>重试</button>}
    </div>
  );
}

/**
 * 通过浏览器的表单校验后读取去除首尾空白的字段。 / Trims a field after the browser validates its form.
 * @param form 当前提交的表单值。 / Values submitted by the current form.
 * @param name 注册到表单的文本字段名。 / Text field name registered in the form.
 * @returns 字段文本，未提供时为空字符串。 / Field text or an empty string when absent.
 */
export function readField(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

/** SOL 支持九位小数，协议存储 u64 数量的 lamports。 / SOL has nine decimal places and stores lamports as u64. */
const lamportsPerSol = 1_000_000_000n;
const maxLamports = (1n << 64n) - 1n;

/**
 * 若金额可表示为 SOL 正数，按原有精度换算为 lamports 文本。 / Converts positive SOL text to exact lamports when representable.
 * @param value 用户输入的 SOL 金额，最多九位小数。 / SOL input with at most nine decimal places.
 * @returns 安全整数字符串，有效链上范围以外返回空。 / Exact integer text or null outside the valid on-chain range.
 */
export function solToLamports(value: string): string | null {
  if (!/^[0-9]{1,11}(?:\.[0-9]{1,9})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const amount = BigInt(whole) * lamportsPerSol + BigInt(fraction.padEnd(9, "0"));
  return amount > 0n && amount <= maxLamports ? amount.toString() : null;
}

/**
 * 将受控名称的表单读取为 FormData。 / Reads a form with known field names as FormData.
 * @param event 当前表单的提交事件。 / Submit event from the current form.
 * @returns 交给受控解码逻辑的字段集合。 / Fields passed to the controlled decoding logic.
 */
export function readWarehouseForm(event: FormEvent<HTMLFormElement>): FormData {
  event.preventDefault();
  return new FormData(event.currentTarget);
}
