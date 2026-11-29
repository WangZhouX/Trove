import { appConfig } from "../config/appConfig";

/** 后端 HTTP 错误，用于区分未登录、权限不足和其他请求失败。 / Backend HTTP failure used to distinguish sign-in, permissions, and other request errors. */
export class ApiError extends Error {
  /** 后端返回的 HTTP 状态码。 / HTTP status returned by the backend. */
  readonly status: number;

  /** 后端业务错误码，响应未提供时为空。 / Backend error code, absent when omitted by the response. */
  readonly code: string | undefined;

  /**
   * 保存后端响应中的错误信息。 / Preserve the error details from the backend response.
   * @param status HTTP 状态码。 / HTTP status code.
   * @param message 页面可显示的错误说明。 / Error message suitable for display.
   * @param code 可选的业务错误码。 / Optional application error code.
   */
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/** 发往 Trove 后端的 JSON 请求参数。 / Options for a JSON request to the Trove backend. */
interface ApiRequestOptions {
  /** HTTP 方法，省略时使用 GET。 / HTTP method, defaulting to GET. */
  method?: string;
  /** 常规 JSON 数据或照片的原始 Blob。 / Regular JSON data or the raw photo Blob. */
  body?: unknown;
  /** 当前页面内存中的钱包会话令牌。 / Wallet session token held in the current page's memory. */
  token?: string;
  /** 切换钱包或离开页面时取消该请求。 / Cancels the request on wallet switch or page exit. */
  signal?: AbortSignal;
}

/**
 * 发送 Trove HTTP 请求并统一解析失败。 / Sends a Trove HTTP request and handles failures consistently.
 * @param path 后端接口路径，以斜杠开头。 / Backend endpoint path beginning with a slash.
 * @param options 方法、请求体、令牌及取消信号。 / Method, body, token, and cancellation signal.
 * @param accept 接口对应的媒体类型。 / Media types expected from the endpoint.
 * @returns 成功的原始 HTTP 响应。 / Successful raw HTTP response.
 * @throws HTTP 失败抛出 ApiError，网络故障和取消信号交给调用方处理。 / Throws ApiError for HTTP failures and passes network failures and cancellation to the caller.
 */
async function requestApi(path: string, options: ApiRequestOptions, accept: string): Promise<Response> {
  const { method = "GET", body, token, signal } = options;
  const headers = new Headers({ Accept: accept });

  // 私有照片直接发送原始字节，其他请求体按 JSON 编码。 / Send private photos as raw bytes and encode other request bodies as JSON.
  const requestBody = body instanceof Blob ? body : body === undefined ? undefined : JSON.stringify(body);
  if (requestBody !== undefined) {
    headers.set("Content-Type", body instanceof Blob ? body.type || "application/octet-stream" : "application/json");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);

  // 钱包会话随当前请求发送，关闭缓存、Cookie 和重定向。 / Scope the wallet session to this request and disable caching, cookies, and redirects.
  const response = await fetch(`${appConfig.apiBaseUrl.replace(/\/+$/, "")}${path}`, {
    method,
    headers,
    body: requestBody,
    signal,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
  });

  if (!response.ok) {
    // 代理或服务器可能返回非 JSON 错误，保留 HTTP 状态供页面判断。 / Retain the HTTP status even when a proxy or server returns a non-JSON error.
    const error = await response.json().catch(() => null);
    const message = typeof error?.message === "string" ? error.message : `请求失败（${response.status}）`;
    const code = typeof error?.code === "string" ? error.code : undefined;
    throw new ApiError(response.status, message, code);
  }

  return response;
}

/**
 * 请求 Trove 的 JSON 响应，204 对应 void。 / Reads a Trove JSON response, with 204 corresponding to void.
 * @param path 后端接口路径。 / Backend endpoint path.
 * @param options JSON 或原始请求体、令牌与取消信号。 / JSON or raw request body, session token, and cancellation signal.
 * @returns 后端定义的响应数据。 / Backend-defined response data.
 * @throws 后端请求失败时抛出 ApiError。 / Throws ApiError when the backend request fails.
 */
export async function apiFetch<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const response = await requestApi(path, options, "application/json");
  return response.status === 204 ? (undefined as T) : response.json() as Promise<T>;
}

/**
 * 使用当前钱包令牌读取一张私有图片。 / Reads a private image with the current wallet session.
 * @param path 指定图片的后端接口。 / Backend endpoint selecting the image.
 * @param options 钱包会话和取消信号。 / Wallet token and cancellation signal.
 * @returns 供页面创建和释放对象 URL 的图片字节。 / Image bytes for the page to create and revoke an object URL.
 * @throws 后端请求失败时抛出 ApiError。 / Throws ApiError when the backend request fails.
 */
export async function apiFetchBlob(
  path: string,
  options: Pick<ApiRequestOptions, "token" | "signal"> = {},
): Promise<Blob> {
  const response = await requestApi(path, options, "image/jpeg, image/png");
  return response.blob();
}
