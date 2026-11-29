import { apiFetch } from "../../../shared/http/apiFetch";
import { consignmentPhotosPath } from "./consignmentPhotoTypes";
import type { ConsignmentPhoto } from "./consignmentPhotoTypes";

/** 补传到当前寄存单的一张图像。 / One photo appended to the active consignment. */
export interface UploadConsignmentPhotoRequest {
  /** 由当前钱包提交且待寄入的申请编号。 / Awaiting-arrival consignment ID owned by the current wallet. */
  consignmentId: string;
  /** JPEG 或 PNG 原始文件，最多 5 MiB。 / Raw JPEG or PNG file, up to 5 MiB. */
  file: File;
}

/** 后端已经保存的照片条目。 / Photo entry persisted by the backend. */
export type UploadConsignmentPhotoResponse = ConsignmentPhoto;

/**
 * 将文件内容作为二进制请求体发送给寄存人上传接口。 / Send the original file as the depositor endpoint's binary body.
 * @param token 当前寄存人的会话令牌。 / Current depositor's session token.
 * @param request 寄存单编号及选定的原图。 / Consignment ID and the selected image.
 * @param signal 钱包或详情变化时取消等待。 / Signal for canceling the request on a wallet or record change.
 * @returns 新入库的照片条目及排序信息。 / New photo entry and its order.
 */
export function uploadConsignmentPhoto(
  token: string, request: UploadConsignmentPhotoRequest, signal?: AbortSignal,
): Promise<UploadConsignmentPhotoResponse> {
  return apiFetch(consignmentPhotosPath("owner", request.consignmentId), { method: "POST", token, body: request.file, signal });
}
