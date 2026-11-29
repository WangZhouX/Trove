package io.trove.backend.service;

import java.math.BigInteger;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;

/**
 * 从指定 Solana 网络独立核验已最终确认的固定价挂单。
 * Independently verifies a finalized fixed-price listing on the specified Solana cluster.
 */
public interface ListingChainGateway {

    /**
     * 按签名验证挂售或沿确定性挂单 PDA 找回已最终确认的挂售。
     * Verifies a listing by signature or recovers its finalized transaction through its deterministic PDA.
     *
     * @param subject 会话与数据库确定的实物、Mint、挂售钱包 / item, Mint and seller bound by the session and database
     * @param signature 提交的交易签名，补查时可为空 / submitted transaction signature, null for recovery
     * @return 最终确认且与预期匹配的证据，暂无交易时为空 / verified finalized proof, empty until available
     * @throws io.trove.backend.api.ListingException 交易不匹配、执行失败或节点暂不可用 / if transaction is mismatched, failed or RPC is unavailable
     */
    Optional<FinalizedListing> findFinalized(Subject subject, String signature);

    /**
     * 从会话和数据库得到的可信查询参数。 / Trusted query inputs obtained from session and database records.
     *
     * @param network 当前钱包会话的 Solana 网络 / Solana cluster bound to the wallet session
     * @param itemId 仓库的稳定实物 UUID / stable physical item UUID
     * @param mintAddress 已索引的 NFT Mint / indexed NFT mint address
     * @param itemRecordAddress 已索引的链上实物 PDA / indexed on-chain item PDA
     * @param sellerWallet 链上挂单的卖家公钥 / seller public key of the on-chain listing
     * @param listingNo 待确认的正整数挂单编号 / positive listing number to verify
     */
    record Subject(String network, UUID itemId, String mintAddress, String itemRecordAddress,
                   String sellerWallet, BigInteger listingNo) {
    }

    /**
     * 供查询数据库投影使用的最终确认事实。 / Finalized facts for the query database projection.
     *
     * @param programId 发出事件的 Trove 程序地址 / address of the Trove program that emitted the event
     * @param itemId 挂单事件对应的实物 UUID / physical item UUID in the listing event
     * @param mintAddress 被托管的 NFT Mint / mint address of the escrowed NFT
     * @param sellerWallet 通过链上签名验证的卖家地址 / seller address verified through the on-chain signature
     * @param listingAddress 链上唯一挂单 PDA / unique on-chain listing PDA
     * @param escrowTokenAccount 实际持有一枚 NFT 的托管账户 / escrow token account holding the single NFT
     * @param priceLamports 事件与状态账户一致的正整数报价（lamports） / positive ask in lamports shared by the event and state
     * @param listingNo 链上分配的从 1 开始的序号 / on-chain listing number starting at 1
     * @param revision 初次挂售的版本为 0 / initial revision is 0
     * @param signature 已最终确认的交易签名 / finalized transaction signature
     * @param slot 最终确认的 Solana 区块槽 / finalized Solana slot
     * @param blockTime 节点返回的链上时间，不可用时为空 / RPC block time, null when unavailable
     * @param eventIndex 交易中从 0 开始的事件序号 / zero-based event ordinal within the transaction
     */
    record FinalizedListing(
            String programId, UUID itemId, String mintAddress, String sellerWallet, String listingAddress,
            String escrowTokenAccount, BigInteger priceLamports, BigInteger listingNo, BigInteger revision,
            String signature, long slot, OffsetDateTime blockTime, int eventIndex
    ) {
    }
}
