package io.trove.backend.advice;

import io.trove.backend.api.BlindBoxException;
import io.trove.backend.controller.BlindBoxOrdersController;
import io.trove.backend.controller.BlindBoxSeriesController;
import io.trove.backend.controller.WarehouseBlindBoxOrdersController;
import io.trove.backend.controller.WarehouseBlindBoxSeriesController;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/**
 * 将公开盲盒、本人订单和仓库操作的错误转换为统一 JSON。
 * Maps blind-box marketplace, buyer orders and warehouse failures to consistent JSON.
 */
@RestControllerAdvice(assignableTypes = {BlindBoxSeriesController.class, BlindBoxOrdersController.class,
        WarehouseBlindBoxSeriesController.class, WarehouseBlindBoxOrdersController.class})
public class BlindBoxErrorAdvice {

    /**
     * 返回受控的业务错误。 / Return a controlled business failure.
     *
     * @param failure 服务层生成的盲盒业务错误 / blind-box failure from the service
     * @return 状态码及公开响应 / HTTP status and public body
     */
    @ExceptionHandler(BlindBoxException.class)
    public ResponseEntity<BlindBoxException.Response> businessFailure(BlindBoxException failure) {
        return ResponseEntity.status(failure.status()).cacheControl(CacheControl.noStore()).body(failure.response());
    }

    /**
     * 把 UUID、分页或 JSON 输入绑定错误统一为 400。 / Convert UUID, pagination or JSON binding failures to 400.
     *
     * @return 稳定的请求格式错误 / stable bad-request response
     */
    @ExceptionHandler({HttpMessageNotReadableException.class, MissingServletRequestParameterException.class,
            MethodArgumentTypeMismatchException.class, MethodArgumentNotValidException.class,
            HandlerMethodValidationException.class})
    public ResponseEntity<BlindBoxException.Response> invalidRequest() {
        return businessFailure(new BlindBoxException(HttpStatus.BAD_REQUEST, "BLIND_BOX_INVALID_REQUEST", "盲盒请求参数不正确。"));
    }
}
