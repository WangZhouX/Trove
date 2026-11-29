import { useState } from "react";

/**
 * 使用后端审核的公开封面，不可用时显示占位。 / Uses the approved public cover or shows an empty state.
 * @param props 公开标题、封面地址及是否优先加载。 / Public title, cover URL, and loading priority.
 * @returns 封面区域。 / Cover panel.
 */
export function MarketCover({ title, coverUri, priority = false }: {
  title: string;
  coverUri: string | null;
  priority?: boolean;
}) {
  // 避免同一封面加载失败后反复请求。 / Avoid repeatedly requesting the same unavailable cover.
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const source = publicCoverUrl(coverUri);

  return (
    <div className="market-cover">
      {source && unavailable !== source ? (
        <img src={source} alt={`${title}实物封面`} loading={priority ? "eager" : "lazy"}
          referrerPolicy="no-referrer" onError={() => setUnavailable(source)} />
      ) : (
        <span className="market-cover__empty">暂无封面</span>
      )}
    </div>
  );
}

/**
 * 仅加载带有明确 HTTP 来源的公开封面。 / Accept public covers with an explicit HTTP origin.
 * @param value 后端返回的地址，可为空。 / Nullable URL returned by the backend.
 * @returns 可用的封面地址，或 null。 / A usable cover URL, or null.
 */
function publicCoverUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    // 地址格式异常等价于未提供封面。 / Treat an invalid URL as a missing cover.
  }
  return null;
}
