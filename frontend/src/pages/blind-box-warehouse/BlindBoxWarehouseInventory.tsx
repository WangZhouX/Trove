import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { addWarehouseBlindBoxInventory } from "../../features/blind-box-warehouse/api/addWarehouseBlindBoxInventory";
import { deleteWarehouseBlindBoxInventory } from "../../features/blind-box-warehouse/api/deleteWarehouseBlindBoxInventory";
import { listWarehouseBlindBoxInventory } from "../../features/blind-box-warehouse/api/listWarehouseBlindBoxInventory";
import { updateWarehouseBlindBoxInventory } from "../../features/blind-box-warehouse/api/updateWarehouseBlindBoxInventory";
import type {
  WarehouseBlindBoxCategory,
  WarehouseBlindBoxIdentityKind,
  WarehouseBlindBoxInventory,
  WarehouseBlindBoxInventoryStatus,
  WarehouseBlindBoxVariant,
} from "../../features/blind-box-warehouse/warehouseBlindBoxTypes";
import { ApiError } from "../../shared/http/apiFetch";

/** 库存分页大小和状态文案。 / Inventory page size and operator-facing states. */
const pageSize = 10;
const statusLabels: Record<WarehouseBlindBoxInventoryStatus, string> = {
  AVAILABLE: "可分配",
  ALLOCATED: "已分配",
  ISSUED: "已发放",
};

/** 编辑器区别首次登记、关联和就地更正。 / Editor modes for entry, enrollment, and correction. */
type InventoryEditor =
  | { mode: "new" }
  | { mode: "existing" }
  | { mode: "edit"; item: WarehouseBlindBoxInventory };

/** 保存或刷新反馈。 / Save and refresh feedback. */
type InventoryFeedback = { text: string; error: boolean };

interface BlindBoxWarehouseInventoryProps {
  /** 当前库管会话令牌，只用来调用后端。 / Current operator token, used only for backend calls. */
  token: string;
  /** 当前系列编号。 / Current release ID. */
  seriesId: string;
  /** 同批次的款式，用于库存查询与分配。 / Current release variants for filtering and enrollment. */
  variants: WarehouseBlindBoxVariant[];
  /** 草稿阶段允许更正库内记录。 / Draft state allows warehouse edits. */
  editable: boolean;
  /** 不含令牌的钱包与网络缓存范围。 / Wallet and network cache scope without bearer credentials. */
  queryScope: readonly string[];
  /** 处理会话失效或权限撤销，返回是否已处理。 / Handle invalid sessions or revoked roles and report whether handled. */
  onAuthError(error: unknown): boolean;
  /** 库存变化后刷新系列摘要、款式与发布预览。 / Refresh the series, variants, and preview after a stock change. */
  onChanged(): Promise<void>;
  /** 当前工作台正在处理跨区域操作时锁定表单。 / Disable editors during another workspace operation. */
  locked: boolean;
}

/**
 * 读取浏览器表单中的文本。 / Read a trimmed textual form value.
 * @param data 当前提交的表单 / submitted form
 * @param field HTML 字段名 / HTML field name
 * @returns 去掉外侧空白的文本 / trimmed text
 */
function fieldValue(data: FormData, field: string) {
  const value = data.get(field);
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 列出逐件奖池库存，并在草稿时提供登记、关联、更正与移出。 / List individual prizes and allow intake, enrollment, correction, and removal on drafts.
 * @param props 当前会话、系列、权限状态与刷新回调。 / Current session, release, permission state, and refresh callbacks.
 * @returns 逐件库存管理区域。 / Per-item inventory section.
 */
export function BlindBoxWarehouseInventory({
  token, seriesId, variants, editable, queryScope, onAuthError, onChanged, locked,
}: BlindBoxWarehouseInventoryProps) {
  const queryClient = useQueryClient();

  // 当前页、筛选、表单与移出确认都限定在这个系列组件实例。 / Keep page, filters, form, and removal confirmation within this release instance.
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<WarehouseBlindBoxInventoryStatus | "">("");
  const [variantFilter, setVariantFilter] = useState("");
  const [editor, setEditor] = useState<InventoryEditor | null>(null);
  const [removeTarget, setRemoveTarget] = useState<WarehouseBlindBoxInventory | null>(null);
  const [feedback, setFeedback] = useState<InventoryFeedback | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef<AbortController | null>(null);

  // 缓存键按会话和系列分开，切换身份时不会继承原入库数据。 / Scope cache keys to the session and release to isolate warehouse records.
  const inventoryKey = [...queryScope, "inventory", seriesId] as const;
  const inventory = useQuery({
    queryKey: [...inventoryKey, page, variantFilter, status],
    queryFn: ({ signal }) => listWarehouseBlindBoxInventory(token, seriesId, {
      page,
      size: pageSize,
      variantId: variantFilter || undefined,
      status: status || undefined,
    }, signal),
    retry: false,
    gcTime: 0,
  });

  useEffect(() => {
    if (inventory.error) onAuthError(inventory.error);
  }, [inventory.error, onAuthError]);

  // 当前页面离开后取消响应，防止旧操作刷新新会话。 / Cancel pending responses when leaving so they cannot refresh a different session.
  useEffect(() => () => inFlight.current?.abort(), []);

  const unavailable = locked || saving;
  const activeItem = editor?.mode === "edit" ? editor.item : undefined;

  /**
   * 受保护地提交一个库存操作，并刷新本页和父页面。 / Apply one inventory mutation and refresh this page and its parent.
   * @param operation 使用操作信号发出已认证请求 / authenticated request receiving an abort signal
   * @param message 已完成的操作提示 / operation completion message
   * @param removing 当前调用是否移出本页最后一条记录 / whether removing the last item on this page
   */
  async function applyChange(operation: (signal: AbortSignal) => Promise<unknown>, message: string, removing = false) {
    if (inFlight.current || locked || !editable) return;
    const request = new AbortController();
    inFlight.current = request;
    setSaving(true);
    setFeedback(null);

    try {
      await operation(request.signal);
      if (request.signal.aborted) return;
      if (removing && inventory.data?.items.length === 1) {
        setPage((current) => Math.max(1, current - 1));
      }
      setEditor(null);
      setRemoveTarget(null);
      setFeedback({ text: message, error: false });
      await Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: inventoryKey }),
        onChanged(),
      ]);
    } catch (error) {
      if (request.signal.aborted || onAuthError(error)) return;
      setFeedback({
        text: error instanceof ApiError ? error.message : "库存操作失败，请重试。",
        error: true,
      });
      // 冲突后重新读取仓库状态，保留所填表单以便修正。 / Reload after conflicts while keeping entered values available for correction.
      if (error instanceof ApiError && error.status === 409) {
        void Promise.allSettled([
          queryClient.invalidateQueries({ queryKey: inventoryKey }),
          onChanged(),
        ]);
      }
    } finally {
      inFlight.current = null;
      if (!request.signal.aborted) setSaving(false);
    }
  }

  /**
   * 从当前表单提交实物登记、关联或更正。 / Submit intake, enrollment, or a correction from the current form.
   * @param event 浏览器表单提交事件 / browser form submission event
   */
  function submitInventory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;

    const fields = new FormData(event.currentTarget);
    const variantId = fieldValue(fields, "variantId");
    if (editor.mode === "existing") {
      void applyChange((signal) => addWarehouseBlindBoxInventory(token, seriesId, {
        variantId,
        itemId: fieldValue(fields, "itemId"),
      }, signal), "已关联在库实物。");
      return;
    }

    // 创建空图片字段时省略，显式清空已有图片需要发送 null。 / Omit an empty new image and send null to clear an existing image.
    const publicImageUri = fieldValue(fields, "publicImageUri");
    const details = {
      variantId,
      displayTitle: fieldValue(fields, "displayTitle"),
      verifiedCondition: fieldValue(fields, "verifiedCondition"),
      warehouseLocation: fieldValue(fields, "warehouseLocation"),
    };
    if (editor.mode === "edit") {
      const inventoryId = editor.item.inventoryId;
      void applyChange((signal) => updateWarehouseBlindBoxInventory(token, seriesId, inventoryId, {
        ...details,
        publicImageUri: publicImageUri || null,
      }, signal), "已保存实物更正。");
      return;
    }

    void applyChange((signal) => addWarehouseBlindBoxInventory(token, seriesId, {
      ...details,
      category: fieldValue(fields, "category") as WarehouseBlindBoxCategory,
      identityKind: fieldValue(fields, "identityKind") as WarehouseBlindBoxIdentityKind,
      identityIssuer: fieldValue(fields, "identityIssuer"),
      identityNumber: fieldValue(fields, "identityNumber"),
      publicImageUri: publicImageUri || undefined,
    }, signal), "实物已登记并加入奖池。");
  }

  return (
    <section className="bb-warehouse-panel" aria-labelledby="bb-warehouse-inventory-title">
      <h3 id="bb-warehouse-inventory-title">逐件库存</h3>
      <div className="bb-warehouse-actions">
        <label>筛选款式
          <select value={variantFilter} disabled={unavailable} onChange={(event) => {
            setVariantFilter(event.currentTarget.value);
            setPage(1);
          }}>
            <option value="">全部款式</option>
            {variants.map((variant) => (
              <option key={variant.variantId} value={variant.variantId}>{variant.title}</option>
            ))}
          </select>
        </label>
        <label>筛选库存状态
          <select value={status} disabled={unavailable} onChange={(event) => {
            setStatus(event.currentTarget.value as WarehouseBlindBoxInventoryStatus | "");
            setPage(1);
          }}>
            <option value="">全部状态</option>
            {Object.entries(statusLabels).map(([code, label]) => (
              <option key={code} value={code}>{label}</option>
            ))}
          </select>
        </label>
        <button type="button" disabled={unavailable || inventory.isFetching} onClick={() => void inventory.refetch()}>刷新库存</button>
      </div>

      {editable && (
        <div className="bb-warehouse-actions">
          <button type="button" disabled={unavailable || variants.length === 0} onClick={() => {
            setFeedback(null);
            setRemoveTarget(null);
            setEditor({ mode: "new" });
          }}>登记新实物</button>
          <button type="button" disabled={unavailable || variants.length === 0} onClick={() => {
            setFeedback(null);
            setRemoveTarget(null);
            setEditor({ mode: "existing" });
          }}>关联在库实物</button>
          {variants.length === 0 && <span>添加款式后可登记实物。</span>}
        </div>
      )}

      {editable && editor && (
        <form key={activeItem?.inventoryId ?? editor.mode} className="bb-warehouse-form" onSubmit={submitInventory}>
          <h4>{activeItem ? "更正实物资料" : editor.mode === "existing" ? "关联在库实物" : "登记已验收实物"}</h4>
          <fieldset className="bb-warehouse-fields" disabled={unavailable}>
            <legend>库存资料</legend>
            <label>所属款式
              <select name="variantId" defaultValue={activeItem?.variantId ?? ""} required>
                <option value="" disabled>选择款式</option>
                {variants.map((variant) => (
                  <option key={variant.variantId} value={variant.variantId}>{variant.title}</option>
                ))}
              </select>
            </label>

            {editor.mode === "existing" ? (
              <label>实物档案编号
                <input name="itemId" required maxLength={36}
                  pattern="[A-Fa-f0-9]{8}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{12}"
                  aria-describedby="bb-stock-enroll-hint" />
                <small id="bb-stock-enroll-hint">填写已验收的仓库自有实物档案 UUID。</small>
              </label>
            ) : (
              <>
                {editor.mode === "new" && (
                  <>
                    <label>实物品类
                      <select name="category" defaultValue="TOY" required>
                        <option value="TOY">潮玩</option>
                        <option value="CARD">收藏卡</option>
                      </select>
                    </label>
                    <label>凭据类型
                      <select name="identityKind" defaultValue="ITEM_SERIAL" required>
                        <option value="ITEM_SERIAL">实物序列号</option>
                        <option value="GRADING_CERTIFICATE">鉴定证书</option>
                      </select>
                    </label>
                    <label>签发机构或厂商<input name="identityIssuer" required maxLength={100} /></label>
                    <label>证书或序列号<input name="identityNumber" required maxLength={120} /></label>
                  </>
                )}
                {activeItem && <p>实物档案编号 <code>{activeItem.itemId}</code></p>}
                <label>验收名称<input name="displayTitle" required maxLength={120} defaultValue={activeItem?.displayTitle} /></label>
                <label>验收品相<input name="verifiedCondition" required maxLength={120} defaultValue={activeItem?.verifiedCondition} /></label>
                <label>仓位<input name="warehouseLocation" required maxLength={100} defaultValue={activeItem?.warehouseLocation} /></label>
                <label>公开图片地址（选填）
                  <input name="publicImageUri" maxLength={1024} defaultValue={activeItem?.publicImageUri ?? ""} />
                </label>
              </>
            )}
          </fieldset>
          <div className="bb-warehouse-actions">
            <button type="submit" disabled={unavailable}>{activeItem ? "保存更正" : "加入奖池"}</button>
            <button type="button" disabled={unavailable} onClick={() => setEditor(null)}>取消</button>
          </div>
        </form>
      )}

      {editable && removeTarget && (
        <div className="bb-warehouse-form" role="group" aria-label="确认移出库存">
          <p>将「{removeTarget.displayTitle}」移出奖池？实物档案可供之后关联。</p>
          <div className="bb-warehouse-actions">
            <button type="button" disabled={unavailable} onClick={() => void applyChange(
              (signal) => deleteWarehouseBlindBoxInventory(token, seriesId, removeTarget.inventoryId, signal),
              "实物已移出奖池。",
              true,
            )}>确认移出</button>
            <button type="button" disabled={unavailable} onClick={() => setRemoveTarget(null)}>取消</button>
          </div>
        </div>
      )}

      {feedback && (
        <p className={feedback.error ? "bb-warehouse-error" : undefined} role={feedback.error ? "alert" : "status"}>
          {feedback.text}
        </p>
      )}
      {inventory.isPending && <p role="status">正在加载库存…</p>}
      {inventory.isError && (
        <p className="bb-warehouse-error" role="alert">
          {inventory.error instanceof ApiError ? inventory.error.message : "库存加载失败，请刷新重试。"}
        </p>
      )}
      {inventory.data && (
        <>
          {inventory.data.items.length === 0 ? <p>当前筛选条件下没有库存。</p> : (
            <ul className="bb-warehouse-list">
              {inventory.data.items.map((row) => (
                <li className="bb-warehouse-row" key={row.inventoryId}>
                  <div>
                    <strong>{row.displayTitle}</strong>
                    <p>{variants.find((variant) => variant.variantId === row.variantId)?.title ?? row.variantId}
                      {" · "}{statusLabels[row.status]}{" · "}{row.warehouseLocation}</p>
                    <p>{row.verifiedCondition} · {row.physicalIdentity}</p>
                    <p>实物档案编号 <code>{row.itemId}</code></p>
                  </div>
                  {editable && row.status === "AVAILABLE" && (
                    <div className="bb-warehouse-actions">
                      <button type="button" disabled={unavailable} onClick={() => {
                        setFeedback(null);
                        setRemoveTarget(null);
                        setEditor({ mode: "edit", item: row });
                      }}>更正资料</button>
                      <button type="button" disabled={unavailable} onClick={() => {
                        setFeedback(null);
                        setEditor(null);
                        setRemoveTarget(row);
                      }}>移出奖池</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="bb-warehouse-actions" aria-label="库存分页">
            <button type="button" disabled={unavailable || inventory.isFetching || page <= 1}
              onClick={() => setPage(page - 1)}>上一页</button>
            <span>第 {page} 页，共 {inventory.data.total} 件</span>
            <button type="button" disabled={unavailable || inventory.isFetching || page * pageSize >= inventory.data.total}
              onClick={() => setPage(page + 1)}>下一页</button>
          </div>
        </>
      )}
    </section>
  );
}
