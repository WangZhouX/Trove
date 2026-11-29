import { apiFetch } from "../../../shared/http/apiFetch";
import { consignmentPhotosPath } from "./consignmentPhotoTypes";
import type { ConsignmentPhoto, ConsignmentPhotoAccess } from "./consignmentPhotoTypes";

/** 当前会话可查询的寄存单。 / Consignment visible to the current bearer session. */
export interface ListConsignmentPhotosRequest {
  /** 寄存单 UUID。 / Consignment UUID. */
  consignmentId: string;
  /** 寄存人或库管员读取权限。 / Depositor or warehouse operator read scope. */
  access: ConsignmentPhotoAccess;
}

/** 已按单据范围授权的照片列表。 / Photo list authorized under the consignment scope. */
export type ListConsignmentPhotosResponse = ConsignmentPhoto[];

/**
 * 打开寄存或验真详情时，查询对应的私有照片条目。 / Load photo entries when the depositor or warehouse opens a record.
 * @param token 当前钱包的会话令牌。 / Current wallet session token.
 * @param request 单据 UUID 和查看权限。 / Consignment UUID and read scope.
 * @param signal 用于取消旧详情查询。 / Signal for canceling the prior detail request.
 * @returns 服务端可见的有序照片列表。 / Ordered photo entries visible on the backend.
 */
export function listConsignmentPhotos(token: string, request: ListConsignmentPhotosRequest, signal?: AbortSignal) {
  return apiFetch<ListConsignmentPhotosResponse>(consignmentPhotosPath(request.access, request.consignmentId), { token, signal });
}
