/** 库管上传后生成的公共读图路径，范围限于款式 UUID 与支持的网络。 / Public image route for operator uploads, limited to variant UUIDs and supported networks. */
const uuidPattern = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** 后端地址包含网络及可选的图片版本。 / Server paths include the network and an optional image version. */
const storedImagePattern = new RegExp(
  `^/api/v1/blind-box-series/${uuidPattern}/variants/${uuidPattern}/image\\?network=(?:devnet|localnet)(?:&v=${uuidPattern})?$`,
);

/**
 * 识别 Trove 后端写入的同域款式图片路径。 / Recognizes the first-party variant image path written by the Trove backend.
 * @param value 款式记录里的图片引用，未设置时为空。 / Variant image reference, or null when unset.
 * @returns 是否匹配款式图片的限定 API 路径。 / Whether the value matches the restricted variant-image API path.
 */
export function isStoredBlindBoxVariantImageUri(value: string | null): boolean {
  return value !== null && storedImagePattern.test(value);
}
