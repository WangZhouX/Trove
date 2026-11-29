/** 复用后端分页查询的页码、总数和换页动作。 / Page, total, and navigation for a paginated backend query. */
interface MarketPaginationProps {
  /** 页码从 1 开始，size 是每页请求条数。 / Page is one-based; size is the requested page size. */
  page: number;
  size: number;
  /** 当前筛选命中的总数。 / Total entries matching the current filter. */
  total: number;
  /** 切换到指定页码。 / Change to a one-based page number. */
  onPageChange(page: number): void;
  /** 为市场和成交记录区分分页读屏名称。 / Distinguishes market and sale history for assistive technology. */
  label: string;
}

/**
 * 展示合法的前后页按钮及所在页码。 / Show valid previous/next controls and current page.
 * @param props 当前页码、分页大小与接口总数。 / Current page, page size, and backend total.
 * @returns 仅在有换页空间或需要返回有效页时显示导航。 / Navigation when another page or a correction is available.
 */
export function MarketPagination({ page, size, total, onPageChange, label }: MarketPaginationProps) {
  const lastPage = Math.max(1, Math.ceil(total / size));
  if (lastPage === 1 && page === 1) return null;

  return (
    <nav className="market-pagination" aria-label={label}>
      <button className="market-button market-button--plain" type="button"
        disabled={page <= 1} onClick={() => onPageChange(Math.min(page - 1, lastPage))}>上一页</button>
      <span aria-live="polite">第 {page} / {lastPage} 页</span>
      <button className="market-button market-button--plain" type="button"
        disabled={page >= lastPage} onClick={() => onPageChange(page + 1)}>下一页</button>
    </nav>
  );
}
