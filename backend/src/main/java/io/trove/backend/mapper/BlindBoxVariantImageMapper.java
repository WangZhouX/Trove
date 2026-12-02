package io.trove.backend.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import io.trove.backend.entity.BlindBoxVariantImageDO;
import org.apache.ibatis.annotations.Mapper;

/** 款式图片的专用 Mapper。 / Dedicated mapper for variant images. */
@Mapper
public interface BlindBoxVariantImageMapper extends BaseMapper<BlindBoxVariantImageDO> {
}
