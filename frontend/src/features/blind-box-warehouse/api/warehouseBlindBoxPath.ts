/** 库管盲盒系列与下属资源的 API 路径前缀。 / API path prefix for warehouse series and its child resources. */
export const warehouseBlindBoxSeriesPath = "/api/v1/warehouse/blind-box-series";

/**
 * 定位指定系列的仓库资源路径。 / Resolves the warehouse path for a specific series.
 * @param seriesId 当前会话网络的系列 UUID。 / Series UUID on the current session network.
 * @returns 系列详情及其下属资源共用的路径。 / Path shared by the series detail and child resources.
 */
export function warehouseBlindBoxPath(seriesId: string): string {
  return `${warehouseBlindBoxSeriesPath}/${encodeURIComponent(seriesId)}`;
}
