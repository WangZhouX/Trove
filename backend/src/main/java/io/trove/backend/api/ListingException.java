package io.trove.backend.api;

import org.springframework.http.HttpStatus;

/** 挂售确认的稳定业务错误。 / Stable business errors for listing confirmation. */
public final class ListingException extends RuntimeException {

    /** 选择公开错误码、状态和提示的错误类型。 / Error type defining the public code, status and message. */
    private final Error error;

    /**
     * 以预先定义的挂售错误创建异常。 / Creates an exception with a predefined listing error.
     *
     * @param error 挂售错误类型 / listing error type
     */
    public ListingException(Error error) {
        this(error, null);
    }

    /**
     * 保留诊断原因，接口只返回预先定义的信息。 / Retains the diagnostic cause while exposing only predefined information.
     *
     * @param error 挂售错误类型 / listing error type
     * @param cause 内部原因，不可用时为空 / internal cause, null when unavailable
     */
    public ListingException(Error error, Throwable cause) {
        super(error.message, cause);
        this.error = error;
    }

    /** @return 用于流程判断的错误类型 / error type for workflow decisions */
    public Error error() {
        return error;
    }

    /** @return 与错误类型匹配的 HTTP 状态 / HTTP status associated with the error type */
    public HttpStatus status() {
        return error.status;
    }

    /** @return 可在界面展示的固定应答 / fixed error response suitable for the client */
    public Response response() {
        return new Response(error.name(), error.message);
    }

    /** 挂售错误的状态与用户提示。 / Status and user-facing feedback for each listing error. */
    public enum Error {
        INVALID_LISTING_REQUEST(HttpStatus.BAD_REQUEST, "请核对藏品、挂单编号、网络、操作和 Solana 交易签名。"),
        LISTING_ASSET_NOT_FOUND(HttpStatus.NOT_FOUND, "当前网络中没有找到该藏品的链上登记。"),
        LISTING_TRANSACTION_FAILED(HttpStatus.UNPROCESSABLE_CONTENT, "链上交易执行失败，请核对最新报价、钱包余额和交易回执。"),
        LISTING_TRANSACTION_MISMATCH(HttpStatus.UNPROCESSABLE_CONTENT, "链上挂单与当前藏品、钱包或交易签名不匹配。"),
        LISTING_INDEX_CONFLICT(HttpStatus.CONFLICT, "挂单与当前已同步的记录冲突，请刷新收藏后重试。"),
        LISTING_CHAIN_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "暂时无法核对链上挂单，请稍后查询确认。");

        /** 对应的 HTTP 状态。 / Associated HTTP status. */
        private final HttpStatus status;
        /** 可以公开展示的固定提示。 / Fixed message suitable for public display. */
        private final String message;

        /**
         * 定义错误的 HTTP 表示。 / Defines an HTTP representation of the error.
         *
         * @param status 配套 HTTP 状态 / associated HTTP status
         * @param message 页面提示 / client message
         */
        Error(HttpStatus status, String message) {
            this.status = status;
            this.message = message;
        }
    }

    /**
     * 标准挂售错误响应。 / Standard listing error response.
     *
     * @param code 前端程序判断使用的稳定标识 / stable code used for client decisions
     * @param message 页面可展示的错误提示 / UI-safe message
     */
    public record Response(String code, String message) {
    }
}
