package io.trove.backend.advice;

import io.trove.backend.api.RedemptionDraftCreationException;
import io.trove.backend.api.RedemptionExecutionException;
import io.trove.backend.controller.RedemptionExecutionController;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/**
 * 兑换执行阶段的 HTTP 错误映射与输入脱敏。
 * Maps redemption execution failures to HTTP and sanitizes input.
 */
@RestControllerAdvice(assignableTypes = RedemptionExecutionController.class)
public class RedemptionExecutionErrorAdvice {

    /**
     * 返回可识别的业务失败，避免浏览器缓存错误详情。
     * Returns recognizable failure codes and keeps responses out of browser caches.
     *
     * @param exception 兑换执行错误 / redemption execution error
     * @return 状态码和稳定提示 / status code and stable feedback
     */
    @ExceptionHandler(RedemptionExecutionException.class)
    public ResponseEntity<RedemptionDraftCreationException.Response> businessFailure(RedemptionExecutionException exception) {
        return ResponseEntity.status(exception.status()).cacheControl(CacheControl.noStore()).body(exception.response());
    }

    /**
     * 把 UUID 或 JSON 解析错误转成固定文案。
     * Converts invalid UUID or JSON errors to fixed feedback.
     *
     * @return 隐藏原始字段的 400 错误 / 400 error without original values
     */
    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<RedemptionDraftCreationException.Response> malformed() {
        return businessFailure(new RedemptionExecutionException(RedemptionExecutionException.Error.INVALID_REQUEST));
    }
}