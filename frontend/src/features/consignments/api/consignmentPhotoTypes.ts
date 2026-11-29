/** 照片读取使用的后端权限范围。 / Authorization scope used by the backend when reading photos. */
export type ConsignmentPhotoAccess = "owner" | "warehouse";

/** 寄存详情展示的私有照片记录。 / Private photo entry displayed in consignment details. */
export interface ConsignmentPhoto {
  /** 服务端生成的 UUID。 / Server-generated UUID. */
  photoId: string;
  /** 后端校验的图像格式。 / Image type verified by the backend. */
  contentType: "image/jpeg" | "image/png";
  /** 同一单据内从 0 开始的顺序。 / Zero-based position within the consignment. */
  sortOrder: number;
  /** ISO 格式的上传时间。 / Time of upload in ISO format. */
  uploadedAt: string;
}

/**
 * 按读取权限构造单据的照片集合路径。 / Build the consignment photo path for the requested access scope.
 * @param access 寄存人或库管员权限。 / Depositor or warehouse operator scope.
 * @param consignmentId 寄存单 UUID。 / Consignment UUID.
 * @returns 接收 Bearer 会话的私有照片接口路径。 / Private photo route that requires a bearer session.
 */
export function consignmentPhotosPath(access: ConsignmentPhotoAccess, consignmentId: string): string {
  const resource = access === "warehouse" ? "/warehouse/consignments" : "/consignments";
  return `/api/v1${resource}/${encodeURIComponent(consignmentId)}/photos`;
}
