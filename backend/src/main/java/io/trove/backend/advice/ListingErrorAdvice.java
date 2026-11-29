package io.trove.backend.advice;

import io.trove.backend.api.ListingException;
import io.trove.backend.controller.ListingConfirmationController;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/** 为挂售确认提供稳定错误反馈。 / Provides stable error feedback for listing confirmation. */
@RestControllerAdvice(assignableTypes = ListingConfirmationController.class)
public class ListingErrorAdvice {

    /**
     * 按挂售错误类型输出不应缓存的公开响应。 / Produces a noncacheable response for the listing error type.
     *
     * @param exception 挂售业务失败 / listing business error
     * @return 带状态和提示的响应 / response with status and feedback
     */
    @ExceptionHandler(ListingException.class)
    public ResponseEntity<ListingException.Response> businessError(ListingException exception) {
        return ResponseEntity.status(exception.status()).cacheControl(CacheControl.noStore()).body(exception.response());
    }

    /**
     * 将不合法的实物 UUID 或正文定义为请求格式错误。 / Treats malformed physical item UUIDs or request bodies as invalid input.
     *
     * @return 禁止缓存的请求格式错误 / noncacheable malformed input response
     */
    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<ListingException.Response> malformedRequest() {
        return businessError(new ListingException(ListingException.Error.INVALID_LISTING_REQUEST));
    }
}
