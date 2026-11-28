// SPDX-License-Identifier: MIT
/**
 * `GET /lcd/*`: a read-only proxy to the QoreChain REST (LCD) API, which sends no CORS headers. Only an explicit
 * allowlist of GET paths is forwarded; anything else is 403. The upstream sits behind Cloudflare, so the proxy
 * sends a browser-like User-Agent (R2 §0).
 */
import { DEFAULT_USER_AGENT } from "@ebb/sdk";

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Allowed upstream paths. Segments are restricted to safe characters (no `..`, no encoded slashes). */
export const LCD_ALLOWLIST: readonly RegExp[] = [
  /^\/qorechain\/pqc\/v1\/[A-Za-z0-9_]+(\/[A-Za-z0-9_.-]+)*$/,
  /^\/cosmos\/bank\/v1beta1\/balances\/[a-z0-9]+(\/by_denom)?$/,
  /^\/cosmos\/auth\/v1beta1\/accounts\/[a-z0-9]+$/,
];

export function isAllowedLcdPath(path: string): boolean {
  if (path.includes("..") || path.includes("//") || path.includes("%")) return false;
  return LCD_ALLOWLIST.some((re) => re.test(path));
}

export interface LcdResponse {
  status: number;
  contentType: string;
  body: string;
}

const MAX_UPSTREAM_BYTES = 1_000_000;
const SAFE_QUERY_KEY = /^[A-Za-z0-9_.[\]]+$/;

/** Rebuild the query string from parsed pairs so nothing odd is forwarded verbatim. */
export function safeQuery(search: string): string {
  const params = new URLSearchParams(search);
  const out = new URLSearchParams();
  for (const [k, v] of params) {
    if (SAFE_QUERY_KEY.test(k) && v.length <= 256) out.append(k, v);
  }
  const s = out.toString();
  return s ? `?${s}` : "";
}

export async function proxyLcd(
  upstream: string,
  path: string,
  search: string,
  fetchFn: FetchFn = fetch,
  timeoutMs = 10_000,
): Promise<LcdResponse> {
  const url = `${upstream.replace(/\/$/, "")}${path}${safeQuery(search)}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: "GET",
      headers: { accept: "application/json", "user-agent": DEFAULT_USER_AGENT },
      signal: ctl.signal,
    });
    const text = await res.text();
    if (text.length > MAX_UPSTREAM_BYTES) {
      return {
        status: 502,
        contentType: "application/json",
        body: '{"error":"upstream response too large"}',
      };
    }
    return {
      status: res.status,
      contentType: res.headers.get("content-type") ?? "application/json",
      body: text,
    };
  } finally {
    clearTimeout(timer);
  }
}
