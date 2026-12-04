import "server-only";

type ListenApiRoute =
  | "/api/max/rating"
  | "/api/max/listen-stats"
  | "/api/listen/product/[author]/[product]/rating"
  | "/api/listen/product/[author]/[product]/listen-stats";

// Only server-defined codes may reach logs. Never log requests, URLs, headers,
// arbitrary exception messages, or database details (which can contain PII).
const REASONS = new Set([
  "unauthorized", "unlinked", "forbidden", "forbidden_host", "forbidden_origin",
  "invalid_request", "invalid_stars", "rating_not_eligible", "rate_limited",
  "not_found", "internal_error", "storage_unavailable", "service_unavailable",
  "empty_init_data", "payload_too_large", "missing_token", "missing_hash",
  "duplicate_hash", "duplicate_key", "malformed_encoding", "malformed_user",
  "malformed_chat", "missing_user", "missing_user_id", "invalid_auth_date",
  "invalid_hash", "expired", "future", "guest_session_required",
  "guest_session_unavailable", "captcha_unavailable", "captcha_invalid",
  "captcha_required", "guest_rating_claimed",
]);

export function logListenStorageFailure(operation: string, error: unknown): void {
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  const errorCode = typeof code === "string" && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(code)
    ? code
    : "storage_error";
  console.warn("listen_storage_failure", { operation, errorCode });
}

export async function observeListenApi(
  route: ListenApiRoute,
  method: "GET" | "PUT" | "POST",
  action: () => Promise<Response>,
): Promise<Response> {
  let response: Response;
  try {
    response = await action();
  } catch {
    response = Response.json({ error: "internal_error" }, {
      status: 500, headers: { "Cache-Control": "no-store" },
    });
  }
  if (!response.ok) {
    const payload = await response.clone().json().catch(() => null);
    const code = payload?.reason ?? payload?.error;
    console.warn("listen_api_rejected", {
      route, method, status: response.status,
      reason: REASONS.has(code) ? code : "unknown_error",
    });
  }
  return response;
}
