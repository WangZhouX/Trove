package io.trove.backend.advice;

import io.trove.backend.api.ConsignmentMintException;
import io.trove.backend.controller.WarehouseConsignmentMintController;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/** 将仓库铸造接口的失败转换为稳定的 HTTP 反馈。 / Maps warehouse mint failures to stable HTTP feedback. */
@RestControllerAdvice(assignableTypes = WarehouseConsignmentMintController.class)
public class ConsignmentMintErrorAdvice {

    /**
     * 输出与业务错误类型对应的状态与提示。 / Returns the status and feedback associated with the business error.
     *
     * @param exception 铸造业务失败 / mint workflow failure
     * @return 禁止缓存的安全错误反馈 / non-cacheable error feedback
     */
    @ExceptionHandler(ConsignmentMintException.class)
    public ResponseEntity<ConsignmentMintException.Response> businessError(ConsignmentMintException exception) {
        return ResponseEntity.status(exception.status()).cacheControl(CacheControl.noStore()).body(exception.response());
    }

    /**
     * 将无法解码的请求体或寄存单编号作为格式错误处理。 / Treats malformed JSON or consignment IDs as invalid requests.
     *
     * @return 禁止缓存的格式错误回应 / non-cacheable malformed-request response
     */
    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<ConsignmentMintException.Response> malformedRequest() {
        return businessError(new ConsignmentMintException(ConsignmentMintException.Error.INVALID_MINT_REQUEST));
    }
}
