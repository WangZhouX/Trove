package io.trove.backend.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import io.trove.backend.entity.BlindBoxOpeningDO;
import org.apache.ibatis.annotations.Mapper;

/**
 * 为 {@code blind_box_opening} 提供 MyBatis-Plus 持久化和 Lambda 查询。
 * Provides MyBatis-Plus persistence and Lambda queries for {@code blind_box_opening}.
 */
@Mapper
public interface BlindBoxOpeningMapper extends BaseMapper<BlindBoxOpeningDO> {
}
