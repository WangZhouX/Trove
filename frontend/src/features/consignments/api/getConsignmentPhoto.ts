import { apiFetchBlob } from "../../../shared/http/apiFetch";
import { consignmentPhotosPath } from "./consignmentPhotoTypes";
import type { ConsignmentPhotoAccess } from "./consignmentPhotoTypes";

/** 当前详情中要查看的私有原图。 / Private original selected in the current record. */
export interface GetConsignmentPhotoRequest {
  /** 寄存单 UUID。 / Consignment UUID. */
  consignmentId: string;
  /** 从照片列表取得的 UUID。 / Photo UUID obtained from the list. */
  photoId: string;
  /** 寄存人或库管员读取权限。 / Depositor or warehouse operator read scope. */
  access: ConsignmentPhotoAccess;
}

/** 后端校验通过的图像字节。 / Image bytes verified by the backend. */
export type GetConsignmentPhotoResponse = Blob;

/**
 * 携带钱包会话读取图像字节，供页面生成短期预览。 / Fetch the image with a wallet session for a short-lived preview.
 * @param token 当前钱包的会话令牌。 / Current wallet session token.
 * @param request 单据、照片编号与读取权限。 / Consignment ID, photo ID, and read scope.
 * @param signal 离开预览时取消请求。 / Signal for canceling the request upon leaving the preview.
 * @returns 暂存于浏览器内存的图片。 / Image held temporarily in browser memory.
 */
export function getConsignmentPhoto(
  token: string, request: GetConsignmentPhotoRequest, signal?: AbortSignal,
): Promise<GetConsignmentPhotoResponse> {
  const path = consignmentPhotosPath(request.access, request.consignmentId);
  return apiFetchBlob(`${path}/${encodeURIComponent(request.photoId)}`, { token, signal });
}
