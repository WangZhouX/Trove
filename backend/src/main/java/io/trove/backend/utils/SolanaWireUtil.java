package io.trove.backend.utils;

import java.io.ByteArrayOutputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.Signature;
import java.security.spec.EdECPrivateKeySpec;
import java.security.spec.NamedParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * 按 Solana 传统交易格式编译消息、派生程序地址并生成部分签名交易。
 * Compiles Solana legacy messages, derives program addresses, and writes partially signed transactions.
 */
public final class SolanaWireUtil {

    // Solana 公钥、区块哈希和 PDA 均占 32 字节。
    // Solana public keys, blockhashes, and PDAs are all 32 bytes.
    private static final int ADDRESS_BYTES = 32;

    // 每个 Ed25519 签名及其空槽均占 64 字节。
    // Each Ed25519 signature and empty signature slot occupies 64 bytes.
    private static final int SIGNATURE_BYTES = 64;

    // 传统交易完整线格式必须适配 Solana 单个数据包。
    // The complete legacy transaction must fit in a single Solana packet.
    private static final int PACKET_BYTES = 1232;

    // 账户索引为单字节，动态数组长度使用 compact-u16。
    // Account indices are bytes and vector lengths use compact-u16.
    private static final int MAX_ACCOUNT_KEYS = 256;
    private static final int MAX_VECTOR_LENGTH = 65535;

    // Base58 不使用容易混淆的 0、O、I 和 l。
    // Base58 omits the ambiguous characters 0, O, I, and l.
    private static final String BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    private static final BigInteger BASE58_RADIX = BigInteger.valueOf(58);

    // PDA 标记和种子限制来自 Solana 的地址派生规则，预留最后一个种子给 bump。
    // The PDA marker and seed limits follow Solana derivation rules, reserving the last seed for the bump.
    private static final byte[] PDA_MARKER = "ProgramDerivedAddress".getBytes(StandardCharsets.UTF_8);
    private static final int MAX_PDA_SEEDS_WITHOUT_BUMP = 15;

    // Ed25519 的域模数 p、曲线常数 d 和用于判断平方剩余的欧拉指数。
    // Ed25519 field modulus p, curve constant d, and Euler exponent for the quadratic residue test.
    private static final BigInteger FIELD_MODULUS = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19));
    private static final BigInteger CURVE_D = BigInteger.valueOf(-121665)
            .multiply(BigInteger.valueOf(121666).modInverse(FIELD_MODULUS)).mod(FIELD_MODULUS);
    private static final BigInteger EULER_EXPONENT = FIELD_MODULUS.subtract(BigInteger.ONE).shiftRight(1);

    // JDK 的 X.509 Ed25519 公钥结构在 32 字节原始公钥前使用固定前缀。
    // The JDK's X.509 Ed25519 key format uses a fixed prefix before the 32-byte raw key.
    private static final byte[] ED25519_PUBLIC_KEY_PREFIX = HexFormat.of().parseHex("302a300506032b6570032100");

    /**
     * 工具类仅提供静态方法。
     * Utility class exposing static methods.
     */
    private SolanaWireUtil() {
    }

    /**
     * 描述一条指令对账户的签名和写入要求。
     * Describes an instruction's signing and write requirements for an account.
     *
     * @param address 账户地址 / Account public key
     * @param signer 是否要求该账户签名 / Whether the account must sign
     * @param writable 是否允许写入该账户 / Whether the account may be written
     */
    public record AccountMeta(String address, boolean signer, boolean writable) {
    }

    /**
     * 待编译的 Solana 指令，保留程序要求的账户顺序。
     * A Solana instruction to compile, preserving the account order required by the program.
     *
     * @param programId 程序地址 / Program public key
     * @param accounts 指令账户 / Instruction accounts
     * @param data 指令数据 / Instruction data
     */
    public record Instruction(String programId, List<AccountMeta> accounts, byte[] data) {

        /**
         * 保留账户列表和指令数据的独立副本。
         * Keeps independent copies of the account list and instruction data.
         */
        public Instruction {
            accounts = List.copyOf(accounts);
            data = data.clone();
        }

        /**
         * 返回指令数据的副本。
         * Returns a copy of the instruction data.
         *
         * @return 独立的指令数据 / Independent copy of the instruction data
         */
        @Override
        public byte[] data() {
            return data.clone();
        }
    }

    /**
     * 将 Base58 地址或区块哈希解码为固定 32 字节。
     * Decodes a Base58 address or blockhash to exactly 32 bytes.
     *
     * @param address 地址或区块哈希 / Address or blockhash
     * @return 原始字节 / Raw bytes
     */
    public static byte[] decodeAddress(String address) {
        if (address == null || address.length() < 32 || address.length() > 44) {
            throw new IllegalArgumentException("Solana address must decode to 32 bytes");
        }
        // 保留 Base58 前导零，再校验原始字节宽度。
        // Preserve leading Base58 zeroes, then verify the raw byte width.
        byte[] decoded = decodeBase58(address);
        if (decoded.length != ADDRESS_BYTES) {
            throw new IllegalArgumentException("Solana address must decode to 32 bytes");
        }
        return decoded;
    }

    /**
     * 解码 Base58，字符 '1' 在开头时对应一个零字节。
     * Decodes Base58, where each leading '1' represents one zero byte.
     *
     * @param text Base58 文本 / Base58 text
     * @return 解码后的字节 / Decoded bytes
     */
    public static byte[] decodeBase58(String text) {
        Objects.requireNonNull(text, "Base58 text is required");
        // 前导 '1' 不参与整数换算，单独计数以保留原始宽度。
        // Leading '1' digits are counted separately to preserve their byte width.
        int leadingZeroes = 0;
        while (leadingZeroes < text.length() && text.charAt(leadingZeroes) == '1') {
            leadingZeroes++;
        }

        // 从左向右累积编码的无符号整数。
        // Accumulate the encoded unsigned integer from left to right.
        BigInteger value = BigInteger.ZERO;
        for (int i = leadingZeroes; i < text.length(); i++) {
            int digit = BASE58_ALPHABET.indexOf(text.charAt(i));
            if (digit < 0) {
                throw new IllegalArgumentException("Invalid Base58 character");
            }
            value = value.multiply(BASE58_RADIX).add(BigInteger.valueOf(digit));
        }

        // BigInteger 可能添加符号位，去掉该字节并补回原有前导零。
        // Strip BigInteger's potential sign byte and restore the original leading zeroes.
        byte[] magnitude = value.toByteArray();
        int start = magnitude[0] == 0 ? 1 : 0;
        byte[] result = new byte[leadingZeroes + magnitude.length - start];
        System.arraycopy(magnitude, start, result, leadingZeroes, magnitude.length - start);
        return result;
    }

    /**
     * 将任意字节编码为 Base58，保留前导零。
     * Encodes bytes as Base58, preserving leading zeroes.
     *
     * @param bytes 原始字节 / Raw bytes
     * @return Base58 文本 / Base58 text
     */
    public static String encodeBase58(byte[] bytes) {
        Objects.requireNonNull(bytes, "Bytes are required");
        // 先逆序写入非零部分的 Base58 数字。
        // Emit the Base58 digits of the nonzero portion in reverse order.
        StringBuilder reversed = new StringBuilder();
        BigInteger value = new BigInteger(1, bytes);
        while (value.signum() > 0) {
            BigInteger[] quotientAndRemainder = value.divideAndRemainder(BASE58_RADIX);
            reversed.append(BASE58_ALPHABET.charAt(quotientAndRemainder[1].intValue()));
            value = quotientAndRemainder[0];
        }
        // 每个前导零字节对应一个 Base58 字符 '1'。
        // Each leading zero byte is represented by one Base58 '1'.
        for (byte element : bytes) {
            if (element != 0) {
                break;
            }
            reversed.append('1');
        }
        return reversed.reverse().toString();
    }

    /**
     * 按参数顺序计算各段字节连接后的 SHA-256。
     * Computes SHA-256 over the concatenated chunks in parameter order.
     *
     * @param chunks 要哈希的字节段 / Byte chunks to hash
     * @return 32 字节摘要 / The 32-byte digest
     */
    public static byte[] sha256(byte[]... chunks) {
        try {
            // 逐段更新哈希，避免分配额外的连接缓冲区。
            // Update the digest chunk by chunk to avoid an intermediate concatenation buffer.
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (byte[] chunk : chunks) {
                digest.update(chunk);
            }
            return digest.digest();
        } catch (GeneralSecurityException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }

    /**
     * 按 Solana 的规范 bump 顺序查找曲线外 PDA。
     * Finds an off-curve PDA using Solana's canonical bump order.
     *
     * @param programId 所属程序地址 / Owning program public key
     * @param seeds 有序的种子，每项最多 32 字节 / Ordered seeds of up to 32 bytes each
     * @return PDA 的 Base58 地址 / The PDA's Base58 address
     */
    public static String findProgramAddress(String programId, byte[]... seeds) {
        if (seeds == null || seeds.length > MAX_PDA_SEEDS_WITHOUT_BUMP) {
            throw new IllegalArgumentException("A PDA permits up to 15 seeds before the bump");
        }
        for (byte[] seed : seeds) {
            if (seed == null || seed.length > ADDRESS_BYTES) {
                throw new IllegalArgumentException("Each PDA seed must be at most 32 bytes");
            }
        }

        // 在原种子后依次追加 bump、程序公钥和 Solana PDA 标记。
        // Append the bump, program public key, and Solana PDA marker after the supplied seeds.
        byte[][] chunks = Arrays.copyOf(seeds, seeds.length + 3);
        byte[] bumpSeed = new byte[1];
        chunks[seeds.length] = bumpSeed;
        chunks[seeds.length + 1] = decodeAddress(programId);
        chunks[seeds.length + 2] = PDA_MARKER;
        for (int bump = 255; bump > 0; bump--) {
            bumpSeed[0] = (byte) bump;
            byte[] candidate = sha256(chunks);
            if (!isEdwardsPoint(candidate)) {
                return encodeBase58(candidate);
            }
        }
        throw new IllegalArgumentException("No viable PDA bump was found");
    }

    /**
     * 编译传统消息，按权限分组去重账户并固定手续费付款人在首位。
     * Compiles a legacy message, deduplicates and partitions accounts by permissions, and places the fee payer first.
     *
     * @param feePayer 手续费付款人 / Fee payer public key
     * @param blockhash 最近区块哈希 / Recent blockhash
     * @param instructions 按执行顺序排列的指令 / Instructions in execution order
     * @return 用于签名的消息字节 / Message bytes to sign
     */
    public static byte[] legacyMessage(String feePayer, String blockhash, List<Instruction> instructions) {
        decodeAddress(feePayer);
        byte[] blockhashBytes = decodeAddress(blockhash);
        if (instructions == null || instructions.isEmpty() || instructions.size() > MAX_VECTOR_LENGTH) {
            throw new IllegalArgumentException("Invalid instruction count");
        }

        // 首次出现顺序在权限相同的账户之间保持稳定，重复账户合并权限。
        // Retain first appearance within a permission group and merge permissions for repeated accounts.
        Map<String, AccountMeta> metas = new LinkedHashMap<>();
        metas.put(feePayer, new AccountMeta(feePayer, true, true));
        for (Instruction instruction : instructions) {
            if (instruction.accounts().size() > MAX_VECTOR_LENGTH || instruction.data.length > PACKET_BYTES) {
                throw new IllegalArgumentException("Instruction exceeds the legacy transaction limits");
            }
            mergeAccount(metas, new AccountMeta(instruction.programId(), false, false));
            for (AccountMeta account : instruction.accounts()) {
                mergeAccount(metas, account);
            }
        }

        // 消息头记录四组权限的边界，索引表用于编译指令。
        // The header records the four permission-group boundaries and indices compile each instruction.
        List<AccountMeta> accounts = new ArrayList<>(metas.values());
        accounts.sort((first, second) -> Integer.compare(permissionOrder(first), permissionOrder(second)));
        int requiredSignatures = 0;
        int readOnlySigners = 0;
        int readOnlyUnsigned = 0;
        for (AccountMeta account : accounts) {
            if (account.signer()) {
                requiredSignatures++;
                if (!account.writable()) {
                    readOnlySigners++;
                }
            } else if (!account.writable()) {
                readOnlyUnsigned++;
            }
        }
        if (requiredSignatures >= 128 || readOnlyUnsigned > 255) {
            throw new IllegalArgumentException("Legacy message header exceeds its account limits");
        }

        // 先计算消息长度，拒绝超过网络包预算的输入后再分配输出。
        // Compute the message length first to reject inputs that exceed the packet budget before allocation.
        int messageLength = 3 + compactLengthSize(accounts.size()) + accounts.size() * ADDRESS_BYTES
                + ADDRESS_BYTES + compactLengthSize(instructions.size());
        for (Instruction instruction : instructions) {
            int accountCount = instruction.accounts().size();
            int dataLength = instruction.data.length;
            messageLength += 1 + compactLengthSize(accountCount) + accountCount
                    + compactLengthSize(dataLength) + dataLength;
            checkPacketLength(requiredSignatures, messageLength);
        }

        // 写入消息头、地址表、区块哈希和各条编译后的指令。
        // Write the message header, address table, blockhash, and each compiled instruction.
        ByteArrayOutputStream message = new ByteArrayOutputStream(messageLength);
        message.write(requiredSignatures);
        message.write(readOnlySigners);
        message.write(readOnlyUnsigned);
        writeCompactLength(message, accounts.size());

        Map<String, Integer> indices = new LinkedHashMap<>();
        for (AccountMeta account : accounts) {
            indices.put(account.address(), indices.size());
            message.writeBytes(decodeAddress(account.address()));
        }
        message.writeBytes(blockhashBytes);
        writeCompactLength(message, instructions.size());
        for (Instruction instruction : instructions) {
            message.write(indices.get(instruction.programId()));
            writeCompactLength(message, instruction.accounts().size());
            for (AccountMeta account : instruction.accounts()) {
                message.write(indices.get(account.address()));
            }
            writeCompactLength(message, instruction.data.length);
            message.writeBytes(instruction.data);
        }
        return message.toByteArray();
    }

    /**
     * 为消息中的一个签名人写入签名，其余签名保留固定的空槽。
     * Signs the message for one required signer and leaves fixed empty slots for the other signatures.
     *
     * @param message 已编译的传统消息 / Compiled legacy message
     * @param signer 要填入的签名人地址 / Signer public key for the populated slot
     * @param secretSeed32 32 字节的 Ed25519 私钥种子 / 32-byte Ed25519 private seed
     * @return 部分签名交易的标准 Base64 / Standard Base64 of the partially signed transaction
     */
    public static String partiallySign(byte[] message, String signer, byte[] secretSeed32) {
        byte[] publicKey = decodeAddress(signer);
        if (secretSeed32 == null || secretSeed32.length != ADDRESS_BYTES) {
            throw new IllegalArgumentException("Ed25519 signing requires a 32-byte seed");
        }
        if (message == null || message.length < 3) {
            throw new IllegalArgumentException("Truncated legacy message");
        }

        // 校验消息格式和长度，在有签名权限的账户中定位该公钥。
        // Validate the message format and bounds, then locate the key among its required signers.
        MessageReader reader = new MessageReader(message);
        int requiredSignatures = reader.readByte();
        int readOnlySigners = reader.readByte();
        int readOnlyUnsigned = reader.readByte();
        if (requiredSignatures == 0 || requiredSignatures >= 128 || readOnlySigners >= requiredSignatures) {
            throw new IllegalArgumentException("Invalid legacy message header");
        }
        checkPacketLength(requiredSignatures, message.length);
        int accountCount = reader.readCompactLength();
        if (accountCount > MAX_ACCOUNT_KEYS || accountCount < requiredSignatures + readOnlyUnsigned) {
            throw new IllegalArgumentException("Invalid legacy message account count");
        }
        int signerIndex = -1;
        for (int index = 0; index < accountCount; index++) {
            int start = reader.position;
            reader.skip(ADDRESS_BYTES);
            if (index < requiredSignatures
                    && Arrays.equals(publicKey, 0, ADDRESS_BYTES, message, start, reader.position)) {
                signerIndex = index;
            }
        }
        reader.skip(ADDRESS_BYTES);
        int instructionCount = reader.readCompactLength();
        if (instructionCount == 0) {
            throw new IllegalArgumentException("Missing legacy message instructions");
        }
        for (int index = 0; index < instructionCount; index++) {
            reader.readAccountIndex(accountCount);
            int accountIndexCount = reader.readCompactLength();
            for (int accountIndex = 0; accountIndex < accountIndexCount; accountIndex++) {
                reader.readAccountIndex(accountCount);
            }
            reader.skip(reader.readCompactLength());
        }
        if (reader.position != message.length || signerIndex < 0) {
            throw new IllegalArgumentException("Legacy message has trailing bytes or does not require the signer");
        }

        // 签名严格对应账户表头部的顺序，钱包随后填入自己的空槽。
        // The signature order exactly follows the leading account keys, allowing the wallet to fill its slot.
        byte[] signed = signMessage(message, publicKey, secretSeed32);
        byte[] empty = new byte[SIGNATURE_BYTES];
        ByteArrayOutputStream transaction = new ByteArrayOutputStream(
                compactLengthSize(requiredSignatures) + requiredSignatures * SIGNATURE_BYTES + message.length);
        writeCompactLength(transaction, requiredSignatures);
        for (int index = 0; index < requiredSignatures; index++) {
            transaction.writeBytes(index == signerIndex ? signed : empty);
        }
        transaction.writeBytes(message);
        return Base64.getEncoder().encodeToString(transaction.toByteArray());
    }

    /**
     * 判断候选地址能否解压为 Ed25519 点。
     * Checks whether the candidate address decompresses to an Ed25519 point.
     *
     * @param compressed 压缩后的候选点 / Compressed candidate point
     * @return 能解压时为 true / True if decompression is possible
     */
    private static boolean isEdwardsPoint(byte[] compressed) {
        // Y 使用小端表示，最高位为 X 的符号位。
        // Y is little-endian and the high bit encodes the sign of X.
        byte[] bigEndianY = new byte[ADDRESS_BYTES];
        for (int index = 0; index < ADDRESS_BYTES; index++) {
            bigEndianY[index] = compressed[ADDRESS_BYTES - 1 - index];
        }
        bigEndianY[0] &= 0x7f;
        BigInteger y = new BigInteger(1, bigEndianY);
        BigInteger ySquared = y.multiply(y).mod(FIELD_MODULUS);

        // X² = (Y² - 1) / (dY² + 1)。分母非零时，乘积分母和除以分母有相同的平方剩余性。
        // X² = (Y² - 1) / (dY² + 1). For a nonzero denominator, multiplication and division share its residue class.
        BigInteger denominator = CURVE_D.multiply(ySquared).add(BigInteger.ONE).mod(FIELD_MODULUS);
        if (denominator.signum() == 0) {
            return false;
        }
        BigInteger residueCandidate = ySquared.subtract(BigInteger.ONE).multiply(denominator).mod(FIELD_MODULUS);
        return residueCandidate.signum() == 0
                || residueCandidate.modPow(EULER_EXPONENT, FIELD_MODULUS).equals(BigInteger.ONE);
    }

    /**
     * 按地址合并账户权限。
     * Merges account permissions by address.
     *
     * @param metas 按首次出现顺序记录的权限 / Permissions in first-appearance order
     * @param next 本次用到的账户 / Account used in this instruction
     */
    private static void mergeAccount(Map<String, AccountMeta> metas, AccountMeta next) {
        if (!metas.containsKey(next.address())) {
            decodeAddress(next.address());
            if (metas.size() == MAX_ACCOUNT_KEYS) {
                throw new IllegalArgumentException("Too many unique legacy message accounts");
            }
        }
        // 账户在任意一条指令中需要的权限必须在整笔交易中保留。
        // Retain any permission requested by an instruction for the lifetime of the transaction.
        metas.merge(next.address(), next, (first, second) -> new AccountMeta(
                first.address(), first.signer() || second.signer(), first.writable() || second.writable()));
    }

    /**
     * 返回消息头所要求的权限组排序值。
     * Returns the account's permission group in message-header order.
     *
     * @param account 待排序账户 / Account to classify
     * @return 权限组次序 / Permission group position
     */
    private static int permissionOrder(AccountMeta account) {
        return (account.signer() ? 0 : 2) + (account.writable() ? 0 : 1);
    }

    /**
     * 校验签名向量和消息合计后的交易大小。
     * Checks the combined transaction size of the signature vector and message.
     *
     * @param signatures 签名槽数 / Signature slot count
     * @param messageLength 消息字节数 / Message byte length
     */
    private static void checkPacketLength(int signatures, int messageLength) {
        if (messageLength > PACKET_BYTES - compactLengthSize(signatures) - signatures * SIGNATURE_BYTES) {
            throw new IllegalArgumentException("Legacy transaction exceeds the 1232-byte packet limit");
        }
    }

    /**
     * 返回 compact-u16 长度本身占用的字节数。
     * Returns the byte width of a compact-u16 length.
     *
     * @param length 已校验的向量长度 / Validated vector length
     * @return 所占字节数 / Encoded byte width
     */
    private static int compactLengthSize(int length) {
        if (length < 128) {
            return 1;
        }
        return length < 16384 ? 2 : 3;
    }

    /**
     * 写入 Solana 的 compact-u16 长度。
     * Writes a Solana compact-u16 length.
     *
     * @param output 目标输出 / Destination output
     * @param length 已校验的向量长度 / Validated vector length
     */
    private static void writeCompactLength(ByteArrayOutputStream output, int length) {
        // 除最后一个字节外，每个字节使用高位表示后续还有数据。
        // Set the continuation bit on each byte except the final one.
        int remaining = length;
        while (remaining >= 128) {
            output.write((remaining & 0x7f) | 0x80);
            remaining >>>= 7;
        }
        output.write(remaining);
    }

    /**
     * 用 JDK Ed25519 签名，并用预期公钥验签以确认种子和地址对应。
     * Signs with JDK Ed25519 and verifies using the expected public key to check seed ownership.
     *
     * @param message 待签名的消息 / Message to sign
     * @param publicKey 预期的签名公钥 / Expected signing public key
     * @param secretSeed32 32 字节的 Ed25519 私钥种子 / 32-byte Ed25519 private seed
     * @return 64 字节签名 / 64-byte signature
     */
    private static byte[] signMessage(byte[] message, byte[] publicKey, byte[] secretSeed32) {
        try {
            // 直接将原始种子交给 JDK，避免生成私钥的可打印文本。
            // Pass the raw seed straight to the JDK without generating printable private-key text.
            KeyFactory keyFactory = KeyFactory.getInstance("Ed25519");
            Signature signature = Signature.getInstance("Ed25519");
            signature.initSign(keyFactory.generatePrivate(new EdECPrivateKeySpec(NamedParameterSpec.ED25519, secretSeed32)));
            signature.update(message);
            byte[] result = signature.sign();

            // 验签确认填入该账户槽的签名可被此公钥验证。
            // Verify that the signature for this account slot is valid for its public key.
            byte[] encodedKey = Arrays.copyOf(ED25519_PUBLIC_KEY_PREFIX, ED25519_PUBLIC_KEY_PREFIX.length + ADDRESS_BYTES);
            System.arraycopy(publicKey, 0, encodedKey, ED25519_PUBLIC_KEY_PREFIX.length, ADDRESS_BYTES);
            signature.initVerify(keyFactory.generatePublic(new X509EncodedKeySpec(encodedKey)));
            signature.update(message);
            if (result.length != SIGNATURE_BYTES || !signature.verify(result)) {
                throw new IllegalArgumentException("Ed25519 seed does not match the signer address");
            }
            return result;
        } catch (GeneralSecurityException exception) {
            throw new IllegalArgumentException("Could not produce a valid Ed25519 signature", exception);
        }
    }

    /**
     * 为待签名消息提供带边界检查的顺序读取。
     * Provides bounds-checked sequential reading for messages to sign.
     */
    private static final class MessageReader {

        // 待读取的传统交易消息。
        // The legacy transaction message being read.
        private final byte[] bytes;

        // 下一次读取的消息字节位置。
        // Message byte position for the next read.
        private int position;

        /**
         * 从消息的起点开始读取。
         * Starts reading at the beginning of the message.
         *
         * @param bytes 原始消息字节 / Raw message bytes
         */
        private MessageReader(byte[] bytes) {
            this.bytes = bytes;
        }

        /**
         * 读取一个无符号字节并向前移动。
         * Reads one unsigned byte and advances the cursor.
         *
         * @return 无符号字节值 / Unsigned byte value
         */
        private int readByte() {
            skip(1);
            return Byte.toUnsignedInt(bytes[position - 1]);
        }

        /**
         * 在检查剩余长度后移动游标。
         * Advances the cursor after checking the remaining length.
         *
         * @param count 跳过的字节数 / Number of bytes to advance
         */
        private void skip(int count) {
            if (count > bytes.length - position) {
                throw new IllegalArgumentException("Truncated legacy message");
            }
            position += count;
        }

        /**
         * 读取规范编码的 compact-u16 长度。
         * Reads a canonically encoded compact-u16 length.
         *
         * @return 已解码的向量长度 / Decoded vector length
         */
        private int readCompactLength() {
            // 第三个字节最多包含 2 个数据位；高位组为零是非最短编码。
            // The third byte can hold at most two data bits; a zero terminal group is non-canonical.
            int length = 0;
            for (int shift = 0; shift <= 14; shift += 7) {
                int digit = readByte();
                if (shift == 14 && digit > 3) {
                    throw new IllegalArgumentException("Invalid compact-u16 length");
                }
                length |= (digit & 0x7f) << shift;
                if ((digit & 0x80) == 0) {
                    if (shift != 0 && digit == 0) {
                        throw new IllegalArgumentException("Non-canonical compact-u16 length");
                    }
                    return length;
                }
            }
            throw new IllegalArgumentException("Invalid compact-u16 length");
        }

        /**
         * 读取并校验指令账户索引。
         * Reads and validates an instruction account index.
         *
         * @param accountCount 消息账户地址总数 / Number of message account addresses
         */
        private void readAccountIndex(int accountCount) {
            if (readByte() >= accountCount) {
                throw new IllegalArgumentException("Invalid legacy message account index");
            }
        }
    }
}
