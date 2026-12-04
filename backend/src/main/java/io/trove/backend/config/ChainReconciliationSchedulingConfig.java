package io.trove.backend.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * 启用兑换和盲盒的定时链上对账。
 * Enables scheduled chain reconciliation for redemptions and blind boxes.
 */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
class ChainReconciliationSchedulingConfig {
}
