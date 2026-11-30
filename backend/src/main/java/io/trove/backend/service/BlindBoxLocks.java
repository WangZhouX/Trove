package io.trove.backend.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.UUID;

/**
 * 把同一盲盒批次或实物身份的写操作串行化，锁随数据库事务自动释放。
 * Serializes writes for the same blind-box batch or physical identity and releases locks with the database transaction.
 */
@Component
public class BlindBoxLocks {

    /** 按当前事务连接执行 PostgreSQL 协调锁。 / Executes PostgreSQL coordination locks on the current transaction connection. */
    private final JdbcTemplate jdbc;

    /**
     * 注入与 MyBatis-Plus 共用数据源的 JDBC 模板。 / Inject the JDBC template sharing the MyBatis-Plus data source.
     *
     * @param jdbc PostgreSQL 数据源的 JDBC 模板 / JDBC template for the PostgreSQL data source
     */
    public BlindBoxLocks(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 在修改奖池、占位或分配前锁定一个批次。 / Lock one batch before changing the pool, reserving capacity, or allocating a prize.
     *
     * @param seriesId 批次 UUID / release batch UUID
     */
    public void lockSeries(UUID seriesId) {
        lock("trove:blind-box:series:" + seriesId);
    }

    /**
     * 在寄存或奖品入库前锁定同一规范化实物身份。 / Lock the same normalized physical identity before consignment or prize intake.
     *
     * @param identity 经统一规则规范化的实物键 / canonical physical identity key
     */
    public void lockPhysicalIdentity(String identity) {
        lock("trove:custody:identity:" + identity);
    }

    /**
     * 在核对下单重试前锁定会话与请求号组合。 / Lock the session and request identity before checking checkout retries.
     *
     * @param network 会话网络 / session network
     * @param wallet 已登录买家钱包 / authenticated buyer wallet
     * @param requestId 客户端生成的幂等 UUID / client-generated idempotency UUID
     */
    public void lockOrderRequest(String network, String wallet, UUID requestId) {
        lock("trove:blind-box:request:" + network + ":" + wallet + ":" + requestId);
    }

    /**
     * 在当前事务获取按业务键派生的 PostgreSQL 排他锁。 / Acquire a PostgreSQL advisory lock for the business key in the current transaction.
     *
     * @param key 带业务前缀的稳定锁键 / stable lock key with a business namespace
     */
    private void lock(String key) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Blind box and custody locks require an active transaction");
        }
        // 领域查询继续用 Lambda。JDBC 这里只调用事务级协调函数。 / Domain reads use Lambda queries. JDBC only calls the transaction coordination function here.
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", (row, index) -> Boolean.TRUE, key);
    }
}
