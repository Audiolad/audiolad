import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { buildMaxProductDeepLink } from "../src/lib/max/startapp.ts";
import {
  MAX_PRODUCT_SHARE_BUTTON_LABEL,
  MAX_PRODUCT_SHARE_COPIED_TOAST,
  buildMaxProductShareText,
  readMaxProductShareUrl,
  shareMaxProduct,
} from "../src/lib/max/share-product.ts";

const productId = "11111111-1111-4111-8111-111111111111";
const shareUrl = buildMaxProductDeepLink(productId);
assert.equal(
  shareUrl,
  "https://max.ru/id507305817690_1_bot?startapp=p_11111111111141118111111111111111",
);
assert.equal(readMaxProductShareUrl(shareUrl), shareUrl);
assert.equal(
  readMaxProductShareUrl(
    "https://max.ru/id507305817690_1_bot?startapp=p_11111111111141118111111111111111&utm=1",
  ),
  shareUrl,
);
assert.equal(readMaxProductShareUrl("https://audiolad.ru/practice/meditacii/meditatsiya-na-dengi"), null);
assert.equal(readMaxProductShareUrl("https://max.ru/id507305817690_1_bot?startapp=g_22222222222242228222222222222222"), null);
assert.equal(readMaxProductShareUrl("https://max.ru/other_bot?startapp=p_11111111111141118111111111111111"), null);
assert.equal(readMaxProductShareUrl("javascript:alert(1)"), null);
assert.equal(readMaxProductShareUrl(""), null);

assert.equal(
  buildMaxProductShareText({
    title: "Медитация на деньги",
    subtitle: "На основе метода Дизайн Души",
    shareUrl,
  }),
  `Медитация на деньги\nНа основе метода Дизайн Души\n${shareUrl}`,
);
assert.equal(
  buildMaxProductShareText({
    title: "Медитация на деньги",
    subtitle: null,
    shareUrl,
  }),
  `Медитация на деньги\n${shareUrl}`,
);
assert.equal(MAX_PRODUCT_SHARE_BUTTON_LABEL, "Поделиться");
assert.equal(MAX_PRODUCT_SHARE_COPIED_TOAST, "Ссылка скопирована");

const shareSource = readFileSync(join(process.cwd(), "src/lib/max/share-product.ts"), "utf8");
const buttonSource = readFileSync(
  join(process.cwd(), "src/components/max/MaxProductShareButton.tsx"),
  "utf8",
);
const bridgeSource = readFileSync(join(process.cwd(), "src/lib/max/bridge.ts"), "utf8");
assert.match(shareSource, /shareMaxContent/);
assert.match(shareSource, /copyTextToClipboard/);
assert.match(shareSource, /platform === "desktop"/);
assert.match(buttonSource, /aria-label="Поделиться"/);
assert.match(buttonSource, /data-practice-share-button/);
assert.match(buttonSource, /Ссылка скопирована|MAX_PRODUCT_SHARE_COPIED_TOAST/);
assert.match(buttonSource, /data-max-product-share-toast/);
assert.doesNotMatch(buttonSource, /FEATURED_CARD_SECONDARY_CTA_CLASS/);
assert.match(bridgeSource, /shareMaxContent/);
assert.doesNotMatch(shareSource, /initDataUnsafe|MAX_BOT_TOKEN/);

const originalWindow = globalThis.window;
const originalNavigator = globalThis.navigator;

function installBrowser(overrides = {}) {
  const store = { copied: null };
  globalThis.window = {
    location: { hash: overrides.hash ?? "#WebAppData=payload&WebAppPlatform=ios" },
    WebApp: overrides.webApp ?? {
      initData: "user=%7B%7D",
      platform: "ios",
      version: "25.9.16",
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (value) => {
          store.copied = value;
        },
      },
    },
  });
  return store;
}

try {
  const sharedCalls = [];
  const store = installBrowser({
    webApp: {
      initData: "user=%7B%7D",
      platform: "ios",
      shareMaxContent: async (params) => {
        sharedCalls.push(params);
        return { status: "shared" };
      },
    },
  });
  assert.equal(
    await shareMaxProduct({
      shareUrl,
      title: "Медитация на деньги",
      subtitle: "На основе метода Дизайн Души",
    }),
    "shared",
  );
  assert.equal(sharedCalls.length, 1);
  assert.equal(sharedCalls[0].link, shareUrl);
  assert.match(sharedCalls[0].text, /Медитация на деньги/);
  assert.equal(store.copied, null);

  const cancelled = installBrowser({
    webApp: {
      initData: "user=%7B%7D",
      platform: "android",
      shareMaxContent: async () => ({ status: "cancelled" }),
    },
  });
  assert.equal(
    await shareMaxProduct({
      shareUrl,
      title: "Медитация на деньги",
      subtitle: null,
    }),
    "cancelled",
  );
  assert.equal(cancelled.copied, null);

  const desktop = installBrowser({
    hash: "#WebAppData=payload&WebAppPlatform=desktop",
    webApp: {
      initData: "user=%7B%7D",
      platform: "desktop",
      shareMaxContent: async () => {
        throw new Error("desktop should copy");
      },
    },
  });
  assert.equal(
    await shareMaxProduct({
      shareUrl,
      title: "Медитация на деньги",
      subtitle: null,
    }),
    "copied",
  );
  assert.equal(desktop.copied, shareUrl);

  const missing = installBrowser({
    hash: "",
    webApp: { initData: "", platform: "web" },
  });
  assert.equal(
    await shareMaxProduct({
      shareUrl,
      title: "Медитация на деньги",
      subtitle: null,
    }),
    "copied",
  );
  assert.equal(missing.copied, shareUrl);
} finally {
  globalThis.window = originalWindow;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: originalNavigator,
  });
}

console.log("max-product-share-unit: ok");
