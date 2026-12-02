import { useState } from "react";
import type { FormEvent } from "react";
import type { CreateWarehouseBlindBoxSeriesRequest } from "../../features/blind-box-warehouse/api/createWarehouseBlindBoxSeries";
import type { WarehouseBlindBoxSeries } from "../../features/blind-box-warehouse/warehouseBlindBoxTypes";
import { formatLamports } from "../../shared/format/formatLamports";
import { readField, readWarehouseForm, solToLamports, WarehouseRequestError } from "./BlindBoxWarehouseUi";

/** 草稿表单的现值、请求反馈和写入回调。 / Current draft details, request feedback, and save callback. */
interface SeriesFormProps {
  /** 修改时的已保存草稿，新建时省略。 / Persisted draft when editing, omitted on creation. */
  series?: WarehouseBlindBoxSeries;
  /** 本表单的请求是否正在提交。 / Whether this form is saving. */
  pending: boolean;
  /** 写入请求错误，保留原表单供更正。 / Save error, retaining the form for correction. */
  error: unknown;
  /** 将已校验的表单交给当前请求。 / Submits validated fields to the current request. */
  onSave(request: CreateWarehouseBlindBoxSeriesRequest): void;
}

/**
 * 创建草稿时填写发售资料，保存后才配置奖池。 / Capture release terms before prize setup begins.
 * @param props 已保存的草稿、请求状态及写入动作。 / Saved draft, request state, and submission action.
 * @returns 使用 SOL 文本输入并提交精确 lamports 的表单。 / Form using SOL text and submitting exact lamports.
 */
export function BlindBoxWarehouseSeriesForm({ series, pending, error, onSave }: SeriesFormProps) {
  const [amountError, setAmountError] = useState(false);

  /**
   * 将空白选填字段作为 null，修改草稿时也能清空已保存的文字。 / Sends blank optional fields as null so editors can clear saved values.
   * @param event 来自创建或保存按钮的提交事件。 / Create or save form event.
   */
  function submit(event: FormEvent<HTMLFormElement>) {
    const form = readWarehouseForm(event);
    const priceLamports = solToLamports(readField(form, "priceSol"));
    setAmountError(priceLamports === null);
    if (priceLamports === null || pending) return;

    onSave({
      title: readField(form, "title"),
      priceLamports,
      description: readField(form, "description") || null,
      publicCoverUri: readField(form, "publicCoverUri") || null,
    });
  }

  return (
    <form className="bb-warehouse-form" onSubmit={submit}>
      <fieldset disabled={pending} className="bb-warehouse-fields">
        <label>系列名称
          <input name="title" required maxLength={120} defaultValue={series?.title} />
        </label>
        <label>售价（SOL）
          <input name="priceSol" inputMode="decimal" required placeholder="0.05" maxLength={21}
            aria-invalid={amountError} aria-describedby={amountError ? "bb-warehouse-price-error" : undefined}
            defaultValue={series ? formatLamports(series.priceLamports) : undefined}
            onChange={() => amountError && setAmountError(false)} />
        </label>
        <label className="bb-warehouse-field-wide">封面图片链接（选填）
          <input name="publicCoverUri" type="url" maxLength={1024} defaultValue={series?.publicCoverUri ?? ""} />
        </label>
        <label className="bb-warehouse-field-wide">系列说明（选填）
          <textarea name="description" rows={4} maxLength={500} defaultValue={series?.description ?? ""} />
        </label>
      </fieldset>
      {amountError && <p className="bb-warehouse-error" id="bb-warehouse-price-error" role="alert">
        请输入大于 0 且最多九位小数的有效 SOL 金额，例如 0.05。
      </p>}
      {Boolean(error) && <WarehouseRequestError error={error} />}
      <div className="bb-warehouse-actions">
        <button type="submit" className="bb-warehouse-primary" disabled={pending}>
          {pending ? "正在保存…" : series ? "保存系列资料" : "保存草稿"}
        </button>
      </div>
    </form>
  );
}
