package io.trove.backend.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * 启用盲盒链上对账任务。任务在网关可用时才读取链上状态。
 * Enables blind-box reconciliation. The task reads chain state only when a gateway is available.
 */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
class BlindBoxSchedulingConfig {
}
