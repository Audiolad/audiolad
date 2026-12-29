import "server-only";

import { POST as createOrder } from "@/app/api/orders/route";
import { POST as createPayment } from "@/app/api/payments/route";
import { createClientFromRequest } from "@/lib/supabase/request-client";

export type MaxCheckoutStartResult =
  | { ok: true; paymentLink: string }
  | { ok: false; reason: string; status: number };

function httpsPaymentLink(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  const payload = await response.json().catch(() => null);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  return payload as Record<string, unknown>;
}

/**
 * Starts the existing web checkout for a linked MAX listener.
 * create_practice_order reads auth.uid(), so the AudioLad session cookie
 * must belong to the same user as the verified MAX identity.
 * The payable amount is resolved on the server; the client amount is only
 * the existing expected-amount guard.
 */
export async function startMaxPracticeCheckout(input: {
  request: Request;
  userId: string;
  productSlug: string;
  expectedAmountMinor: number | null;
  idempotencyKey: string;
}): Promise<MaxCheckoutStartResult> {
  const supabase = await createClientFromRequest(input.request);
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user || user.id !== input.userId) {
    return { ok: false, reason: "session_required", status: 401 };
  }

  const orderResponse = await createOrder(
    new Request(input.request.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: input.request.headers.get("cookie") ?? "",
        "Idempotency-Key": input.idempotencyKey,
      },
      body: JSON.stringify({
        practice_slug: input.productSlug,
        checkout_origin_path: "/max",
        expected_amount_minor: input.expectedAmountMinor,
      }),
    }),
  );
  const orderBody = await readJson(orderResponse);
  if (orderResponse.status === 401) {
    return { ok: false, reason: "session_required", status: 401 };
  }
  const orderId =
    orderBody &&
    typeof orderBody.order === "object" &&
    orderBody.order &&
    typeof (orderBody.order as { id?: unknown }).id === "string"
      ? (orderBody.order as { id: string }).id
      : null;
  if (!orderResponse.ok || !orderId) {
    const reason =
      typeof orderBody?.error === "string" ? orderBody.error : "checkout_unavailable";
    return {
      ok: false,
      reason,
      status: orderResponse.ok ? 502 : orderResponse.status,
    };
  }

  const paymentResponse = await createPayment(
    new Request(input.request.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: input.request.headers.get("cookie") ?? "",
      },
      body: JSON.stringify({ order_id: orderId }),
    }),
  );
  const paymentBody = await readJson(paymentResponse);
  const payment =
    paymentBody && typeof paymentBody.payment === "object" && paymentBody.payment
      ? (paymentBody.payment as { payment_url?: unknown })
      : null;
  const paymentLink = httpsPaymentLink(payment?.payment_url);
  if (!paymentResponse.ok || !paymentLink) {
    const reason =
      typeof paymentBody?.error === "string"
        ? paymentBody.error
        : "checkout_unavailable";
    return {
      ok: false,
      reason,
      status: paymentResponse.ok ? 502 : paymentResponse.status,
    };
  }

  return { ok: true, paymentLink };
}
