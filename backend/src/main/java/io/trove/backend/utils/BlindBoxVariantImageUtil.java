package io.trove.backend.utils;

import io.trove.backend.api.BlindBoxException;
import org.springframework.http.HttpStatus;

import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 读取并校验盲盒款式的静态 WebP 图片。
 * Reads and validates static WebP images for blind-box variants.
 */
public final class BlindBoxVariantImageUtil {

    /** 单张图片的字节上限。 Maximum bytes allowed for one image. */
    public static final int MAX_IMAGE_BYTES = 512 * 1024;

    /** 图片宽度和高度各自的最大像素数。 Maximum pixels for each image dimension. */
    private static final int MAX_DIMENSION = 2048;

    /** WebP 容器文件的 MIME 类型。 MIME type of a WebP container. */
    private static final String WEBP_MIME_TYPE = "image/webp";

    /** RIFF 文件头的字节数。 Length of the RIFF file header. */
    private static final int RIFF_HEADER_BYTES = 12;

    /** 顶层分块头的字节数。 Length of a top-level chunk header. */
    private static final int CHUNK_HEADER_BYTES = 8;

    /** VP8X 动画标志位。 VP8X animation feature bit. */
    private static final int ANIMATION_FLAG = 0x02;

    /** 工具类无需实例。 Utility classes do not need instances. */
    private BlindBoxVariantImageUtil() {
    }

    /**
     * 在字节上限内读取请求体，验证静态 WebP，并返回原始二进制内容。
     * Reads up to the byte limit, validates a static WebP, and returns the original bytes.
     *
     * @param input 请求体输入流，由调用方关闭 / Request body stream owned by the caller
     * @param declaredLength 客户端声明的长度，未知时为负数 / Declared length or a negative value if unknown
     * @return 通过校验的图片字节 / Validated image bytes
     * @throws BlindBoxException 请求过大、无法读取或不是有效的静态 WebP / The request is oversized, unreadable, or not a valid static WebP
     */
    public static byte[] readUpload(InputStream input, long declaredLength) {
        if (declaredLength > MAX_IMAGE_BYTES) {
            throw imageTooLarge();
        }

        // 多读一个字节，使未声明长度的请求也受限。 Read one extra byte to enforce the limit on unknown lengths.
        byte[] imageBytes;
        try {
            imageBytes = input.readNBytes(MAX_IMAGE_BYTES + 1);
        } catch (IOException exception) {
            throw invalidImage();
        }
        if (imageBytes.length > MAX_IMAGE_BYTES) {
            throw imageTooLarge();
        }

        validateContainer(imageBytes);
        decodeImage(imageBytes);
        return imageBytes;
    }

    /**
     * 检查容器边界、动画标志及画布和图像帧大小，避免解码前分配过大的缓冲区。
     * Checks container bounds, animation flags, and canvas and frame sizes before decoding can allocate buffers.
     *
     * @param imageBytes 待校验的图片字节 / Image bytes to validate
     */
    private static void validateContainer(byte[] imageBytes) {
        // RIFF 和 WebP 的各个长度字段使用小端序。 RIFF and WebP size fields use little-endian order.
        var container = ByteBuffer.wrap(imageBytes).order(ByteOrder.LITTLE_ENDIAN);
        if (imageBytes.length < RIFF_HEADER_BYTES
                || !chunkType(container, 0).equals("RIFF")
                || !chunkType(container, 8).equals("WEBP")
                || Integer.toUnsignedLong(container.getInt(4)) + 8 != imageBytes.length) {
            throw invalidImage();
        }

        // 扩展 WebP 声明的画布与压缩帧尺寸必须一致。 An extended canvas must agree with the compressed frame.
        Dimensions canvas = null;
        Dimensions frame = null;
        for (int offset = RIFF_HEADER_BYTES; offset < imageBytes.length; ) {
            if (imageBytes.length - offset < CHUNK_HEADER_BYTES) {
                throw invalidImage();
            }
            // 分块长度是无符号整数，奇数长度后还有一个对齐字节。 Chunk lengths are unsigned and odd lengths have a padding byte.
            String type = chunkType(container, offset);
            long size = Integer.toUnsignedLong(container.getInt(offset + 4));
            // 数据起点跳过分块头，下一个分块紧随数据及对齐字节。 The payload starts after the header and the next chunk follows the data and padding.
            int payload = offset + CHUNK_HEADER_BYTES;
            long nextChunk = payload + size + (size & 1);
            if (nextChunk > imageBytes.length) {
                throw invalidImage();
            }

            switch (type) {
                // 不接收会在展示时播放动画的图片。 Reject images that would be animated when displayed.
                case "ANIM", "ANMF" -> throw invalidImage();
                case "VP8X" -> {
                    if (offset != RIFF_HEADER_BYTES || size != 10
                            || (container.get(payload) & ANIMATION_FLAG) != 0) {
                        throw invalidImage();
                    }
                    canvas = validatedDimensions(unsigned24(container, payload + 4) + 1,
                            unsigned24(container, payload + 7) + 1);
                }
                case "VP8 ", "VP8L" -> {
                    if (frame != null) {
                        throw invalidImage();
                    }
                    frame = frameDimensions(container, type, payload, size);
                }
                default -> {
                    // 保留可选分块，校验过程不解释元数据。 Preserve optional chunks without interpreting metadata.
                }
            }
            offset = (int) nextChunk;
        }
        if (frame == null || (canvas != null && !canvas.equals(frame))) {
            throw invalidImage();
        }
    }

    /**
     * 从有损或无损 WebP 的帧头读取并限制图像尺寸。
     * Reads and bounds the image dimensions in a lossy or lossless WebP frame header.
     *
     * @param container WebP 容器的可读缓冲区 / Readable buffer for the WebP container
     * @param type 压缩帧分块类型 / Compressed frame chunk type
     * @param payload 压缩帧数据的起点 / Start of the compressed frame payload
     * @param size 压缩帧数据的字节数 / Compressed frame payload length
     * @return 通过限制校验的帧尺寸 / Frame dimensions within the allowed bounds
     */
    private static Dimensions frameDimensions(ByteBuffer container, String type, int payload, long size) {
        if (type.equals("VP8L")) {
            if (size < 5 || Byte.toUnsignedInt(container.get(payload)) != 0x2f) {
                throw invalidImage();
            }
            // 无损帧在签名后依次以 14 位存储宽度和高度，实际值均需加一。
            // Lossless frames store width and height as consecutive 14-bit values after the signature, both minus one.
            int header = container.getInt(payload + 1);
            if ((header >>> 29) != 0) {
                throw invalidImage();
            }
            return validatedDimensions((header & 0x3fff) + 1, ((header >>> 14) & 0x3fff) + 1);
        }

        // 有损静态图片需要关键帧和正确的同步字节。 Lossy static images require a key frame and its sync bytes.
        if (size < 10 || (container.get(payload) & 1) != 0
                || Byte.toUnsignedInt(container.get(payload + 3)) != 0x9d
                || container.get(payload + 4) != 0x01 || container.get(payload + 5) != 0x2a) {
            throw invalidImage();
        }
        return validatedDimensions(container.getShort(payload + 6) & 0x3fff,
                container.getShort(payload + 8) & 0x3fff);
    }

    /**
     * 检查宽高像素数。
     * Checks the pixel dimensions.
     *
     * @param width 像素宽度 / Width in pixels
     * @param height 像素高度 / Height in pixels
     * @return 通过校验的尺寸 / Validated dimensions
     */
    private static Dimensions validatedDimensions(int width, int height) {
        if (width < 1 || width > MAX_DIMENSION || height < 1 || height > MAX_DIMENSION) {
            throw invalidImage();
        }
        return new Dimensions(width, height);
    }

    /**
     * 读取 4 字节 ASCII 分块标识符。
     * Reads a four-byte ASCII chunk identifier.
     *
     * @param container WebP 容器的可读缓冲区 / Readable buffer for the WebP container
     * @param offset 标识符的起始偏移量 / Start offset of the identifier
     * @return 分块标识符 / Chunk identifier
     */
    private static String chunkType(ByteBuffer container, int offset) {
        return new String(container.array(), offset, 4, StandardCharsets.US_ASCII);
    }

    /**
     * 读取 24 位小端无符号整数。
     * Reads a little-endian unsigned 24-bit integer.
     *
     * @param container WebP 容器的可读缓冲区 / Readable buffer for the WebP container
     * @param offset 字段的起始偏移量 / Start offset of the field
     * @return 非负整数 / Nonnegative integer
     */
    private static int unsigned24(ByteBuffer container, int offset) {
        return Short.toUnsignedInt(container.getShort(offset)) | (Byte.toUnsignedInt(container.get(offset + 2)) << 16);
    }

    /**
     * 解码像素，拒绝仅靠正确容器头伪装的损坏图片。
     * Decodes pixels to reject corrupt images with otherwise valid container headers.
     *
     * @param imageBytes 已通过容器校验的图片字节 / Image bytes after container validation
     */
    private static void decodeImage(byte[] imageBytes) {
        // WebP 读取器由 TwelveMonkeys 注册，文件只在内存中解码。 TwelveMonkeys registers the reader and decoding stays in memory.
        var readers = ImageIO.getImageReadersByMIMEType(WEBP_MIME_TYPE);
        if (!readers.hasNext()) {
            throw new IllegalStateException("The WebP ImageIO reader is missing");
        }
        // 使用专用 WebP 读取器，并将解码警告视为校验失败。 Use the WebP reader and treat decode warnings as validation failures.
        var reader = readers.next();
        var decodeWarning = new AtomicBoolean();
        // 使用内存流承载原始字节，避免解码时写入临时文件。 Keep the decoder input in memory to avoid temporary files.
        try (var image = new MemoryCacheImageInputStream(new ByteArrayInputStream(imageBytes))) {
            reader.addIIOReadWarningListener((source, warning) -> decodeWarning.set(true));
            reader.setInput(image, true, true);
            reader.read(0);
        } catch (IOException | RuntimeException exception) {
            throw invalidImage();
        } finally {
            reader.dispose();
        }
        if (decodeWarning.get()) {
            throw invalidImage();
        }
    }

    /**
     * 构建图片大小错误。
     * Builds an error for an oversized image.
     *
     * @return 可返回 HTTP 413 的业务错误 / Business error mapped to HTTP 413
     */
    private static BlindBoxException imageTooLarge() {
        return new BlindBoxException(HttpStatus.CONTENT_TOO_LARGE, "BLIND_BOX_IMAGE_TOO_LARGE",
                "盲盒图片大小不能超过 512 KiB。");
    }

    /**
     * 构建图片格式或尺寸错误。
     * Builds an error for an invalid format or invalid dimensions.
     *
     * @return 可返回 HTTP 400 的业务错误 / Business error mapped to HTTP 400
     */
    private static BlindBoxException invalidImage() {
        return new BlindBoxException(HttpStatus.BAD_REQUEST, "BLIND_BOX_INVALID_IMAGE",
                "请上传宽高均不超过 2048 像素的有效静态 WebP 图片。");
    }

    /**
     * 校验后的像素尺寸。
     * Validated pixel dimensions.
     *
     * @param width 像素宽度 / Width in pixels
     * @param height 像素高度 / Height in pixels
     */
    private record Dimensions(int width, int height) {
    }
}
