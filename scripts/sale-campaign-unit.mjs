#!/usr/bin/env node
import assert from "node:assert/strict";

import { discountedPriceRubles } from "../src/lib/sale-campaign/discount.ts";
import { applySaleCampaignToResolvedPrice } from "../src/lib/sale-campaign/apply.ts";
import { DEFAULT_NEW_YEAR_SALE_CAMPAIGN } from "../src/lib/sale-campaign/defaults.ts";
import {
  isSaleCampaignActive,
  resolveSaleCampaignPhase,
} from "../src/lib/sale-campaign/window.ts";
import { resolvePracticePrice } from "../src/lib/pricing/resolve.ts";
import { PRICE_SURFACES } from "../src/lib/pricing/types.ts";

const campaign = {
  slug: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.slug,
  title: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.title,
  startAt: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.startAt,
  endAt: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.endAt,
  discountPercent: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.discountPercent,
  authorSlugs: [...DEFAULT_NEW_YEAR_SALE_CAMPAIGN.authorSlugs],
  isEnabled: true,
  timezone: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.timezone,
};

assert.equal(discountedPriceRubles(888, 50), 444);
assert.equal(discountedPriceRubles(499, 50), 250);
assert.equal(discountedPriceRubles(7777, 50), 3889);
assert.equal(discountedPriceRubles(299, 50), 150);
assert.equal(discountedPriceRubles(49, 50), null);
assert.equal(discountedPriceRubles(888, 0), null);

assert.equal(
  resolveSaleCampaignPhase(campaign, new Date("2026-12-28T23:59:59+03:00")),
  "before",
);
assert.equal(
  resolveSaleCampaignPhase(campaign, new Date("2026-12-29T00:00:00+03:00")),
  "during",
);
assert.equal(
  resolveSaleCampaignPhase(campaign, new Date("2026-12-31T23:59:59+03:00")),
  "during",
);
assert.equal(
  resolveSaleCampaignPhase(campaign, new Date("2027-01-01T00:00:00+03:00")),
  "after",
);
assert.equal(
  isSaleCampaignActive(campaign, new Date("2026-12-30T12:00:00+03:00")),
  true,
);

const baseResolved = resolvePracticePrice({
  isFree: false,
  basePrice: 888,
  promotions: [],
  starts: [],
  surface: PRICE_SURFACES.CHECKOUT,
});

const during = applySaleCampaignToResolvedPrice({
  resolved: baseResolved,
  campaign,
  authorSlug: "zoya-petrova",
  now: new Date("2026-12-30T12:00:00+03:00"),
});
assert.equal(during.finalPrice, 444);
assert.equal(during.salePrice, 444);
assert.equal(during.basePrice, 888);

const before = applySaleCampaignToResolvedPrice({
  resolved: baseResolved,
  campaign,
  authorSlug: "zoya-petrova",
  now: new Date("2026-12-28T12:00:00+03:00"),
});
assert.equal(before.finalPrice, 888);
assert.equal(before.salePrice, null);

const after = applySaleCampaignToResolvedPrice({
  resolved: baseResolved,
  campaign,
  authorSlug: "zoya-petrova",
  now: new Date("2027-01-01T00:00:00+03:00"),
});
assert.equal(after.finalPrice, 888);

const otherAuthor = applySaleCampaignToResolvedPrice({
  resolved: baseResolved,
  campaign,
  authorSlug: "other-author",
  now: new Date("2026-12-30T12:00:00+03:00"),
});
assert.equal(otherAuthor.finalPrice, 888);

const cheaperPersonal = resolvePracticePrice({
  isFree: false,
  basePrice: 4999,
  promotions: [
    {
      id: "promo-1",
      practiceId: "p1",
      name: "Личная",
      promotionType: "personal_countdown",
      salePrice: 499,
      startsAt: null,
      endsAt: null,
      durationSeconds: 3600,
      aboveTimerText: null,
      belowButtonText: null,
      isActive: true,
      startToken: "abcdefghijklmnop",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    },
  ],
  starts: [
    {
      id: "start-1",
      promotionId: "promo-1",
      visitorId: "11111111-1111-4111-8111-111111111111",
      userId: null,
      startedAt: "2026-12-30T10:00:00Z",
      expiresAt: "2026-12-30T14:00:00Z",
      salePriceSnapshot: 499,
    },
  ],
  now: new Date("2026-12-30T12:00:00Z"),
  surface: PRICE_SURFACES.CHECKOUT,
});
const keptCheaper = applySaleCampaignToResolvedPrice({
  resolved: cheaperPersonal,
  campaign,
  authorSlug: "sergey-petrov",
  now: new Date("2026-12-30T12:00:00Z"),
});
assert.equal(keptCheaper.finalPrice, 499);

const neverStartedPersonal = resolvePracticePrice({
  isFree: false,
  basePrice: 2999,
  promotions: [
    {
      id: "promo-25",
      practiceId: "a4135654-c565-41da-abe5-9ef7d281aa9f",
      name: "Личная",
      promotionType: "personal_countdown",
      salePrice: 499,
      startsAt: null,
      endsAt: null,
      durationSeconds: 3600,
      aboveTimerText: null,
      belowButtonText: null,
      isActive: true,
      startToken: "c69df8079d1de167226cd637ef8fd9ef",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    },
  ],
  starts: [],
  now: new Date("2026-12-30T12:00:00Z"),
  surface: PRICE_SURFACES.CHECKOUT,
});
assert.equal(neverStartedPersonal.finalPrice, 499);
const keptNeverStarted = applySaleCampaignToResolvedPrice({
  resolved: neverStartedPersonal,
  campaign,
  authorSlug: "sergey-petrov",
  now: new Date("2026-12-30T12:00:00Z"),
});
assert.equal(keptNeverStarted.finalPrice, 499);
assert.equal(keptNeverStarted.basePrice, 2999);

console.log("sale-campaign-unit: ok");
