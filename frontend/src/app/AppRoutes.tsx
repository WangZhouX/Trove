import { Navigate, Route, Routes } from "react-router";
import { BlindBoxPage } from "../pages/blind-box/BlindBoxPage";
import { CollectionPage } from "../pages/collection/CollectionPage";
import { ConsignPage } from "../pages/consign/ConsignPage";
import { ItemDetailPage } from "../pages/market/ItemDetailPage";
import { MarketPage } from "../pages/market/MarketPage";
import { NotFoundPage } from "../pages/not-found/NotFoundPage";
import { RedemptionDraftPage } from "../pages/redemption/RedemptionDraftPage";
import { RedemptionPage } from "../pages/redemption/RedemptionPage";
import { TransactionReceiptPage } from "../pages/transactions/TransactionReceiptPage";
import { WarehousePage } from "../pages/warehouse/WarehousePage";
import { AppLayout } from "./layout/AppLayout";

/**
 * 将业务页面挂载到共用站点布局。 / Mounts business pages under the common site layout.
 * @returns 市场、收藏、仓储和兑换路由。 / Routes for the market, collection, warehouse, and redemption.
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<Navigate to="/market" replace />} />
        <Route path="market" element={<MarketPage />} />
        <Route path="market/:itemId" element={<ItemDetailPage />} />
        <Route path="collection" element={<CollectionPage />} />
        <Route path="blind-box" element={<BlindBoxPage />} />
        <Route path="consign" element={<ConsignPage />} />
        <Route path="redemption" element={<RedemptionPage />} />
        <Route path="redemption/new/:itemId" element={<RedemptionDraftPage />} />
        <Route path="warehouse" element={<WarehousePage />} />
        <Route path="transactions/:signature" element={<TransactionReceiptPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
