import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { prepareBlindBoxPayment } from "../../features/blind-box/api/prepareBlindBoxPayment";
import type { BlindBoxSeriesDetail } from "../../features/blind-box/blindBoxTypes";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { ApiError } from "../../shared/http/apiFetch";
import {
  blindBoxOrderQueryKey, clearBlindBoxCheckout, readBlindBoxCheckout, rememberBlindBoxCheckout, verifyBlindBoxBuyer,
} from "./blindBoxPaymentSession";
import type { BlindBoxCheckoutIntent, BlindBoxWalletSession } from "./blindBoxPaymentSession";

/**
 * 系列详情展示下单、继续原单或登录入口。 / Displays order start, recovery, or wallet sign-in on a release detail.
 * @param props 当前系列的公开报价与库存。 / Current series' public offer and availability.
 * @returns 当前钱包可用的购买入口。 / Available checkout entry for the current wallet.
 */
export function BlindBoxOrderStart({ series }: { series: BlindBoxSeriesDetail }) {
  const { session, signIn, stage } = useWalletAuth();
  const canStart = series.availability === "AVAILABLE";
  return (
    <div className="blind-box-detail-actions">
      {session ? (
        <SignedInBlindBoxOrderStart key={[session.walletAddress, session.network, series.seriesId].join(":")}
          series={series} session={session} />
      ) : canStart && (
        <button type="button" className="blind-box-button" disabled={stage !== null}
          onClick={() => void signIn()}>连接 Phantom 后购买</button>
      )}
      <Link className="blind-box-button blind-box-button--accent" to="/blind-box/orders">我的盲盒订单</Link>
    </div>
  );
}

/**
 * 为同一公开报价预留一盒，随后打开本人订单核对付款。 / Reserves one box at the displayed price and opens the wallet-owned order to review payment.
 * @param props 当前报价及已授权钱包会话。 / Current offer and authorized wallet session.
 * @returns 下单按钮以及处理中的操作说明。 / Checkout button and progress feedback.
 */
function SignedInBlindBoxOrderStart({ series, session }: { series: BlindBoxSeriesDetail; session: BlindBoxWalletSession }) {
  const { expireSession } = useWalletAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  /** 浏览器未保存时保留当前请求号，仍允许重试，无需重复占位。 / Retain the request key in memory for retries when the browser cannot persist it. */
  const [intent, setIntent] = useState(() => readBlindBoxCheckout(session, series.seriesId));
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const attempt = useRef<AbortController | null>(null);
  useEffect(() => () => attempt.current?.abort(), []);

  /** 抢购请求使用已展示的价格，成功后才显示对应订单。 / Reserve against the shown price and display its order only after success. */
  async function reserve(): Promise<void> {
    if (attempt.current) return;
    const controller = new AbortController();
    attempt.current = controller;
    setPending(true);
    setMessage(null);

    /** 先持久化幂等号，服务器已占位而网络失败时仍能找回。 / Persist the idempotency key before sending so a lost reply never creates a second reservation. */
    const request: BlindBoxCheckoutIntent = readBlindBoxCheckout(session, series.seriesId) ?? intent ?? {
      seriesId: series.seriesId,
      clientRequestId: crypto.randomUUID(),
      expectedPriceLamports: series.priceLamports,
    };
    rememberBlindBoxCheckout(session, request);
    setIntent(request);
    try {
      const { order } = await prepareBlindBoxPayment(session.token, {
        seriesId: request.seriesId,
        clientRequestId: request.clientRequestId,
        expectedPriceLamports: request.expectedPriceLamports,
      }, controller.signal);
      controller.signal.throwIfAborted();
      verifyBlindBoxBuyer(order, session);
      if (order.seriesId !== request.seriesId || order.clientRequestId !== request.clientRequestId ||
          order.priceLamports !== request.expectedPriceLamports) throw new Error("服务端订单条款与已核对报价不一致。");

      rememberBlindBoxCheckout(session, { ...request, orderId: order.orderId });
      queryClient.setQueryData(blindBoxOrderQueryKey(session, order.orderId), order);
      void queryClient.invalidateQueries({ queryKey: ["blind-box-series"] });
      void queryClient.invalidateQueries({ queryKey: ["buyer-blind-box-orders", "list", session.walletAddress, session.network] });
      navigate("/blind-box/orders/" + order.orderId);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        expireSession(session.token);
        return;
      }
      // 明确拒绝创建新订单时可重新核对报价，其余情况保留原请求号。
      // Clear only explicit reservation rejections; preserve the original key for ambiguous responses.
      if (error instanceof ApiError && (error.code === "BLIND_BOX_PRICE_CHANGED" ||
          error.code === "BLIND_BOX_STOCK_UNAVAILABLE" || error.code === "BLIND_BOX_NOT_ON_SALE")) {
        clearBlindBoxCheckout(session, request);
        setIntent(null);
        void queryClient.invalidateQueries({ queryKey: ["blind-box-series"] });
      }
      setMessage(error instanceof ApiError ? error.message : "暂时无法预留盲盒，可以重试原请求。");
    } finally {
      if (attempt.current === controller) {
        attempt.current = null;
        if (!controller.signal.aborted) setPending(false);
      }
    }
  }

  if (intent?.orderId) {
    return <Link className="blind-box-button" to={"/blind-box/orders/" + intent.orderId}>继续原订单</Link>;
  }
  if (!intent && series.availability !== "AVAILABLE" && !message) return null;
  return (
    <>
      {(intent || series.availability === "AVAILABLE") && (
        <button type="button" className="blind-box-button" disabled={pending} onClick={() => void reserve()}>
          {pending ? "正在预留…" : intent ? "找回原订单" : "购买 1 盒"}
        </button>
      )}
      {message && <p className="blind-box-payment-note" role="alert">{message}</p>}
    </>
  );
}
