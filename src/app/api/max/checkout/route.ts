import "server-only";

import { readMaxAuthenticatedPost } from "@/lib/max/authenticated-post";
import { startMaxPracticeCheckout } from "@/lib/max/checkout";
import { getMaxPublishedProduct } from "@/lib/max/product";

export const dynamic = "force-dynamic";
export { setResolveMaxNativeUserForTests } from "@/lib/max/session-binding";

type CheckoutDeps = {
  getProduct?: typeof getMaxPublishedProduct;
  startCheckout?: typeof startMaxPracticeCheckout;
};

let checkoutDeps: CheckoutDeps | null = null;

export function setMaxCheckoutDepsForTests(deps: CheckoutDeps | null) {
  checkoutDeps = deps;
}

function fail(reason: string, status: number) {
  return Response.json(
    { ok: false, reason },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function readExpectedAmountMinor(value: unknown): number | null | undefined {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    return undefined;
  }
  return value;
}

function readIdempotencyKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim();
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      key,
    )
  ) {
    return null;
  }
  return key.toLowerCase();
}

export async function POST(request: Request) {
  const authenticated = await readMaxAuthenticatedPost(request, [
    "authorSlug",
    "productSlug",
  ]);
  if (!authenticated.ok) return authenticated.response;

  const expectedAmountMinor = readExpectedAmountMinor(
    authenticated.body.expectedAmountMinor,
  );
  const idempotencyKey = readIdempotencyKey(authenticated.body.idempotencyKey);
  if (expectedAmountMinor === undefined || !idempotencyKey) {
    return fail("invalid_request", 400);
  }

  const authorSlug = String(authenticated.body.authorSlug).trim();
  const productSlug = String(authenticated.body.productSlug).trim();
  const getProduct = checkoutDeps?.getProduct ?? getMaxPublishedProduct;
  const listed = await getProduct(authorSlug, productSlug, authenticated.userId);
  if (!listed.ok) return fail("storage_unavailable", 503);
  if (!listed.product) return fail("not_found", 404);
  if (listed.product.isFree || listed.product.owned) {
    return fail("not_for_sale", 409);
  }

  const startCheckout = checkoutDeps?.startCheckout ?? startMaxPracticeCheckout;
  const started = await startCheckout({
    request,
    userId: authenticated.userId,
    productSlug: listed.product.productSlug,
    expectedAmountMinor:
      expectedAmountMinor ?? listed.product.priceMinor ?? null,
    idempotencyKey,
  });
  if (!started.ok) return fail(started.reason, started.status);

  return Response.json(
    { ok: true, paymentLink: started.paymentLink, status: "pending" },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
