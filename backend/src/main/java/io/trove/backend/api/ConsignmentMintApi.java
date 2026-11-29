package io.trove.backend.api;

import java.util.UUID;

/** 仓库铸造签名与索引接口的 JSON 模型。 / JSON models for the warehouse mint signing and indexing APIs. */
public final class ConsignmentMintApi {

    /** 此类型只组织接口模型。 / Groups API models. */
    private ConsignmentMintApi() {
    }

    /**
     * 库管员点击「铸造 NFT」时返回给 Phantom 的签名准备信息。
     * Returns the signing information for Phantom when a warehouse operator clicks Mint NFT.
     *
     * @param network 当前登录绑定的 Solana 网络 / Solana network bound to the current sign-in
     * @param consignmentId 仓库列表中所选寄存单 / selected consignment from the warehouse queue
     * @param itemId 已验收入库的实物 UUID / inspected physical-item UUID
     * @param recipientWallet 原寄存钱包地址 / original depositor wallet address
     * @param mintAddress 预期生成的 NFT Mint / expected NFT mint
     * @param itemRecordAddress 预期生成的链上实物 PDA / expected on-chain item PDA
     * @param transactionBase64 后端授权、等待仓管确认的交易 / backend-authorized transaction awaiting the operator's signature
     * @param lastValidBlockHeight 交易使用的区块哈希有效高度 / final valid block height for the transaction blockhash
     */
    public record Transaction(
            String network, UUID consignmentId, UUID itemId, String recipientWallet, String mintAddress,
            String itemRecordAddress, String transactionBase64, long lastValidBlockHeight
    ) {
    }

    /**
     * 钱包广播后查询确认结果，也可按单恢复上次交易。 / Looks up confirmation after wallet broadcast or recovers a prior mint.
     *
     * @param signature Phantom 返回的 Base58 交易签名，省略时从链上实物账户定位 / Phantom's Base58 transaction signature, optional for on-chain item recovery
     */
    public record ConfirmRequest(String signature) {
    }

    /**
     * 仓库在等待最终确认及完成索引时共用的进度应答。 / Warehouse progress response used for pending finality and completed indexing.
     *
     * @param network 签名和链上实物所在网络 / cluster containing the transaction and item record
     * @param consignmentId 当前寄存单 UUID / current consignment UUID
     * @param itemId 当前实物 UUID / current custody item UUID
     * @param recipientWallet 原寄存钱包及 NFT 接收方 / original depositor wallet and NFT recipient
     * @param signature 交易签名，恢复请求且暂无结果时可空 / transaction signature, null during recovery with no result yet
     * @param status 铸造确认和索引状态 / mint confirmation and indexing status
     * @param mintAddress 已索引的 NFT Mint，等待确认时为空 / indexed NFT mint, null while pending
     * @param itemRecordAddress 已索引的链上实物 PDA，等待确认时为空 / indexed on-chain item PDA, null while pending
     */
    public record Confirmation(
            String network, UUID consignmentId, UUID itemId, String recipientWallet,
            String signature, Status status, String mintAddress, String itemRecordAddress
    ) {
    }

    /** 仓库确认请求的进度。 / Warehouse confirmation progress. */
    public enum Status {
        /** 尚未核验并索引最终确认交易。 / Finalized transaction has yet to be verified and indexed. */
        PENDING,
        /** 铸造事件与实物 NFT 绑定已入库。 / Mint event and physical-item NFT binding have been indexed. */
        MINTED
    }
}
