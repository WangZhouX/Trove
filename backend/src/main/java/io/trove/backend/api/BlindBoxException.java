package io.trove.backend.api;

import org.springframework.http.HttpStatus;

/**
 * 盲盒接口可公开展示的状态、错误码和提示。
 * HTTP status, stable code, and client-safe feedback for the blind-box API.
 */
public final class BlindBoxException extends RuntimeException {

    /** 拟返回给客户端的 HTTP 状态。 / HTTP status exposed to the client. */
    private final HttpStatus status;
    /** 页面可识别的稳定业务错误码。 / Stable business code understood by the UI. */
    private final String code;

    /**
     * 保存可安全展示给调用者的业务异常。 / Create a business failure that can be safely exposed to the caller.
     *
     * @param status 对应 HTTP 状态 / mapped HTTP status
     * @param code 稳定业务错误码 / stable business error code
     * @param message 用户可见的中文提示 / client-safe Chinese message
     */
    public BlindBoxException(HttpStatus status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    /** @return 对应 HTTP 状态 / mapped HTTP status */
    public HttpStatus status() {
        return status;
    }

    /** @return 对应公开错误体 / public error body */
    public Response response() {
        return new Response(code, getMessage());
    }

    /**
     * 盲盒接口的错误响应。 / Error response for blind-box endpoints.
     *
     * @param code 页面可识别的稳定错误码 / stable code for the interface
     * @param message 可直接展示给用户的提示 / user-facing feedback
     */
    public record Response(String code, String message) {
    }
}
