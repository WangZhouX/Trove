-- Trove 盲盒后端 PostgreSQL 设计增量。在已经加载 schema.sql 的隔离数据库内按单事务验证。
-- Trove blind-box PostgreSQL design delta. Validate it in one transaction on an isolated database initialized with schema.sql.

-- 先补齐历史实物的来源和品类，再收紧约束。 / Backfill the origin and category of existing custody items before enforcing the new constraints.
ALTER TABLE custody_item
    ADD COLUMN origin_type varchar(16),
    ADD COLUMN category varchar(16);

UPDATE custody_item AS item
SET origin_type = 'CONSIGNMENT',
    category = origin.category
FROM consignment AS origin
WHERE origin.consignment_id = item.consignment_id;

ALTER TABLE custody_item
    ALTER COLUMN origin_type SET NOT NULL,
    ALTER COLUMN category SET NOT NULL,
    ALTER COLUMN consignment_id DROP NOT NULL,
    ADD CONSTRAINT ck_custody_item_origin_consignment CHECK (
        (origin_type = 'CONSIGNMENT' AND consignment_id IS NOT NULL)
        OR (origin_type = 'BLIND_BOX' AND consignment_id IS NULL)
    ),
    ADD CONSTRAINT ck_custody_item_category CHECK (category IN ('CARD', 'TOY'));

-- 保留寄存复合外键和实物全局唯一键。统一实物标识的跨表并发检查由 Service 在事务中执行。
-- Retain the composite consignment foreign key and globally unique physical identity. The service serializes cross-table identity checks in a transaction.
COMMENT ON TABLE custody_item IS '验收入库后的实物档案，涵盖用户寄存和仓库盲盒奖品。 / Accepted physical inventory for user consignments and warehouse blind-box prizes.';
COMMENT ON COLUMN custody_item.consignment_id IS '用户寄存来源的已验收寄存单 UUID，仓库自有盲盒奖品为空。 / Accepted consignment UUID for user consignments, null for warehouse-owned blind-box prizes.';
COMMENT ON COLUMN custody_item.physical_identity IS '已验真且全局唯一的规范化实物标识，寄存来源与寄存单一致，出库后永久保留。 / Verified, globally unique normalized physical identity, matching the consignment identity when present and retained after warehouse release.';
COMMENT ON COLUMN custody_item.origin_type IS '实物来源，CONSIGNMENT 为用户寄存，BLIND_BOX 为仓库自有盲盒奖品。 / Custody origin: CONSIGNMENT for user consignments and BLIND_BOX for warehouse-owned prizes.';
COMMENT ON COLUMN custody_item.category IS '实物品类，CARD 为卡牌，TOY 为潮玩。 / Physical item category: CARD for a collectible card and TOY for an art toy.';

CREATE TABLE blind_box_series (
    series_id uuid PRIMARY KEY,
    network varchar(8) NOT NULL CHECK (network IN ('localnet', 'devnet')),
    title varchar(120) NOT NULL CHECK (length(btrim(title)) > 0),
    description varchar(500) CHECK (length(btrim(description)) > 0),
    public_cover_uri varchar(1024) CHECK (length(btrim(public_cover_uri)) > 0),
    price_lamports numeric(20, 0) NOT NULL CHECK (price_lamports BETWEEN 1 AND 18446744073709551615),
    treasury_wallet varchar(44) COLLATE "C" NOT NULL CHECK (treasury_wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
    status varchar(24) NOT NULL DEFAULT 'DRAFT',
    initial_total integer CHECK (initial_total > 0),
    created_by_wallet varchar(44) COLLATE "C" NOT NULL REFERENCES wallet_account (wallet_address),
    published_by_wallet varchar(44) COLLATE "C" REFERENCES wallet_account (wallet_address),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    published_at timestamptz,
    paused_at timestamptz,
    UNIQUE (series_id, network),
    CONSTRAINT ck_blind_box_series_status CHECK (
        (status = 'DRAFT' AND initial_total IS NULL AND published_by_wallet IS NULL
            AND published_at IS NULL AND paused_at IS NULL)
        OR (status IN ('PUBLISHED', 'PAUSED') AND initial_total IS NOT NULL
            AND published_by_wallet IS NOT NULL AND published_at IS NOT NULL
            AND (paused_at IS NOT NULL) = (status = 'PAUSED'))
    ),
    CONSTRAINT ck_blind_box_series_timestamps CHECK (
        updated_at >= created_at
        AND (published_at IS NULL OR published_at BETWEEN created_at AND updated_at)
        AND (paused_at IS NULL OR paused_at BETWEEN published_at AND updated_at)
    )
);

-- 按网络列出已发布或暂停的系列。 / List published and paused series by network.
CREATE INDEX ix_blind_box_series_public
    ON blind_box_series (network, published_at DESC, series_id)
    WHERE status IN ('PUBLISHED', 'PAUSED');

COMMENT ON TABLE blind_box_series IS '统一售价、同一网络发售的盲盒批次及其发布信息。 / Blind-box release batch with a single price, network, and publication record.';
COMMENT ON COLUMN blind_box_series.series_id IS '后端生成的批次 UUID。 / Server-generated release batch UUID.';
COMMENT ON COLUMN blind_box_series.network IS '付款和 NFT 发放共用的 Solana 网络。 / Solana network for both payment and NFT delivery.';
COMMENT ON COLUMN blind_box_series.title IS '面向买家展示的系列标题。 / Series title displayed to buyers.';
COMMENT ON COLUMN blind_box_series.description IS '面向买家的系列简介，空值表示没有简介。 / Public series description, null when omitted.';
COMMENT ON COLUMN blind_box_series.public_cover_uri IS '审核通过的公开封面 URI，空值表示没有公开封面。 / Approved public cover URI, null when no cover is available.';
COMMENT ON COLUMN blind_box_series.price_lamports IS '每盒以 lamports 计的正数售价，1 SOL 等于 1,000,000,000 lamports，发布后冻结。 / Positive price per box in lamports, where 1 SOL equals 1,000,000,000 lamports, frozen on publication.';
COMMENT ON COLUMN blind_box_series.treasury_wallet IS '接收付款的 Solana Base58 钱包地址，来自服务端配置并随发布冻结。 / Base58 Solana payment recipient from server configuration, frozen on publication.';
COMMENT ON COLUMN blind_box_series.status IS '批次运营状态，DRAFT 为草稿，PUBLISHED 为发售，PAUSED 为暂停接新单。 / Lifecycle status: DRAFT, PUBLISHED for release, or PAUSED for suspended new orders.';
COMMENT ON COLUMN blind_box_series.initial_total IS '发布时入池实物总件数，作为初始概率分母，草稿为空。 / Physical item count at publication used as the denominator for initial odds, null in a draft.';
COMMENT ON COLUMN blind_box_series.created_by_wallet IS '创建该草稿的库管员钱包地址。 / Wallet of the warehouse operator who created the draft.';
COMMENT ON COLUMN blind_box_series.published_by_wallet IS '确认发布的库管员钱包地址，草稿为空。 / Wallet of the warehouse operator who confirmed publication, null in a draft.';
COMMENT ON COLUMN blind_box_series.created_at IS '批次记录创建时间。 / Time the release record was created.';
COMMENT ON COLUMN blind_box_series.updated_at IS '批次记录最近一次更新时间。 / Time of the latest release record update.';
COMMENT ON COLUMN blind_box_series.published_at IS '首次确认发布的时间，草稿为空。 / First confirmed publication time, null in a draft.';
COMMENT ON COLUMN blind_box_series.paused_at IS '本次暂停发售的时间，当前未暂停时为空。 / Time of the current sales pause, null when not paused.';

CREATE TABLE blind_box_variant (
    variant_id uuid PRIMARY KEY,
    series_id uuid NOT NULL REFERENCES blind_box_series (series_id),
    title varchar(120) NOT NULL CHECK (length(btrim(title)) > 0),
    public_image_uri varchar(1024) CHECK (length(btrim(public_image_uri)) > 0),
    rarity varchar(16) NOT NULL CHECK (rarity IN ('STANDARD', 'RARE', 'SECRET')),
    initial_quantity integer CHECK (initial_quantity > 0),
    display_order integer NOT NULL DEFAULT 0 CHECK (display_order >= 0),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP CHECK (updated_at >= created_at),
    UNIQUE (series_id, variant_id),
    UNIQUE (series_id, title)
);

-- 按配置顺序读取款式。 / Read variants in their configured display order.
CREATE INDEX ix_blind_box_variant_display ON blind_box_variant (series_id, display_order, variant_id);

COMMENT ON TABLE blind_box_variant IS '同一盲盒批次的款式、稀有度和发布时冻结的数量。 / Prize variants, rarity tiers, and counts frozen when a blind-box release is published.';
COMMENT ON COLUMN blind_box_variant.variant_id IS '后端生成的款式 UUID。 / Server-generated variant UUID.';
COMMENT ON COLUMN blind_box_variant.series_id IS '款式归属的批次 UUID。 / UUID of the owning release batch.';
COMMENT ON COLUMN blind_box_variant.title IS '实际款式名称，同批次内唯一，隐藏款的买家视图使用隐藏标签。 / Actual variant title, unique in the batch, with a generic label shown to buyers for secret variants.';
COMMENT ON COLUMN blind_box_variant.public_image_uri IS '审核通过的款式图片 URI，空值表示未配置，隐藏款在开盒前保密。 / Approved variant image URI, null if unset and withheld for secret variants before opening.';
COMMENT ON COLUMN blind_box_variant.rarity IS '稀有度标签，STANDARD、RARE、SECRET 分别代表常规款、稀有款、隐藏款。 / Rarity label: STANDARD, RARE, or SECRET.';
COMMENT ON COLUMN blind_box_variant.initial_quantity IS '发布时该款式的实物件数，参与计算初始概率，草稿为空。 / Physical count for the variant at publication, used for initial odds and null in a draft.';
COMMENT ON COLUMN blind_box_variant.display_order IS '同一批次内的非负展示顺序，从 0 开始，按款式 UUID 稳定排序。 / Nonnegative display order starting at zero, with variant UUID as a stable tie-breaker.';
COMMENT ON COLUMN blind_box_variant.created_at IS '款式记录创建时间。 / Time the variant record was created.';
COMMENT ON COLUMN blind_box_variant.updated_at IS '款式记录最近一次更新时间。 / Time of the latest variant record update.';

CREATE TABLE blind_box_inventory (
    inventory_id uuid PRIMARY KEY,
    series_id uuid NOT NULL,
    variant_id uuid NOT NULL,
    item_id uuid NOT NULL UNIQUE REFERENCES custody_item (item_id),
    status varchar(16) NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'ALLOCATED', 'ISSUED')),
    registered_by_wallet varchar(44) COLLATE "C" NOT NULL REFERENCES wallet_account (wallet_address),
    registered_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP CHECK (updated_at >= registered_at),
    UNIQUE (series_id, inventory_id),
    -- 复合键将批次和款式绑定。 / The composite key binds the variant to the same batch.
    FOREIGN KEY (series_id, variant_id) REFERENCES blind_box_variant (series_id, variant_id)
);

-- 查找同批次的候选实物和已分配库存。 / Look up candidates and allocated inventory within a batch.
CREATE INDEX ix_blind_box_inventory_series_status ON blind_box_inventory (series_id, status, inventory_id);

COMMENT ON TABLE blind_box_inventory IS '奖池逐件库存，每行关联一件已验收入库的独立实物。 / Per-unit prize-pool inventory, with each row referencing one independently verified custody item.';
COMMENT ON COLUMN blind_box_inventory.inventory_id IS '后端生成的奖池库存 UUID。 / Server-generated prize inventory UUID.';
COMMENT ON COLUMN blind_box_inventory.series_id IS '实物入池的批次 UUID，与款式归属的批次一致。 / Prize batch UUID, matched to the variant batch by the composite key.';
COMMENT ON COLUMN blind_box_inventory.variant_id IS '实物所属款式 UUID。 / UUID of the variant represented by this physical item.';
COMMENT ON COLUMN blind_box_inventory.item_id IS '在库实物档案 UUID，同一实物只能关联一个奖池库存记录。 / Verified custody item UUID, unique across prize inventory records.';
COMMENT ON COLUMN blind_box_inventory.status IS '奖池分配状态，AVAILABLE 可分配，ALLOCATED 已分配给付款订单，ISSUED 已最终确认发放 NFT。 / Prize allocation state: AVAILABLE, ALLOCATED to a paid order, or ISSUED after NFT delivery is finalized.';
COMMENT ON COLUMN blind_box_inventory.registered_by_wallet IS '登记实物入池的库管员钱包地址。 / Wallet of the warehouse operator who registered this prize.';
COMMENT ON COLUMN blind_box_inventory.registered_at IS '实物登记入池的时间。 / Time the unit was registered in the prize pool.';
COMMENT ON COLUMN blind_box_inventory.updated_at IS '奖池库存最近一次更新时间。 / Time of the latest prize inventory update.';

CREATE TABLE blind_box_order (
    order_id uuid PRIMARY KEY,
    series_id uuid NOT NULL,
    network varchar(8) NOT NULL,
    buyer_wallet varchar(44) COLLATE "C" NOT NULL REFERENCES wallet_account (wallet_address),
    client_request_id uuid NOT NULL,
    price_lamports numeric(20, 0) NOT NULL CHECK (price_lamports BETWEEN 1 AND 18446744073709551615),
    treasury_wallet varchar(44) COLLATE "C" NOT NULL CHECK (treasury_wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
    status varchar(24) NOT NULL DEFAULT 'PENDING_PAYMENT',
    expires_at_slot numeric(20, 0) NOT NULL CHECK (expires_at_slot BETWEEN 0 AND 18446744073709551615),
    payment_receipt_address varchar(44) COLLATE "C" NOT NULL CHECK (payment_receipt_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
    payment_tx_signature varchar(88),
    payment_event_index integer,
    allocated_inventory_id uuid UNIQUE,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    paid_at timestamptz,
    expired_at timestamptz,
    UNIQUE (network, buyer_wallet, client_request_id),
    UNIQUE (network, payment_receipt_address),
    UNIQUE (network, payment_tx_signature, payment_event_index),
    -- 订单网络、分配实物与已核验付款事件通过复合外键绑定。 / Bind the order network, prize batch, and verified payment event using composite keys.
    FOREIGN KEY (series_id, network) REFERENCES blind_box_series (series_id, network),
    FOREIGN KEY (series_id, allocated_inventory_id) REFERENCES blind_box_inventory (series_id, inventory_id),
    FOREIGN KEY (network, payment_tx_signature, payment_event_index) REFERENCES chain_event (network, tx_signature, event_index),
    CONSTRAINT ck_blind_box_order_status CHECK (
        (status IN ('PENDING_PAYMENT', 'EXPIRED') AND paid_at IS NULL
            AND allocated_inventory_id IS NULL AND payment_tx_signature IS NULL AND payment_event_index IS NULL
            AND (expired_at IS NOT NULL) = (status = 'EXPIRED'))
        OR (status = 'PAID' AND paid_at IS NOT NULL AND expired_at IS NULL
            AND allocated_inventory_id IS NOT NULL AND payment_tx_signature IS NOT NULL AND payment_event_index IS NOT NULL)
    ),
    CONSTRAINT ck_blind_box_order_timestamps CHECK (
        updated_at >= created_at
        AND (paid_at IS NULL OR paid_at BETWEEN created_at AND updated_at)
        AND (expired_at IS NULL OR expired_at BETWEEN created_at AND updated_at)
    )
);

-- 分别支持买家查单、库管按批次查单、待支付过期扫描。 / Support buyer history, batch administration, and pending expiration scans.
CREATE INDEX ix_blind_box_order_buyer_history
    ON blind_box_order (network, buyer_wallet, created_at DESC, order_id);
CREATE INDEX ix_blind_box_order_series_history
    ON blind_box_order (series_id, created_at DESC, order_id);
CREATE INDEX ix_blind_box_order_pending_expiry
    ON blind_box_order (network, expires_at_slot, order_id) WHERE status = 'PENDING_PAYMENT';

COMMENT ON TABLE blind_box_order IS '每行对应一盒订单，记录库存占位、固定报价、最终付款凭证和分配的唯一实物。 / One row per box order, recording the capacity hold, fixed quote, finalized payment proof, and single allocated unit.';
COMMENT ON COLUMN blind_box_order.order_id IS '后端生成的订单 UUID，也是派生单次付款凭证地址的业务标识。 / Server-generated order UUID used to derive the single-payment receipt address.';
COMMENT ON COLUMN blind_box_order.series_id IS '购买的盲盒批次 UUID。 / UUID of the purchased blind-box batch.';
COMMENT ON COLUMN blind_box_order.network IS '订单付款和 NFT 发放的 Solana 网络，与批次网络一致。 / Solana network for payment and NFT delivery, matching the release network.';
COMMENT ON COLUMN blind_box_order.buyer_wallet IS '提交订单的已认证钱包地址，也是领取 NFT 的钱包。 / Authenticated ordering wallet and NFT recipient.';
COMMENT ON COLUMN blind_box_order.client_request_id IS '客户端生成的幂等请求 UUID，在网络和买家钱包范围内唯一。 / Client-generated idempotency UUID unique within a network and buyer wallet.';
COMMENT ON COLUMN blind_box_order.price_lamports IS '下单时锁定的单盒价格，单位为 lamports。 / Price for one box fixed when the order is created, in lamports.';
COMMENT ON COLUMN blind_box_order.treasury_wallet IS '下单时固定的收款钱包 Base58 地址。 / Base58 recipient wallet fixed at order creation.';
COMMENT ON COLUMN blind_box_order.status IS '付款状态，PENDING_PAYMENT 占可售名额，PAID 已最终确认付款并分配实物，EXPIRED 已释放占位。 / Payment state: PENDING_PAYMENT holds capacity, PAID has finalized payment and a prize, and EXPIRED has released the hold.';
COMMENT ON COLUMN blind_box_order.expires_at_slot IS 'Anchor 付款授权的截止 Solana 槽编号，付款指令仅接受不晚于此槽的授权。 / Last Solana slot at which the Anchor payment authorization is valid.';
COMMENT ON COLUMN blind_box_order.payment_receipt_address IS '按订单和链上程序派生的付款凭证 PDA 地址，创建订单时记录。 / Order-specific payment receipt PDA derived using the on-chain program and recorded at order creation.';
COMMENT ON COLUMN blind_box_order.payment_tx_signature IS '经核验的最终付款交易签名，付款未确认时为空。 / Verified finalized payment transaction signature, null without finalized payment.';
COMMENT ON COLUMN blind_box_order.payment_event_index IS '最终付款交易中的事件序号，从 0 开始，付款未确认时为空。 / Zero-based event ordinal within the finalized payment transaction, null without finalized payment.';
COMMENT ON COLUMN blind_box_order.allocated_inventory_id IS '付款最终确认后分配的同批次唯一实物库存 UUID，付款未确认时为空。 / Unique same-batch inventory UUID assigned after payment finality, null without finalized payment.';
COMMENT ON COLUMN blind_box_order.created_at IS '下单占位和固定报价的时间。 / Time the order reserved capacity and fixed its quote.';
COMMENT ON COLUMN blind_box_order.updated_at IS '订单最近一次更新时间。 / Time of the latest order update.';
COMMENT ON COLUMN blind_box_order.paid_at IS '后端记录最终付款并分配实物的时间，付款未确认时为空。 / Time the backend recorded finalized payment and allocated a prize, null without finalized payment.';
COMMENT ON COLUMN blind_box_order.expired_at IS '核对链上凭证未创建后释放占位的时间，非过期订单为空。 / Time the hold was released after verifying the absence of a payment receipt, null for orders that did not expire.';

CREATE TABLE blind_box_opening (
    order_id uuid PRIMARY KEY REFERENCES blind_box_order (order_id),
    status varchar(16) NOT NULL DEFAULT 'MINT_PENDING',
    expected_mint_address varchar(44) COLLATE "C" NOT NULL CHECK (expected_mint_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
    mint_tx_signature varchar(88) CHECK (mint_tx_signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
    last_error_code varchar(64) CHECK (length(btrim(last_error_code)) > 0),
    opened_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at timestamptz,
    CONSTRAINT ck_blind_box_opening_status CHECK (
        (status = 'MINT_PENDING' AND completed_at IS NULL)
        OR (status = 'COMPLETED' AND completed_at IS NOT NULL
            AND mint_tx_signature IS NOT NULL AND last_error_code IS NULL)
    ),
    CONSTRAINT ck_blind_box_opening_timestamps CHECK (
        updated_at >= opened_at
        AND (completed_at IS NULL OR completed_at BETWEEN opened_at AND updated_at)
    )
);

-- 待铸造订单使用原记录补查与处理。 / Reconcile pending mints against their original opening records.
CREATE INDEX ix_blind_box_opening_mint_pending
    ON blind_box_opening (updated_at, order_id) WHERE status = 'MINT_PENDING';

COMMENT ON TABLE blind_box_opening IS '一单一次的奖品揭晓与 NFT 领取状态，最终 NFT 绑定通过订单实物查 chain_asset。 / One prize reveal and NFT claim per order, with the finalized NFT binding obtained through the order item in chain_asset.';
COMMENT ON COLUMN blind_box_opening.order_id IS '已付款且分配实物的唯一订单 UUID，主键兼外键确保每单最多一次开盒。 / UUID of the paid, allocated order. The shared primary and foreign key allows at most one opening per order.';
COMMENT ON COLUMN blind_box_opening.status IS '领取状态，MINT_PENDING 为已开盒待领取，COMPLETED 为 NFT 已最终确认到账。 / Claim state: MINT_PENDING after reveal and before delivery, or COMPLETED after finalized NFT delivery.';
COMMENT ON COLUMN blind_box_opening.expected_mint_address IS '首次开盒按奖品实物 item_id 派生的预期 Mint 地址，补查和重试沿用此值。 / Expected mint address derived from the physical item ID on first opening and reused for reconciliation and retries.';
COMMENT ON COLUMN blind_box_opening.mint_tx_signature IS '待确认时为已知的最近一次领取交易签名，未提交时为空，完成时为最终确认签名。 / Latest known claim signature while pending, null before submission, and the finalized signature on completion.';
COMMENT ON COLUMN blind_box_opening.last_error_code IS '最近一次可重试失败的内部错误代码，未记录失败或已完成时为空。 / Internal code for the latest retryable failure, null when no failure is recorded or the claim is complete.';
COMMENT ON COLUMN blind_box_opening.opened_at IS '首次揭晓已分配实物的时间。 / Time the assigned prize was first revealed.';
COMMENT ON COLUMN blind_box_opening.updated_at IS '开盒与领奖记录最近一次更新时间。 / Time of the latest opening and claim update.';
COMMENT ON COLUMN blind_box_opening.completed_at IS '后端核对最终铸造并同步实物和 NFT 的时间，领取未完成时为空。 / Time the backend verified finalized minting and synchronized the physical unit and NFT, null while the claim is pending.';

-- 同系列库存占位、分配、概率快照和发放由 Service 在事务内校验。持久化层的状态门槛只约束各领域记录的行结构。
-- The service enforces same-batch capacity holds, allocation, odds snapshots, and delivery in transactions. Database status checks constrain row shape within each domain record.
