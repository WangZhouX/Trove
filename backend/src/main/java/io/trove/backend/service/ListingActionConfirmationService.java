package io.trove.backend.service;

import io.trove.backend.api.ListingApi;

import java.util.UUID;

/** 核验挂单动作并同步市场与成交。 / Verifies listing actions and synchronizes market prices and sales. */
public interface ListingActionConfirmationService {

    /**
     * 核验签名钱包的改价、撤单或购买，原子更新相关查询投影。
     * Verifies a price change, cancellation or purchase by the signing wallet and atomically updates read projections.
     *
     * @param identity 签名钱包与网络的会话绑定 / authenticated signing wallet and cluster
     * @param itemId 已登记实物 UUID / registered physical item UUID
     * @param request 前端提交的网络、动作、挂单编号和交易签名 / cluster, action, listing number and signature submitted by the client
     * @return 等待最终确认、已完成索引或执行失败的状态 / pending finality, indexed or failed execution
     */
    ListingApi.ActionConfirmation confirm(WalletSessionService.Identity identity, UUID itemId, ListingApi.ActionRequest request);
}
