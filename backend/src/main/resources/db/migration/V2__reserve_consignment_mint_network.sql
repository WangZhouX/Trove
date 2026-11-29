-- 在首次返回授权交易之前固定网络，避免同一实物在不同集群被重复铸造。
-- Bind the network before returning the first authorized mint so a physical item cannot be minted across clusters.
ALTER TABLE consignment
    ADD COLUMN IF NOT EXISTS mint_network varchar(8) CHECK (mint_network IN ('localnet', 'devnet'));

COMMENT ON COLUMN consignment.mint_network IS
    '首次准备 NFT 铸造交易时保留的 Solana 网络，尚未准备时为空。 / Solana network reserved when the first NFT mint transaction is prepared, null before preparation.';

-- 兼容已有最终确认投影。 / Preserve the network of any existing finalized mint projection.
UPDATE consignment AS c
SET mint_network = a.network
FROM custody_item AS i
JOIN chain_asset AS a ON a.item_id = i.item_id
WHERE c.consignment_id = i.consignment_id
    AND c.status = 'MINTED'
    AND c.mint_network IS NULL;
