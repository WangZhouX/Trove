package io.trove.backend.api;

import org.springframework.http.HttpStatus;

/**
 * 兑换签名及确认接口的脱敏错误。
 * Sanitized errors from redemption signing and confirmation.
 */
public final class RedemptionExecutionException extends RuntimeException {

    /** 错误的稳定类型。 / Stable error classification. */
    private final Error error;

    /**
     * 使用固定文案构造异常，避免响应包含签名请求详情或收件资料。
     * Uses fixed feedback to omit raw signing request details and delivery information.
     *
     * @param error 稳定错误类型 / stable error type
     */
    public RedemptionExecutionException(Error error) {
        super(error.message);
        this.error = error;
    }

    /** @return 对应的 HTTP 状态 / corresponding HTTP status */
    public HttpStatus status() {
        return error.status;
    }

    /** @return 客户端可用的错误码和固定提示 / client-safe error code and fixed feedback */
    public RedemptionDraftCreationException.Response response() {
        return new RedemptionDraftCreationException.Response(error.name(), getMessage());
    }

    /** 兑换执行失败类型。 / Failure types during execution. */
    public enum Error {
        INVALID_REQUEST(HttpStatus.BAD_REQUEST, "请求格式或交易签名不正确。"),
        AUTHENTICATION_REQUIRED(HttpStatus.UNAUTHORIZED, "请先签名登录钱包。"),
        DRAFT_NOT_FOUND(HttpStatus.NOT_FOUND, "未找到当前钱包在此网络的兑换草稿。"),
        DRAFT_NOT_SIGNABLE(HttpStatus.CONFLICT, "这笔兑换草稿当前不可签名，请先核对兑换进度。"),
        ASSET_INELIGIBLE(HttpStatus.CONFLICT, "藏品正在出售、已兑换或当前不在库。"),
        ASSET_NOT_OWNED(HttpStatus.CONFLICT, "当前钱包未持有目标 NFT，或 NFT 不在钱包的关联代币账户中。"),
        ALREADY_REDEEMED(HttpStatus.CONFLICT, "该实物已有兑换凭证，请查看兑换进度。"),
        CHAIN_MISMATCH(HttpStatus.CONFLICT, "链上交易与当前兑换草稿不匹配。"),
        CONCURRENT_UPDATE(HttpStatus.CONFLICT, "兑换记录已更新，请刷新后重试。"),
        CHAIN_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "暂时无法核验兑换交易，请稍后重试。"),
        OWNERSHIP_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "暂时无法核实链上持有人，请稍后重试。");

        /** 错误响应状态。 / Error response status. */
        private final HttpStatus status;
        /** 无私有资料的错误提示。 / Error feedback without private data. */
        private final String message;

        /**
         * 声明状态与提示。 / Declares the status and feedback.
         *
         * @param status HTTP 状态 / HTTP status
         * @param message 用户可见的固定说明 / fixed feedback for the user
         */
        Error(HttpStatus status, String message) {
            this.status = status;
            this.message = message;
        }
    }
}