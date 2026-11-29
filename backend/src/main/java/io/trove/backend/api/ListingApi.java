package io.trove.backend.api;

import java.util.UUID;

/** 「我的收藏」挂售同步接口的 JSON 模型。 / JSON models for listing sync from My Collection. */
public final class ListingApi {

    /** 此类型只组织公开接口模型。 / Groups public API models. */
    private ListingApi() {
    }

    /**
     * 钱包广播后提交的确认请求。 / Confirmation sent after the wallet broadcasts.
     *
     * @param signature 挂售交易的 Base58 签名，按挂单 PDA 补查时省略 / Base58 listing signature, omitted to recover by listing PDA
     */
    public record ConfirmRequest(String signature) {
    }

    /**
     * 挂售同步的进度与有权查看的最终回执。 / Listing sync progress and the seller's finalized receipt.
     *
     * @param network 当前钱包会话绑定的 Solana 网络 / Solana cluster bound to the wallet session
     * @param itemId 从「我的收藏」选择的实物 UUID / physical item UUID selected in My Collection
     * @param status 同步进度 / synchronization status
     * @param signature 交易签名，未找到交易且未提供签名时为空 / signature, null if none was supplied or recovered
     * @param listingAddress 已同步的挂单 PDA，等待期间为空 / indexed listing PDA, null while waiting
     * @param escrowTokenAccount 已同步的 NFT 托管账户，等待期间为空 / indexed NFT escrow account, null while waiting
     * @param priceLamports 整数 lamports 报价的十进制字符串，等待期间为空 / decimal string of ask in integer lamports, null while waiting
     * @param listingNo 从 1 起的挂单编号，以十进制字符串返回，等待期间为空 / one-based decimal listing number, null while waiting
     * @param revision 从 0 起的版本，以十进制字符串返回，等待期间为空 / zero-based decimal revision, null while waiting
     */
    public record Confirmation(
            String network, UUID itemId, Status status, String signature, String listingAddress,
            String escrowTokenAccount, String priceLamports, String listingNo, String revision
    ) {
    }

    /** 挂售同步进度。 / Listing synchronization status. */
    public enum Status {
        /** 当前节点尚无可核验的最终确认事实。 / Finalized proof is not yet available to verify. */
        PENDING,
        /** 挂单和事件投影均已提交。 / Both listing and event projections have been committed. */
        LISTED
    }
}
