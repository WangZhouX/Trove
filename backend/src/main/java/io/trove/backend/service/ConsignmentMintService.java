package io.trove.backend.service;

import io.trove.backend.api.ConsignmentMintApi;

import java.util.UUID;

/**
 * 仓管员为已验收入库的实物铸造 NFT，并将最终确认的事实同步到查询投影。
 * Prepares NFT minting for inspected custody items and projects finalized facts to the read model.
 */
public interface ConsignmentMintService {

    /**
     * 确定原寄存人和已验收实物，准备钱包交易。 / Resolves the depositor and inspected item and prepares the wallet transaction.
     *
     * @param identity 已通过仓库权限检查的登录钱包及网络 / warehouse-authorized wallet and its authenticated network
     * @param consignmentId 待铸造寄存单 UUID / consignment UUID pending mint
     * @return 由会话仓管签名和广播的交易 / transaction for the session operator to sign and broadcast
     */
    ConsignmentMintApi.Transaction prepare(WalletSessionService.Identity identity, UUID consignmentId);

    /**
     * 核验最终确认的链上结果，完成或重放铸造同步。 / Verifies finalized chain facts and performs or replays mint indexing.
     *
     * @param identity 已通过仓库权限检查的登录钱包及网络 / warehouse-authorized wallet and its authenticated network
     * @param consignmentId 待同步寄存单 UUID / consignment UUID to synchronize
     * @param signature 钱包广播的签名，缺省时按实物定位 / wallet-broadcast signature, nullable for item-based discovery
     * @return 已完成的铸造投影或等待确认的进度 / completed mint projection or pending progress
     */
    ConsignmentMintApi.Confirmation confirm(WalletSessionService.Identity identity, UUID consignmentId, String signature);
}
