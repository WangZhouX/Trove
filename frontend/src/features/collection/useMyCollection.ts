import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useWalletAuth } from "../wallet-auth/WalletAuthProvider";
import { ApiError } from "../../shared/http/apiFetch";
import { getMyCollection } from "./api/getMyCollection";

/** 收藏查询需要一个已签名的钱包会话。 / Collection queries require a signed wallet session. */
export type CollectionSession = NonNullable<ReturnType<typeof useWalletAuth>["session"]>;

/**
 * 按钱包、网络和会话期限隔离收藏查询。 / Scope the collection query to wallet, network and session expiration.
 * @param session 已签名且仍在使用的会话。 / Signed session currently in use.
 * @returns 包含加载、结果与重试能力的查询。 / Query with loading, result, and retry state.
 */
export function useMyCollection(session: CollectionSession) {
  const { expireSession } = useWalletAuth();

  // 令牌只随网络请求发送，收藏查询缓存按当前会话分组。 / Send the token only over the request and scope cached holdings to the session.
  const collection = useQuery({
    queryKey: ["my-collection", session.walletAddress, session.network, session.expiresAt],
    queryFn: ({ signal }) => getMyCollection({ token: session.token, signal }),
    retry: false,
    gcTime: 0,
  });

  useEffect(() => {
    if (collection.error instanceof ApiError && collection.error.status === 401) {
      expireSession(session.token);
    }
  }, [collection.error, expireSession, session.token]);

  return collection;
}
