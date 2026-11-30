package io.trove.backend.service;

import io.trove.backend.api.BlindBoxOrderApi.*;
import io.trove.backend.service.WalletSessionService.Identity;

import java.util.UUID;

/** 查询盲盒订单并协调付款、揭晓和领取。 / Queries blind-box orders and coordinates payment, reveal and claim. */
public interface BlindBoxOrderService {

    /**
     * 下单并取得付款授权。 / Holds stock and obtains payment authorization.
     * @param identity 已认证钱包及网络 / authenticated wallet and network
     * @param request 系列、预期价格和幂等号 / series, expected price and idempotency key
     * @return 新单或原订单与有效付款授权 / new or existing order and applicable payment authorization
     */
    Checkout create(Identity identity, CreateRequest request);

    /**
     * 查询会话自身的一页订单。 / Lists one page of orders in the current session scope.
     * @param identity 已认证钱包及网络 / authenticated wallet and network
     * @param status 付款状态筛选 / optional payment state filter
     * @param openingStatus 开盒状态筛选 / optional opening state filter
     * @param page 从 1 开始的页码 / one-based page
     * @param size 页面数量 / page size
     * @return 订单及各自的可见奖品 / orders and their visible prizes
     */
    PageResult<BuyerOrder> list(Identity identity, OrderStatus status, OpeningStatus openingStatus, int page, int size);

    /**
     * 查询本人订单详情。 / Reads a buyer's own order.
     * @param identity 已认证钱包及网络 / authenticated wallet and network
     * @param orderId 订单 UUID / order UUID
     * @return 订单及当前同步视图 / order with its current indexed view
     */
    BuyerOrder get(Identity identity, UUID orderId);

    /**
     * 核验并应用最终确认的付款。 / Verifies and applies a finalized payment.
     * @param identity 已认证钱包及网络 / authenticated wallet and network
     * @param orderId 待核对订单 / order to reconcile
     * @param signature 可选交易签名线索 / optional transaction signature hint
     * @return 等待中或已确认的订单 / pending or finalized order
     */
    BuyerOrder confirmPayment(Identity identity, UUID orderId, String signature);

    /**
     * 揭晓已付款订单分配的奖品。 / Reveals the prize assigned to a paid order.
     * @param identity 已认证钱包及网络 / authenticated wallet and network
     * @param orderId 订单 UUID / order UUID
     * @return 含唯一开盒记录的订单 / order with its single opening
     */
    BuyerOrder open(Identity identity, UUID orderId);

    /**
     * 准备本人签名的领取交易。 / Prepares a claim transaction for buyer signing.
     * @param identity 已认证钱包及网络 / authenticated wallet and network
     * @param orderId 订单 UUID / order UUID
     * @return 领取状态及可签名交易 / claim state and an applicable signable transaction
     */
    Claim claimTransaction(Identity identity, UUID orderId);

    /**
     * 核验领取交易并同步 NFT。 / Verifies the claim and indexes its NFT.
     * @param identity 已认证钱包及网络 / authenticated wallet and network
     * @param orderId 订单 UUID / order UUID
     * @param signature 可选交易签名线索 / optional transaction signature hint
     * @return 含领取状态的订单 / order including the claim state
     */
    BuyerOrder confirmClaim(Identity identity, UUID orderId, String signature);

    /**
     * 按系列查询同网的仓库订单。 / Lists warehouse orders for a series on the same network.
     * @param identity 已认证库管员及网络 / authenticated warehouse operator and network
     * @param seriesId 盲盒系列 UUID / blind-box series UUID
     * @param status 付款状态筛选 / optional payment state filter
     * @param openingStatus 开盒状态筛选 / optional opening state filter
     * @param buyerWallet 买家公钥筛选 / optional buyer public key filter
     * @param page 从 1 开始的页码 / one-based page
     * @param size 页面数量 / page size
     * @return 系列订单分页 / page of series orders
     */
    PageResult<BuyerOrder> listWarehouse(Identity identity, UUID seriesId, OrderStatus status,
                                         OpeningStatus openingStatus, String buyerWallet, int page, int size);

    /**
     * 读取库管员当前系列中的一个订单。 / Reads one order in an operator's current series.
     * @param identity 已认证库管员及网络 / authenticated warehouse operator and network
     * @param seriesId 盲盒系列 UUID / blind-box series UUID
     * @param orderId 订单 UUID / order UUID
     * @return 仓库可查看的订单详情 / order detail visible to warehouse staff
     */
    BuyerOrder getWarehouse(Identity identity, UUID seriesId, UUID orderId);
}
