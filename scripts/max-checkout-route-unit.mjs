import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { MAX_CHECKOUT_PATH, MAX_HOSTNAME, MAX_ORIGIN } from "../src/lib/max/host.ts";
import {
  POST,
  setMaxCheckoutDepsForTests,
  setResolveMaxNativeUserForTests,
} from "../src/app/api/max/checkout/route.ts";

const token = "test-max-bot-token-not-real-0001";
const linkedUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const routeSource = readFileSync(join(process.cwd(), "src/app/api/max/checkout/route.ts"), "utf8");
const checkoutSource = readFileSync(join(process.cwd(), "src/lib/max/checkout.ts"), "utf8");
const buySource = readFileSync(join(process.cwd(), "src/components/max/MaxProductBuyButton.tsx"), "utf8");
const detailSource = readFileSync(join(process.cwd(), "src/components/max/MaxProductDetailView.tsx"), "utf8");
const homeSource = readFileSync(join(process.cwd(), "src/components/max/MaxAuthenticatedHome.tsx"), "utf8");

assert.match(routeSource, /readMaxAuthenticatedPost/);
assert.match(routeSource, /startMaxPracticeCheckout/);
assert.match(checkoutSource, /create_practice_order|createOrder/);
assert.match(checkoutSource, /createPayment/);
assert.match(checkoutSource, /expected_amount_minor/);
assert.doesNotMatch(routeSource, /body\.userId|body\.price|amountMinor/);
assert.match(buySource, /BUY_ACTION_LABEL/);
assert.match(buySource, /FEATURED_CARD_PRIMARY_CTA_CLASS/);
assert.match(buySource, /onRequestLogin/);
assert.match(buySource, /openMaxExternalLink/);
assert.match(detailSource, /MaxProductBuyButton/);
assert.match(detailSource, /compareAtPriceLabel/);
assert.match(detailSource, /line-through/);
assert.ok(
  detailSource.indexOf("<MaxProductBuyButton") < detailSource.indexOf("{listenSlot}"),
  "Buy is rendered before the preview action",
);
assert.match(homeSource, /FEATURED_CARD_SECONDARY_CTA_CLASS/);
assert.match(homeSource, /PREVIEW_ACTION_LABEL/);

function init() {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: '{"id":101}' };
  const data = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  const key = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", key).update(data).digest("hex");
  return Object.entries(fields).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&") + `&hash=${hash}`;
}

function request(body) {
  return new Request(`${MAX_ORIGIN}${MAX_CHECKOUT_PATH}`, {
    method: "POST",
    headers: {
      host: MAX_HOSTNAME,
      origin: MAX_ORIGIN,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

const paidProduct = {
  authorSlug: "author",
  productSlug: "product",
  isFree: false,
  owned: false,
  priceMinor: 9950,
};

process.env.MAX_BOT_TOKEN = token;
let starts = 0;
setResolveMaxNativeUserForTests(async () => ({ ok: true, userId: linkedUserId }));
setMaxCheckoutDepsForTests({
  getProduct: async () => ({ ok: true, product: paidProduct }),
  startCheckout: async (input) => {
    starts += 1;
    assert.equal(input.userId, linkedUserId);
    assert.equal(input.productSlug, "product");
    assert.equal(input.expectedAmountMinor, 9950);
    return { ok: true, paymentLink: "https://pay.example/practice" };
  },
});

try {
  let response = await POST(request({
    initData: init(),
    authorSlug: "author",
    productSlug: "product",
    expectedAmountMinor: 9950,
    idempotencyKey: "11111111-1111-4111-8111-111111111111",
    userId: "browser-user",
    price: 1,
  }));
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.paymentLink, "https://pay.example/practice");
  assert.equal(body.status, "pending");
  assert.equal(starts, 1);

  setResolveMaxNativeUserForTests(async () => ({ ok: true, userId: null }));
  response = await POST(request({
    initData: init(),
    authorSlug: "author",
    productSlug: "product",
    idempotencyKey: "11111111-1111-4111-8111-111111111111",
  }));
  assert.equal(response.status, 403);
  assert.equal(starts, 1);

  setResolveMaxNativeUserForTests(async () => ({ ok: true, userId: linkedUserId }));
  setMaxCheckoutDepsForTests({
    getProduct: async () => ({ ok: true, product: { ...paidProduct, owned: true } }),
    startCheckout: async () => {
      starts += 1;
      return { ok: true, paymentLink: "https://pay.example/practice" };
    },
  });
  response = await POST(request({
    initData: init(),
    authorSlug: "author",
    productSlug: "product",
    idempotencyKey: "11111111-1111-4111-8111-111111111111",
  }));
  assert.equal(response.status, 409);
  assert.equal(starts, 1);

  response = await POST(request({
    initData: init(),
    authorSlug: "author",
    productSlug: "product",
    idempotencyKey: "not-a-uuid",
  }));
  assert.equal(response.status, 400);
} finally {
  setMaxCheckoutDepsForTests(null);
  setResolveMaxNativeUserForTests(null);
}

console.log("max-checkout-route-unit: ok");
