import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { ConsignmentPhoto, ConsignmentPhotoAccess } from "../../features/consignments/api/consignmentPhotoTypes";
import { getConsignmentPhoto } from "../../features/consignments/api/getConsignmentPhoto";
import { listConsignmentPhotos } from "../../features/consignments/api/listConsignmentPhotos";
import { uploadConsignmentPhoto } from "../../features/consignments/api/uploadConsignmentPhoto";
import { ApiError } from "../../shared/http/apiFetch";
import "./styles/consignmentPhotos.css";

/** 与后端一致的单张照片大小和每单数量上限。 / Backend limits for each photo's bytes and the total number per consignment. */
const maxPhotoBytes = 5 * 1024 * 1024;
const maxPhotoCount = 8;

interface PhotoAccessProps {
  /** 当前单据的 UUID。 / Current consignment UUID. */
  consignmentId: string;
  /** 当前登录会话令牌，仅随 API 请求传递。 / Active session token, sent only with API requests. */
  token: string;
  /** 寄存人查看本人资料或库管员查验。 / Depositor viewing owned records or warehouse inspection. */
  access: ConsignmentPhotoAccess;
  /** 将会话失效或权限撤销交回所属页面。 / Delegate invalid or revoked access to the parent page. */
  onAuthError(error: unknown): boolean;
}

interface ConsignmentPhotosProps extends PhotoAccessProps {
  /** 钱包、网络与会话有效期构成的查询范围。 / Query scope composed of wallet, network, and session expiry. */
  sessionScope: string;
  /** 当前是否为寄存人且单据仍允许补传。 / Whether the depositor can still append photos to this record. */
  canUpload: boolean;
}

interface PhotoPreviewProps extends PhotoAccessProps {
  /** 选中的照片条目。 / Selected photo entry. */
  photo: ConsignmentPhoto;
}

/**
 * 显示当前单据的私有照片。库管员使用同一面板进行只读查验。
 * Display private photos for the active consignment, with read-only use during warehouse inspection.
 * @param props 单据、会话、访问范围与上传权限。 / Record, session, authorization scope, and upload availability.
 * @returns 照片读取与寄存人补传区。 / Photo viewer and depositor upload area.
 */
export function ConsignmentPhotos({ consignmentId, token, access, onAuthError, sessionScope, canUpload }: ConsignmentPhotosProps) {
  const queryClient = useQueryClient();
  // 照片条目缓存按会话和单据分开，离开后不保留。 / Separate photo metadata by session and record, with no retention after departure.
  const listKey = ["private-consignment-photos", sessionScope, access, consignmentId] as const;
  const photos = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) => listConsignmentPhotos(token, { consignmentId, access }, signal),
    retry: false,
    gcTime: 0,
  });

  // 单据详情卸载时重置当前预览并取消等待中的上传。 / Clear the active preview and cancel a pending upload when the detail unmounts.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploadPending, setUploadPending] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const uploadRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (photos.error) onAuthError(photos.error);
  }, [onAuthError, photos.error]);

  useEffect(() => () => uploadRef.current?.abort(), []);

  const selectedPhoto = photos.data?.find((photo) => photo.photoId === selectedId);
  const atLimit = (photos.data?.length ?? 0) >= maxPhotoCount;

  /**
   * 校验文件大小及格式后上传一张原图，立即显示后端保存的条目。
   * Validate the size and type, upload one original, and show the saved entry immediately.
   * @param event 补传表单的提交事件。 / Submission event from the upload form.
   */
  async function submitPhoto(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canUpload || atLimit || !photos.isSuccess || photos.isFetching || uploadRef.current) return;

    const file = inputRef.current?.files?.[0];
    if (!file || file.size === 0) {
      setFeedback({ text: "请选择一张有效照片。", error: true });
      return;
    }
    if (!["image/jpeg", "image/png"].includes(file.type) && (file.type || !/\.(?:jpe?g|png)$/i.test(file.name))) {
      setFeedback({ text: "请选择 JPEG 或 PNG 照片。", error: true });
      return;
    }
    if (file.size > maxPhotoBytes) {
      setFeedback({ text: "照片最大为 5 MiB。", error: true });
      return;
    }

    const controller = new AbortController();
    uploadRef.current = controller;
    setUploadPending(true);
    setFeedback(null);
    try {
      const saved = await uploadConsignmentPhoto(token, { consignmentId, file }, controller.signal);
      if (controller.signal.aborted) return;
      if (inputRef.current) inputRef.current.value = "";
      // 使用真实返回的照片，刷新列表后以后台存储为准。 / Use the returned photo until the list is refreshed from storage.
      queryClient.setQueryData<ConsignmentPhoto[]>(listKey, (current = []) =>
        current.some(({ photoId }) => photoId === saved.photoId) ? current : [...current, saved]);
      setSelectedId(saved.photoId);
      setFeedback({ text: "照片已上传。", error: false });
      void queryClient.invalidateQueries({ queryKey: listKey, exact: true });
    } catch (error) {
      if (controller.signal.aborted || onAuthError(error)) return;
      setFeedback({
        text: error instanceof ApiError ? error.message : "无法确认上传结果，请先刷新照片列表再试。",
        error: true,
      });
      // 上传没有自动重试，避免网络故障后把同一张照片追加两次。 / Never auto-retry the upload, which could append a duplicate after a network failure.
      void queryClient.invalidateQueries({ queryKey: listKey, exact: true });
    } finally {
      uploadRef.current = null;
      if (!controller.signal.aborted) setUploadPending(false);
    }
  }

  return (
    <section className="consignment-photos" aria-label="寄存照片">
      <div className="consignment-photos__heading">
        <h4>寄存照片</h4>
        <button type="button" className="site-wallet__button site-wallet__button--secondary"
          disabled={photos.isFetching || uploadPending} onClick={() => void photos.refetch()}>刷新照片</button>
      </div>
      {photos.isPending && <p role="status">正在加载寄存照片…</p>}
      {photos.isError && <p role="alert">{photos.error instanceof ApiError ? photos.error.message : "照片列表加载失败，请刷新重试。"}</p>}
      {photos.isSuccess && photos.data.length === 0 && <p>还没有寄存照片。</p>}
      {photos.isSuccess && photos.data.length > 0 && (
        <ul className="consignment-photos__list">
          {photos.data.map((photo) => (
            <li key={photo.photoId}>
              <button type="button" className="site-wallet__button site-wallet__button--secondary"
                aria-pressed={selectedId === photo.photoId} onClick={() => setSelectedId(selectedId === photo.photoId ? null : photo.photoId)}>
                照片 {photo.sortOrder + 1}
              </button>
            </li>
          ))}
        </ul>
      )}
      {selectedPhoto && photos.isSuccess && (
        <PhotoPreview key={selectedPhoto.photoId} photo={selectedPhoto}
          consignmentId={consignmentId} token={token} access={access} onAuthError={onAuthError} />
      )}
      {canUpload && photos.isSuccess && (
        atLimit ? <p>已达到每单 {maxPhotoCount} 张的上传上限。</p> : (
          <form className="consignment-photos__upload" onSubmit={submitPhoto}>
            <label>
              <span>补传照片（JPEG 或 PNG，每张最大 5 MiB）</span>
              <input ref={inputRef} type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                required disabled={uploadPending} onChange={() => setFeedback(null)} />
            </label>
            <button type="submit" className="site-wallet__button" disabled={uploadPending || photos.isFetching}>
              {uploadPending ? "正在上传…" : "上传照片"}
            </button>
          </form>
        )
      )}
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
    </section>
  );
}

/**
 * 取得选中照片的原图并只在预览期间保留对象 URL。
 * Read the selected original and keep the object URL for the active preview only.
 * @param props 图片条目与当前会话。 / Photo entry and active session.
 * @returns 当前授权预览或对应的加载状态。 / Authorized preview or its loading state.
 */
function PhotoPreview({ photo, consignmentId, token, access, onAuthError }: PhotoPreviewProps) {
  // 不将图像字节写入查询缓存。 / Keep image bytes out of the query cache.
  const [preview, setPreview] = useState<{ url: string } | { error: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { photoId, sortOrder } = photo;

  useEffect(() => {
    const controller = new AbortController();
    let previewUrl: string | undefined;
    void getConsignmentPhoto(token, { consignmentId, photoId, access }, controller.signal).then((image) => {
      if (controller.signal.aborted) return;
      previewUrl = URL.createObjectURL(image);
      setPreview({ url: previewUrl });
    }).catch((error: unknown) => {
      if (controller.signal.aborted || onAuthError(error)) return;
      setPreview({ error: error instanceof ApiError ? error.message : "照片读取失败，请重试。" });
    });
    return () => {
      controller.abort();
      // 关闭预览、切换单据和退出会话都会回收图像。 / Release the image on preview close, record change, or sign-out.
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [access, attempt, consignmentId, onAuthError, photoId, token]);

  if (!preview) return <p role="status">正在读取照片…</p>;
  if ("error" in preview) return (
    <div className="consignment-photos__heading">
      <p role="alert">{preview.error}</p>
      <button type="button" className="site-wallet__button site-wallet__button--secondary" onClick={() => {
        setPreview(null);
        setAttempt((value) => value + 1);
      }}>重试读取</button>
    </div>
  );
  return <img className="consignment-photos__image" src={preview.url} alt={`寄存照片 ${sortOrder + 1}`} />;
}
