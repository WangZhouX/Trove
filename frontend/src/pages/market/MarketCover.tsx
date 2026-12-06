import { useState } from "react";
import { publicImageUrl } from "../../shared/config/publicImageUrl";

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
  const source = publicImageUrl(coverUri);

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
