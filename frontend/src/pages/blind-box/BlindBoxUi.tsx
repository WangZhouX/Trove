import { useState } from "react";
import { isStoredBlindBoxVariantImageUri } from "../../features/blind-box/blindBoxImageUri";
import { appConfig } from "../../shared/config/appConfig";
import { ApiError } from "../../shared/http/apiFetch";

/**
 * 读取后端款式图和无凭据的 HTTP(S) 外链。 / Reads first-party variant images and credential-free HTTP(S) URLs.
 * @param value 后端提供的公开图片链接。 / Public image URL from the backend.
 * @returns 合法的公开地址，或空值。 / Valid public URL, or null.
 */
function publicImageUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    // 只将款式图片的受限 API 路径挂到后端，其它图片使用完整地址。 / Match only the variant-image API path against the backend, requiring full URLs for other images.
    const url = isStoredBlindBoxVariantImageUri(value)
      ? new URL(`${appConfig.apiBaseUrl.replace(/\/+$/, "")}${value}`, window.location.origin)
      : new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/**
 * 展示已发布的封面或缺图状态。 / Shows a published cover or a missing-image state.
 * @param props 地址、替代文本、缺图文案和首屏优先级。 / URL, alt text, empty label, and loading priority.
 * @returns 图片区域，失效地址自动回退。 / Image region with fallback for unavailable URLs.
 */
export function BlindBoxCover({ uri, alt, fallback = "暂无封面", priority = false }: {
  uri: string | null;
  alt: string;
  fallback?: string;
  priority?: boolean;
}) {
  /** 记录失效的地址，让之后更新的图片仍有机会加载。 / Track failed URLs without suppressing later replacements. */
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const source = publicImageUrl(uri);

  return (
    <div className="blind-box-cover">
      {source && source !== failedUri ? (
        <img src={source} alt={alt} loading={priority ? "eager" : "lazy"} decoding="async"
          referrerPolicy="no-referrer" onError={() => setFailedUri(source)} />
      ) : <span>{fallback}</span>}
    </div>
  );
}

/**
 * 展示查询错误及重试入口。 / Shows a query error and a retry action.
 * @param props 查询错误、重试操作及当前刷新状态。 / Query error, retry action, and current refresh state.
 * @returns 无敏感数据的错误状态。 / Error state with no sensitive details.
 */
export function BlindBoxQueryError({ error, retry, fetching, missing, fallback }: {
  error: unknown;
  retry: () => void;
  fetching: boolean;
  missing?: string;
  fallback: string;
}) {
  /** 资源不存在或无权访问时显示统一说明。 / Use the same message for missing and inaccessible resources. */
  const message = error instanceof ApiError
    ? (error.status === 404 && missing ? missing : error.message)
    : fallback;

  return (
    <div className="blind-box-state blind-box-state--error">
      <p role="alert">{message}</p>
      <button className="blind-box-button blind-box-button--plain" type="button" onClick={retry} disabled={fetching}>
        重新查询
      </button>
    </div>
  );
}

/**
 * 根据真实总数显示前后页操作。 / Shows page controls using the backend total.
 * @param props 当前页、数量、可访问名称和换页回调。 / Current page, totals, accessible name, and page callback.
 * @returns 有可用翻页时显示导航。 / Navigation whenever a page change is possible.
 */
export function BlindBoxPagination({ page, size, total, label, onPageChange }: {
  page: number;
  size: number;
  total: number;
  label: string;
  onPageChange: (page: number) => void;
}) {
  /** 无数据的列表仍可从超出的页码返回第 1 页。 / Allow out-of-range pages to return to page one, even with no results. */
  const lastPage = Math.max(1, Math.ceil(total / size));
  if (page === 1 && lastPage === 1) return null;

  return (
    <nav className="blind-box-pagination" aria-label={label}>
      <button className="blind-box-button blind-box-button--plain" type="button" disabled={page <= 1}
        onClick={() => onPageChange(Math.min(page - 1, lastPage))}>上一页</button>
      <span aria-live="polite">第 {page} / {lastPage} 页</span>
      <button className="blind-box-button blind-box-button--plain" type="button" disabled={page >= lastPage}
        onClick={() => onPageChange(page + 1)}>下一页</button>
    </nav>
  );
}
