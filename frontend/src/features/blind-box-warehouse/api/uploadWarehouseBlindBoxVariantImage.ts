import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";

/** 单张款式图片的上传上限，单位是字节。 / Maximum bytes allowed in one variant image upload. */
export const maxBlindBoxVariantImageBytes = 512 * 1024;

/** 公开款式采用 WebP，后端核验实际文件内容。 / Public variants use WebP, validated from the actual file bytes by the server. */
export const blindBoxVariantImageMediaType = "image/webp";

/** 上传请求只写入目标款式的图片。 / Replaces only the image for the targeted variant. */
export interface UploadWarehouseBlindBoxVariantImageRequest {
  /** 当前库管会话网络中的系列 UUID。 / Release UUID on the current operator session network. */
  seriesId: string;
  /** 当前系列中已有的款式 UUID。 / Existing variant UUID within the release. */
  variantId: string;
  /** WebP 原文件，最多 512 KiB。 / Original WebP file, up to 512 KiB. */
  file: File;
}

/** 后端写入成功时返回 204，无响应数据。 / The server returns 204 with no response body after a successful write. */
export type UploadWarehouseBlindBoxVariantImageResponse = void;

/**
 * 将原始 WebP 文件发送给库管款式图片接口。 / Sends the raw WebP file to the operator variant-image endpoint.
 * @param token 当前授权库管的钱包会话令牌。 / Active authorized operator wallet session token.
 * @param request 目标系列、款式及待上传文件。 / Target release, variant, and file to upload.
 * @returns 图片保存后完成，无数据。 / Resolves without data after the image is persisted.
 * @throws 上传被拒绝或连接失败时抛出请求异常。 / Throws the request error when an upload is refused or the connection fails.
 */
export function uploadWarehouseBlindBoxVariantImage(
  token: string,
  { seriesId, variantId, file }: UploadWarehouseBlindBoxVariantImageRequest,
): Promise<UploadWarehouseBlindBoxVariantImageResponse> {
  // 部分平台未报告文件 MIME。发送同一份字节，由后端核验其格式。 / Some platforms omit file MIME. Send the same bytes and let the server verify the format.
  const body = file.type === blindBoxVariantImageMediaType ? file : file.slice(0, file.size, blindBoxVariantImageMediaType);
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/variants/${encodeURIComponent(variantId)}/image`, {
    method: "POST", token, body,
  });
}
