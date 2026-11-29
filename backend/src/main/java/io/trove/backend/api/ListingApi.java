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
     * @param listingNo 链上挂单编号的十进制字符串，省略时使用首笔编号 1 / decimal on-chain listing number, defaults to the first listing (1)
     */
    public record ConfirmRequest(String signature, String listingNo) {
    }

    /**
     * 修改现有挂单的确认请求。 / Confirmation request for an action on an existing listing.
     *
     * @param network 页面核对的网络，必须与会话一致 / reviewed cluster, which must match the authenticated session
     * @param action 钱包签署的动作 / action signed by the wallet
     * @param listingNo 链上挂单编号的十进制字符串 / decimal on-chain listing number
     * @param signature 已广播交易的 Base58 签名 / Base58 signature of the broadcast transaction
     */
    public record ActionRequest(String network, Action action, String listingNo, String signature) {
    }

    /**
     * 改价、撤单或购买的同步结果。 / Synchronization result for a price change, cancellation or purchase.
     *
     * @param network 会话绑定的网络 / cluster bound to the session
     * @param itemId 登记实物 UUID / registered physical item UUID
     * @param action 已请求的挂单动作 / requested listing action
     * @param status 等待、已同步或链上执行失败 / pending, indexed or execution failed on-chain
     * @param signature 已广播的 Base58 签名 / broadcast Base58 signature
     * @param listingNo 已审核的十进制挂单编号 / reviewed listing number in decimal
     * @param listingAddress 已核验的挂单 PDA，未同步时为空 / verified listing PDA, null until indexed
     * @param priceLamports 事件内的整数 lamports 十进制字符串，未同步时为空 / event price in integer lamports as decimal, null until indexed
     * @param revision 事件内的十进制报价版本，未同步时为空 / event quote revision in decimal, null until indexed
     * @param eventIndex 已索引交易的事件序号，未同步时为空 / indexed event ordinal, null until indexed
     */
    public record ActionConfirmation(
            String network, UUID itemId, Action action, ActionStatus status, String signature, String listingNo,
            String listingAddress, String priceLamports, String revision, Integer eventIndex
    ) {
    }

    /** 支持的挂单动作。 / Supported listing actions. */
    public enum Action {
        /** 卖家修改固定价。 / Seller changes the fixed price. */
        CHANGE_PRICE,
        /** 卖家取回 NFT 并结束挂单。 / Seller retrieves the NFT and ends the listing. */
        CANCEL,
        /** 买家支付 SOL 并收取 NFT。 / Buyer pays SOL and receives the NFT. */
        BUY
    }

    /** 挂单动作的链上与索引状态。 / Chain and index status of a listing action. */
    public enum ActionStatus {
        /** 尚未读取到最终确认的交易。 / Finalized transaction is not yet visible. */
        PENDING,
        /** 已核验并提交索引。 / Proof verified and projection committed. */
        CONFIRMED,
        /** 交易已最终确认且执行失败。 / Transaction finalized with a runtime failure. */
        FAILED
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
