package io.trove.backend.utils;

import java.text.Normalizer;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 为普通寄存和盲盒入库生成共用的实物判重键。
 * Builds the physical identity key shared by consignment and blind-box intake.
 */
public final class PhysicalIdentityUtil {

    /** 实物所支持的鉴定证书和单件序列号。 / Supported grading certificates and item serials. */
    private static final Set<String> IDENTITY_KINDS = Set.of("GRADING_CERTIFICATE", "ITEM_SERIAL");

    /** 将 Unicode 空白段折叠为一个空格。 / Collapses runs of Unicode whitespace. */
    private static final Pattern WHITESPACE = Pattern.compile("\\s+", Pattern.UNICODE_CHARACTER_CLASS);

    /** 数据库原始字段和组合键允许的最大字符数。 / Maximum input and key lengths allowed by the database. */
    private static final int MAX_ISSUER_LENGTH = 100;
    private static final int MAX_NUMBER_LENGTH = 120;
    private static final int MAX_KEY_LENGTH = 280;

    /** 工具类无需实例化。 / Utility class with no instances. */
    private PhysicalIdentityUtil() {
    }

    /**
     * 按既有数据库规则生成实物唯一键，保留标点和前导零。
     * Builds the existing database identity format, retaining punctuation and leading zeros.
     *
     * @param kind 实物凭据类型 / physical identity document type
     * @param issuer 签发机构或厂商 / certificate issuer or manufacturer
     * @param number 凭据编号 / certificate or serial number
     * @return 与普通寄存历史记录兼容的规范化键 / canonical key compatible with historical consignment rows
     * @throws IllegalArgumentException 凭据类型、来源、编号或组合长度无效 / if input values or the resulting key are invalid
     */
    public static String canonical(String kind, String issuer, String number) {
        String canonicalKind = kind == null ? "" : kind.strip().toUpperCase(Locale.ROOT);
        if (!IDENTITY_KINDS.contains(canonicalKind)) {
            throw new IllegalArgumentException("凭据类型无效。");
        }
        String canonicalIssuer = normalizePart(issuer, MAX_ISSUER_LENGTH);
        String canonicalNumber = normalizePart(number, MAX_NUMBER_LENGTH);

        // 保留历史键格式，以机构的 UTF-16 长度区分含冒号的机构与编号。
        // Keep the historical format with the issuer's UTF-16 length to disambiguate embedded colons.
        String key = "%s:%d:%s:%s".formatted(canonicalKind, canonicalIssuer.length(), canonicalIssuer, canonicalNumber);
        if (key.codePointCount(0, key.length()) > MAX_KEY_LENGTH) {
            throw new IllegalArgumentException("规范化后的实物编号过长。");
        }
        return key;
    }

    /**
     * 校验 PostgreSQL 文本长度和字符，再统一 Unicode、大小写及空白。
     * Validates PostgreSQL text length and characters before normalizing Unicode, case and whitespace.
     *
     * @param value 机构或编号的申报值 / submitted issuer or number
     * @param maxLength 数据库字段的 Unicode 字符上限 / field limit in Unicode code points
     * @return 用于组合键的规范化组件 / normalized component of the identity key
     * @throws IllegalArgumentException 组件为空、过长或含无效字符 / if the component is empty, too long or contains invalid characters
     */
    private static String normalizePart(String value, int maxLength) {
        if (value == null) {
            throw new IllegalArgumentException("签发机构或厂商及证书或序列号不能为空。");
        }
        String stripped = value.strip();
        if (stripped.codePointCount(0, stripped.length()) > maxLength
                || stripped.codePoints().anyMatch(point -> point == 0
                || (point >= Character.MIN_SURROGATE && point <= Character.MAX_SURROGATE))) {
            throw new IllegalArgumentException("签发机构或厂商及证书或序列号长度或字符无效。");
        }
        String normalized = Normalizer.normalize(stripped, Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
        String canonical = WHITESPACE.matcher(normalized).replaceAll(" ").strip();
        if (canonical.isEmpty()) {
            throw new IllegalArgumentException("签发机构或厂商及证书或序列号不能为空。");
        }
        return canonical;
    }
}
