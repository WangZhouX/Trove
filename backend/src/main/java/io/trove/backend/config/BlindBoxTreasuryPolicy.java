package io.trove.backend.config;

import io.trove.backend.api.BlindBoxException;
import io.trove.backend.utils.SolanaWalletUtil;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * 根据下单和发售网络解析服务器控制的奖池收款钱包。
 * Resolves the server-controlled prize-pool treasury by checkout and release network.
 */
@Component
public class BlindBoxTreasuryPolicy {

    /** Devnet 发售收款公钥。 / Devnet release treasury public key. */
    private final String devnetWallet;
    /** Localnet 发售收款公钥。 / Localnet release treasury public key. */
    private final String localnetWallet;

    /**
     * 注入各网络公开收款地址。 / Inject the public treasury addresses for the supported networks.
     *
     * @param devnetWallet Devnet 收款公钥 / Devnet treasury public key
     * @param localnetWallet Localnet 收款公钥 / Localnet treasury public key
     */
    public BlindBoxTreasuryPolicy(
            @Value("${trove.blind-box.devnet-treasury-wallet:}") String devnetWallet,
            @Value("${trove.blind-box.localnet-treasury-wallet:}") String localnetWallet) {
        this.devnetWallet = devnetWallet.strip();
        this.localnetWallet = localnetWallet.strip();
    }

    /**
     * 读取并校验仓库创建系列时应冻结的收款钱包。 / Read and validate the treasury captured when warehouse staff create a release.
     *
     * @param network 当前钱包会话网络 / network bound to the current wallet session
     * @return 经格式校验的 32 字节 Solana 公钥 / format-validated 32-byte Solana address
     */
    public String resolve(String network) {
        var wallet = switch (network) {
            case "devnet" -> devnetWallet;
            case "localnet" -> localnetWallet;
            default -> throw new BlindBoxException(HttpStatus.BAD_REQUEST, "BLIND_BOX_INVALID_REQUEST", "暂不支持该网络。");
        };
        if (!SolanaWalletUtil.isAddress(wallet)) {
            throw new BlindBoxException(HttpStatus.SERVICE_UNAVAILABLE, "BLIND_BOX_CHAIN_UNAVAILABLE",
                    "当前网络尚未配置盲盒收款钱包。");
        }
        return wallet;
    }
}
