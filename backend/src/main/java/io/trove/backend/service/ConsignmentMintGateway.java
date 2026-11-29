package io.trove.backend.service;

import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;

/**
 * 衔接实物铸造业务与 Solana：构建受授权的交易、核验最终确认的铸造事件及账户。
 * Connects custody minting to Solana by preparing authorized transactions and verifying finalized mint events and accounts.
 */
public interface ConsignmentMintGateway {

    /**
     * 为仓管钱包准备交易，只使用数据库确定的寄存人和实物标识。
     * Prepares a transaction for the warehouse wallet using the persisted depositor and item identity.
     *
     * @param subject 已授权且通过验收的铸造对象 / authorized and inspected mint subject
     * @return 已含服务端授权签名、等待仓管签名的交易 / transaction with backend authorization and a pending operator signature
     */
    PreparedMint prepare(MintSubject subject);

    /**
     * 核验成功交易与规范 ItemRecord，签名缺省时按实物地址恢复。
     * Verifies a successful transaction and canonical ItemRecord, recovering by item address if the signature is omitted.
     *
     * @param subject 预期的链上网络、实物和接收人 / expected network, item and recipient
     * @param signature 可选的交易签名 / optional transaction signature
     * @return 已最终确认的唯一铸造结果，无最终确认结果时为空 / unique finalized mint, or empty while unfinalized
     */
    Optional<FinalizedMint> findFinalized(MintSubject subject, String signature);

    /**
     * 由仓管会话与在库实物共同确定的铸造对象。 / Mint subject resolved from the warehouse session and custody record.
     *
     * @param network 钱包绑定的链上网络 / network bound to the wallet session
     * @param itemId 验收时登记的实物 UUID / physical-item UUID assigned during inspection
     * @param recipientWallet 原寄存钱包及 NFT 接收人 / original depositor and NFT recipient
     * @param operatorWallet 当前仓管钱包 / current warehouse operator wallet
     * @param displayTitle 允许公开的已验真藏品名称 / verified collectible title approved for public display
     */
    record MintSubject(String network, UUID itemId, String recipientWallet, String operatorWallet, String displayTitle) {
    }

    /**
     * 发往钱包的签名请求。 / Wallet signature request.
     *
     * @param mintAddress 预期的 NFT Mint 地址 / expected NFT mint address
     * @param itemRecordAddress 预期的链上实物 PDA / expected on-chain item PDA
     * @param transactionBase64 经 Base64 编码且只缺仓管签名的 Solana 交易 / Base64 Solana transaction awaiting only the operator signature
     * @param lastValidBlockHeight 近期区块哈希的最后有效高度 / last valid block height of the recent blockhash
     */
    record PreparedMint(String mintAddress, String itemRecordAddress, String transactionBase64, long lastValidBlockHeight) {
    }

    /**
     * 来自同一成功交易及链上账户的最终确认事实。 / Finalized facts from the same successful transaction and its accounts.
     *
     * @param programId 发出事件且拥有 ItemRecord 的 Trove 程序地址 / Trove program that emitted the event and owns the ItemRecord
     * @param mintAddress 实际绑定的 NFT Mint 地址 / actual bound NFT mint address
     * @param itemRecordAddress 铸造交易创建的规范 PDA / canonical PDA created by the mint transaction
     * @param recipientWallet 首次接收 NFT 的钱包 / initial NFT recipient wallet
     * @param signature 最终确认的交易签名 / finalized transaction signature
     * @param slot 该交易所在区块槽 / transaction slot
     * @param blockTime RPC 返回的链上时间，未提供时为空 / block time reported by RPC, null if unavailable
     * @param eventIndex 交易事件稳定序号，从 0 开始 / stable zero-based event ordinal in the transaction
     * @param collectionMintAddress 铸造时核验的集合 Mint 地址 / collection mint verified at mint time
     */
    record FinalizedMint(
            String programId, String mintAddress, String itemRecordAddress, String recipientWallet,
            String signature, long slot, OffsetDateTime blockTime, int eventIndex, String collectionMintAddress
    ) {
    }
}
