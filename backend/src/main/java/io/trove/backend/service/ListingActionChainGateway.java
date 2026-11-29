package io.trove.backend.service;

import io.trove.backend.api.ListingApi;

import java.math.BigInteger;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;

/**
 * 独立核对已最终确认的挂单变更和成交。
 * Independently verifies finalized listing changes and purchases.
 */
public interface ListingActionChainGateway {

    /**
     * 用固定网络 RPC 核对已签名并生效的实际挂单操作。
     * Verifies the actual signed and executed listing action through the configured RPC.
     *
     * @param subject 从会话、实物绑定和请求得到的验证范围 / verification scope from the session, item binding and request
     * @param signature 链上交易的 Base58 签名 / Base58 on-chain transaction signature
     * @return 最终确认凭据，尚未达到最终确认时为空 / finalized proof, empty before finalization
     * @throws io.trove.backend.api.ListingException 交易失败、不匹配或 RPC 暂不可用 / for a failed or mismatched transaction or a temporarily unavailable RPC
     */
    Optional<FinalizedAction> findFinalized(Subject subject, String signature);

    /**
     * 独立核验时使用的会话、资产和交易操作。
     * Session, asset and operation scoped for independent verification.
     *
     * @param network 与会话绑定的 Solana 网络 / Solana cluster bound to the session
     * @param itemId 当前实物 UUID / current physical-item UUID
     * @param mintAddress 与该实物绑定的 NFT Mint 公钥 / public key of the NFT mint bound to the item
     * @param actorWallet 签名钱包公钥，购买时对应买家，卖家操作时对应卖家 / signing wallet, the buyer for purchases and seller for seller actions
     * @param listingNo 正整数链上挂单编号 / positive on-chain listing number
     * @param action 提交确认的操作类型 / submitted action type
     */
    record Subject(String network, UUID itemId, String mintAddress, String actorWallet,
                   BigInteger listingNo, ListingApi.Action action) {
    }

    /**
     * 挂单变更的链上最终事实，供数据库事务写入。
     * Finalized facts about a listing action to apply in a database transaction.
     *
     * @param programId 发出事件的 Trove 程序 / Trove program emitting the event
     * @param itemId 事件对应的实物 UUID / physical item UUID of the event
     * @param mintAddress NFT Mint 的 Base58 公钥 / Base58 public key of the NFT mint
     * @param sellerWallet 卖家钱包公钥 / seller wallet public key
     * @param buyerWallet 购买接收人的公钥，卖家操作为空 / purchase recipient public key, null for seller actions
     * @param listingAddress 由实物和编号派生的挂单 PDA / listing PDA derived from item and listing number
     * @param escrowTokenAccount 规范托管 ATA / canonical escrow ATA
     * @param priceLamports 已验证的正整数报价或成交额，单位 lamports / verified positive ask or purchase price in lamports
     * @param listingNo 正整数挂单编号 / positive listing number
     * @param revision 操作完成后的报价版本 / quote revision after the action
     * @param saleNo 从 1 开始的成交序号，卖家操作为空 / one-based sale sequence, null for seller actions
     * @param signature 最终确认的交易签名 / finalized transaction signature
     * @param slot 交易最终确认的区块槽 / finalized transaction slot
     * @param blockTime RPC 返回的区块时间，未提供时为空 / RPC block time, null when unavailable
     * @param eventIndex 交易内唯一已核验事件的从零开始序号 / zero-based ordinal of the single verified event
     */
    record FinalizedAction(
            String programId, UUID itemId, String mintAddress, String sellerWallet, String buyerWallet,
            String listingAddress, String escrowTokenAccount, BigInteger priceLamports, BigInteger listingNo,
            BigInteger revision, BigInteger saleNo, String signature, long slot, OffsetDateTime blockTime,
            int eventIndex
    ) {
    }
}
