import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { FormEvent } from "react";
import { isStoredBlindBoxVariantImageUri } from "../../features/blind-box/blindBoxImageUri";
import { createWarehouseBlindBoxVariant } from "../../features/blind-box-warehouse/api/createWarehouseBlindBoxVariant";
import type { CreateWarehouseBlindBoxVariantRequest } from "../../features/blind-box-warehouse/api/createWarehouseBlindBoxVariant";
import { deleteWarehouseBlindBoxVariant } from "../../features/blind-box-warehouse/api/deleteWarehouseBlindBoxVariant";
import { updateWarehouseBlindBoxVariant } from "../../features/blind-box-warehouse/api/updateWarehouseBlindBoxVariant";
import {
  blindBoxVariantImageMediaType,
  maxBlindBoxVariantImageBytes,
  uploadWarehouseBlindBoxVariantImage,
} from "../../features/blind-box-warehouse/api/uploadWarehouseBlindBoxVariantImage";
import type { WarehouseBlindBoxRarity, WarehouseBlindBoxVariant } from "../../features/blind-box-warehouse/warehouseBlindBoxTypes";
import { appConfig } from "../../shared/config/appConfig";
import { rarityLabels, readField, readWarehouseForm, WarehouseRequestError } from "./BlindBoxWarehouseUi";
import type { WarehouseAuthError } from "./BlindBoxWarehouseUi";

/** 由款式表单、图片表单或删除按钮发起的操作。 / Action initiated by the variant form, image form, or removal button. */
type VariantAction =
  | { kind: "create"; request: CreateWarehouseBlindBoxVariantRequest }
  | { kind: "edit"; variantId: string; request: CreateWarehouseBlindBoxVariantRequest }
  | { kind: "remove"; variantId: string }
  | { kind: "uploadImage"; variantId: string; file: File };

/** 款式便于审查奖池中奖品类别与实际数量。 / Variants describe prize types and their physical quantities. */
interface VariantsProps {
  /** 用于当前请求的已验证令牌。 / Verified token for the current request. */
  token: string;
  /** 所修改的系列 UUID。 / UUID of the release being edited. */
  seriesId: string;
  /** 已取回的款式和每款库存件数。 / Retrieved variants and quantity in each. */
  variants: WarehouseBlindBoxVariant[];
  /** 仅草稿允许修改款式资料。 / Enables variant metadata changes only for drafts. */
  editable: boolean;
  /** 跟踪父级发布或保存操作。 / Indicates a parent publish or save in progress. */
  locked: boolean;
  /** 通知上层当前权限是否仍有效。 / Notifies the parent about current access. */
  onAuthError: WarehouseAuthError;
  /** 重新加载款式、汇总与发布复核。 / Refreshes variants, totals, and review. */
  onChanged(): Promise<void>;
}

/**
 * 管理款式及其展示图。草稿期可修改款式资料，发售后仍可补图。 / Manages variants and their display images. Metadata edits stay in drafts, while images can be added after publication.
 * @param props 当前系列、授权令牌、款式和刷新回调。 / Release, authorization, variants, and refresh callback.
 * @returns 款式清单与相应的表单。 / Working variant list and its forms.
 */
export function BlindBoxWarehouseVariants({ token, seriesId, variants, editable, locked, onAuthError, onChanged }: VariantsProps) {
  // null 代表清单，"new" 代表新增，UUID 代表正修改的款式。 / null shows the list, "new" creates, and a UUID edits an existing variant.
  const [editing, setEditing] = useState<string | null>(null);
  /** 正选择图片的款式编号与本地文件校验结果。 / Variant awaiting file selection and local upload feedback. */
  const [uploading, setUploading] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [notice, setNotice] = useState("");
  /** 当前修改项及公开系列缓存。 / Current variant under edit and the public-series query cache. */
  const variant = variants.find((entry) => entry.variantId === editing);
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (action: VariantAction) => {
      switch (action.kind) {
        case "create":
          await createWarehouseBlindBoxVariant(token, seriesId, action.request);
          break;
        case "edit":
          await updateWarehouseBlindBoxVariant(token, seriesId, action.variantId, action.request);
          break;
        case "remove":
          await deleteWarehouseBlindBoxVariant(token, seriesId, action.variantId);
          break;
        case "uploadImage":
          await uploadWarehouseBlindBoxVariantImage(token, { seriesId, variantId: action.variantId, file: action.file });
          break;
      }
    },
    onError: onAuthError,
    onSuccess: async (_response, action) => {
      setEditing(null);
      setUploading(null);
      if (action.kind === "uploadImage") {
        setNotice("款式图片已保存。");
        // 图片更新后同步刷新当前网络的公开详情以及仓库资料。 / Refresh public details on this network and warehouse data after an image update.
        await Promise.all([
          onChanged(),
          queryClient.invalidateQueries({ queryKey: ["blind-box-series", "detail", appConfig.network, seriesId] }),
        ]);
      } else {
        await onChanged();
      }
    },
  });
  const disabled = locked || mutation.isPending;

  /**
   * 将表单提交到当前所选款式对应的写入操作。 / Routes the submitted form to the selected variant write.
   * @param event 当前款式表单的提交。 / Current variant form submission.
   */
  function submit(event: FormEvent<HTMLFormElement>) {
    const form = readWarehouseForm(event);
    if (!editable || disabled) return;
    // 选项来自固定枚举，初始展示顺序为零。 / Options use the fixed rarity enum and may default to zero display order.
    const request: CreateWarehouseBlindBoxVariantRequest = {
      title: readField(form, "title"),
      rarity: readField(form, "rarity") as WarehouseBlindBoxRarity,
      displayOrder: Number(readField(form, "displayOrder")),
    };
    // 已上传图片由专属入口维护，草稿资料修改只提交有变化的外链字段。 / Uploaded images use their dedicated action; draft edits send the external URL only when it changes.
    const imageUri = readField(form, "publicImageUri") || null;
    if (form.has("publicImageUri") && imageUri !== (variant?.publicImageUri ?? null)) {
      request.publicImageUri = imageUri;
    }
    if (editing === "new") mutation.mutate({ kind: "create", request });
    else if (variant) mutation.mutate({ kind: "edit", variantId: variant.variantId, request });
  }

  /**
   * 展开表单并清除上一项操作的错误。 / Opens a form and clears the error from the previous action.
   * @param key 新款式标记、款式 UUID 或返回清单的 null。 / New marker, variant UUID, or null to return to the list.
   */
  function selectForm(key: string | null) {
    mutation.reset();
    setNotice("");
    setUploading(null);
    setEditing(key);
  }

  /**
   * 展开指定款式的图片上传表单或回到清单。 / Opens the specified variant's upload form or returns to the list.
   * @param variantId 款式 UUID，返回清单时为空。 / Variant UUID or null to return to the list.
   */
  function selectUpload(variantId: string | null) {
    mutation.reset();
    setNotice("");
    setUploadError("");
    setEditing(null);
    setUploading(variantId);
  }

  /**
   * 检查已选文件，并通过专属接口保存原始图片。 / Checks the selected file and saves it through the dedicated upload endpoint.
   * @param event 当前图片表单的提交事件。 / Submit event from the current image form.
   * @param variantId 本次上传关联的款式 UUID。 / Variant UUID associated with the upload.
   */
  function submitImage(event: FormEvent<HTMLFormElement>, variantId: string) {
    const file = readWarehouseForm(event).get("image");
    if (disabled || uploading !== variantId) return;

    // 浏览器的预检给出即时反馈，服务端仍会核验实际格式和字节数。 / Browser preflight gives immediate feedback, with actual format and length still enforced on the server.
    mutation.reset();
    if (!(file instanceof File) || file.size === 0
        || (file.type !== blindBoxVariantImageMediaType && (file.type !== "" || !/\.webp$/i.test(file.name)))) {
      setUploadError("请选择一张 WebP 图片。");
      return;
    }
    if (file.size > maxBlindBoxVariantImageBytes) {
      setUploadError("图片大小不能超过 512 KiB。");
      return;
    }
    setUploadError("");
    mutation.mutate({ kind: "uploadImage", variantId, file });
  }

  /**
   * 先确认删除意图，仓库服务端还会检查是否有在库实物。 / Confirms removal while the backend still enforces zero attached stock.
   * @param row 拟删除的款式。 / Variant selected for removal.
   */
  function remove(row: WarehouseBlindBoxVariant) {
    if (!window.confirm("确定移除款式「" + row.title + "」？")) return;
    selectForm(null);
    mutation.mutate({ kind: "remove", variantId: row.variantId });
  }

  return (
    <section className="bb-warehouse-panel">
      <div className="bb-warehouse-panel-heading">
        <div>
          <h3>款式</h3>
          <p>每款至少登记一件实物。发布后按每款件数计算初始概率。</p>
        </div>
        {editable && <button type="button" className="bb-warehouse-primary" disabled={disabled}
          onClick={() => selectForm("new")}>新增款式</button>}
      </div>

      {editable && editing !== null && (
        <form key={editing} className="bb-warehouse-form" onSubmit={submit}>
          <h4>{variant ? "修改款式" : "新增款式"}</h4>
          <fieldset disabled={disabled} className="bb-warehouse-fields">
            <label>款式名称
              <input name="title" defaultValue={variant?.title} maxLength={120} required />
            </label>
            <label>稀有度
              <select name="rarity" defaultValue={variant?.rarity ?? "STANDARD"}>
                {Object.entries(rarityLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
              </select>
            </label>
            <label>展示顺序
              <input name="displayOrder" type="number" min={0} max={2147483647} step={1}
                defaultValue={variant?.displayOrder ?? 0} required />
            </label>
            {isStoredBlindBoxVariantImageUri(variant?.publicImageUri ?? null) ? (
              <p>当前使用已上传图片，可在款式列表更换。</p>
            ) : (
              <label>款式图片链接（选填）
                <input name="publicImageUri" type="url" defaultValue={variant?.publicImageUri ?? ""} maxLength={1024} />
              </label>
            )}
          </fieldset>
          {mutation.isError && <WarehouseRequestError error={mutation.error} />}
          <div className="bb-warehouse-actions">
            <button className="bb-warehouse-primary" type="submit" disabled={disabled}>
              {mutation.isPending ? "正在保存…" : "保存款式"}
            </button>
            <button type="button" disabled={disabled} onClick={() => selectForm(null)}>取消</button>
          </div>
        </form>
      )}
      {notice && <p className="bb-warehouse-notice" role="status">{notice}</p>}
      {editing === null && uploading === null && mutation.isError && <WarehouseRequestError error={mutation.error} />}
      {variants.length === 0 ? <p className="bb-warehouse-empty">还没有款式。</p> : (
        <ul className="bb-warehouse-list">
          {variants.map((row) => (
            <li key={row.variantId} className="bb-warehouse-row">
              <div>
                <strong>{row.title}</strong>
                <p>{rarityLabels[row.rarity]} · 在池实物 {row.inventoryCount} 件
                  {row.initialQuantity !== null ? " · 初始件数 " + row.initialQuantity : ""}
                </p>
              </div>
              <div className="bb-warehouse-actions">
                <button type="button" disabled={disabled} aria-expanded={uploading === row.variantId}
                  onClick={() => selectUpload(uploading === row.variantId ? null : row.variantId)}
                  aria-label={`${row.publicImageUri ? "更换图片" : "上传图片"} ${row.title}`}>
                  {row.publicImageUri ? "更换图片" : "上传图片"}
                </button>
                {editable && <>
                  <button type="button" disabled={disabled} onClick={() => selectForm(row.variantId)}
                    aria-label={"修改款式 " + row.title}>修改</button>
                  <button type="button" disabled={disabled || row.inventoryCount > 0} onClick={() => remove(row)}
                    aria-label={"移除款式 " + row.title}>移除</button>
                </>}
              </div>
              {uploading === row.variantId && (
                <form className="bb-warehouse-form bb-warehouse-image-form" onSubmit={(event) => submitImage(event, row.variantId)}>
                  <label>选择 WebP 图片
                    <input name="image" type="file" accept="image/webp,.webp" required disabled={disabled}
                      aria-describedby="blind-box-image-limit" />
                  </label>
                  <p id="blind-box-image-limit">每款一张，最大 512 KiB。</p>
                  {uploadError && <p className="bb-warehouse-error" role="alert">{uploadError}</p>}
                  {mutation.isError && <WarehouseRequestError error={mutation.error} />}
                  <div className="bb-warehouse-actions">
                    <button className="bb-warehouse-primary" type="submit" disabled={disabled}>
                      {mutation.isPending ? "正在上传…" : "保存图片"}
                    </button>
                    <button type="button" disabled={disabled} onClick={() => selectUpload(null)}>取消</button>
                  </div>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
