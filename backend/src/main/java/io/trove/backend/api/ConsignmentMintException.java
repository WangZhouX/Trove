package io.trove.backend.api;

import org.springframework.http.HttpStatus;

/** 铸造业务失败及可安全展示给库管员的提示。 / Mint workflow failures with feedback suitable for warehouse operators. */
public final class ConsignmentMintException extends RuntimeException {

    /** 错误类型用于选取 HTTP 状态和页面提示。 / Error type determines the HTTP status and client message. */
    private final Error error;

    /**
     * 以稳定的错误类型创建异常。 / Creates an exception with a stable error type.
     *
     * @param error 铸造错误类型 / mint error type
     */
    public ConsignmentMintException(Error error) {
        this(error, null);
    }

    /**
     * 保留底层异常，HTTP 只暴露错误类型的固定提示。 / Retains the underlying cause while exposing only fixed client feedback.
     *
     * @param error 铸造错误类型 / mint error type
     * @param cause 底层失败或空值 / underlying failure or null
     */
    public ConsignmentMintException(Error error, Throwable cause) {
        super(error.message, cause);
        this.error = error;
    }

    /** @return 错误类型对应的 HTTP 状态 / HTTP status corresponding to the failure */
    public HttpStatus status() {
        return error.status;
    }

    /** @return 页面可读的稳定错误应答 / stable error response for the client */
    public Response response() {
        return new Response(error.name(), error.message);
    }

    /** 铸造接口的错误码、HTTP 状态与提示。 / Error codes, HTTP status and feedback for the mint API. */
    public enum Error {
        INVALID_MINT_REQUEST(HttpStatus.BAD_REQUEST, "寄存单编号或 Solana 交易签名格式不正确。"),
        MINT_CONSIGNMENT_NOT_FOUND(HttpStatus.NOT_FOUND, "未找到该寄存单。"),
        MINT_STATUS_CONFLICT(HttpStatus.CONFLICT, "当前寄存状态无法铸造 NFT，请刷新寄存详情后重试。"),
        MINT_NETWORK_CONFLICT(HttpStatus.CONFLICT, "寄存单已绑定其他 Solana 网络，请切到对应网络后重试。"),
        MINT_ALREADY_ON_CHAIN(HttpStatus.CONFLICT, "已找到链上铸造记录，请同步铸造结果。"),
        MINT_TRANSACTION_FAILED(HttpStatus.UNPROCESSABLE_CONTENT, "链上铸造交易执行失败。"),
        MINT_TRANSACTION_MISMATCH(HttpStatus.UNPROCESSABLE_CONTENT, "链上交易与当前寄存单的实物或接收钱包不匹配。"),
        MINT_CHAIN_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "当前网络的 NFT 铸造服务暂不可用，请稍后重试。");

        /** 对应的 HTTP 状态。 / Corresponding HTTP status. */
        private final HttpStatus status;
        /** 可直接展示给库管员的中文提示。 / Chinese feedback safe to display to warehouse operators. */
        private final String message;

        /**
         * 定义错误状态和提示。 / Defines the error status and feedback.
         *
         * @param status 对应的 HTTP 状态 / corresponding HTTP status
         * @param message 固定的客户端提示 / fixed client feedback
         */
        Error(HttpStatus status, String message) {
            this.status = status;
            this.message = message;
        }
    }

    /**
     * 标准的铸造错误正文。 / Standard mint error response body.
     *
     * @param code 前端可判断的稳定错误码 / stable error code used by the client
     * @param message 可展示的固定提示 / fixed feedback suitable for display
     */
    public record Response(String code, String message) {
    }
}
