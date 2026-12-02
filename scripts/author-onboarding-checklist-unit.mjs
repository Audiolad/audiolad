#!/usr/bin/env node

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { AUTHOR_DEFAULT_AVATAR_PATH } from "../src/lib/authors/brand-assets.ts";
import { hasUserAuthorAvatar } from "../src/lib/authors/has-user-avatar.ts";
import {
  evaluatePublishReadiness,
  validatePublishRequirements,
} from "../src/lib/author-products/publish.ts";
import {
  COMMERCIAL_ONBOARDING_CHECKLIST_STEP_IDS,
  COMMERCIAL_ONBOARDING_REQUIRED_STEP_COUNT,
  DEFAULT_COMMERCIAL_ONBOARDING_CAPABILITIES,
  evaluateCommercialOnboardingChecklist,
  resolveCommercialApplicationStatus,
} from "../src/lib/author-dashboard/commercial-onboarding.ts";
import {
  AUTHOR_ONBOARDING_STEP_COUNT,
  buildAuthorOnboardingStorageKey,
  evaluateAuthorOnboardingChecklist,
  focusProductSuitabilityScore,
  getAuthorOnboardingJourneyProgress,
  hasAnyPublishedAuthorProduct,
  isAuthorProfileMinimumComplete,
  isFreeOnboardingReadyForCommercial,
  isPublishedFreeProductForOnboarding,
  parseAuthorOnboardingShellCollapsedPreference,
  parseAuthorOnboardingUiPreference,
  resolveAuthorOpportunitiesShellExpanded,
  selectFocusProduct,
  serializeAuthorOnboardingUiPreference,
} from "../src/lib/author-dashboard/onboarding-checklist.ts";
import {
  AUTHOR_TELEGRAM_CHAT_NAME,
  AUTHOR_TELEGRAM_CHAT_URL,
} from "../src/lib/authors/community.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

function basePractice(overrides = {}) {
  return {
    id: "practice-1",
    author_id: "author-1",
    title: "Практика",
    slug: "praktika",
    subtitle: null,
    description: "Описание практики для слушателей.",
    format: "Медитация",
    duration_minutes: 10,
    price: 0,
    is_free: true,
    cover_url: "https://cdn.example/cover.jpg",
    use_shared_cover: true,
    audio_url: null,
    status: "draft",
    currency: "RUB",
    published_at: null,
    listening_notice_enabled: false,
    listening_notice_title: "",
    listening_notice_text: "",
    created_at: "2026-07-01T10:00:00.000Z",
    updated_at: "2026-07-01T10:00:00.000Z",
    ...overrides,
  };
}

function baseAudio(overrides = {}) {
  return {
    id: "audio-1",
    practice_id: "practice-1",
    title: "Трек 1",
    description: null,
    audio_path: "practices/a/audio.mp3",
    cover_url: null,
    duration_seconds: 120,
    original_file_name: "audio.mp3",
    file_size_bytes: 1000,
    position: 1,
    is_preview: false,
    status: "draft",
    created_at: "2026-07-01T10:00:00.000Z",
    updated_at: "2026-07-01T10:00:00.000Z",
    ...overrides,
  };
}

function readyReadiness(activeTopicCount = 1, accessStatus = "free") {
  return evaluatePublishReadiness(basePractice(), [baseAudio()], {
    accessStatus,
    activeTopicCount,
  });
}

function readyPaidReadiness(activeTopicCount = 1) {
  return evaluatePublishReadiness(
    basePractice({
      is_free: false,
      price: 990,
    }),
    [baseAudio()],
    {
      accessStatus: "commercial",
      activeTopicCount,
    },
  );
}

function completeProfile() {
  return {
    short_positioning: "Позиционирование",
    full_bio: "О себе",
    avatar_url: "https://cdn.example/avatar.jpg",
  };
}

function evaluateCommercial(overrides = {}) {
  return evaluateCommercialOnboardingChecklist({
    authorSlug: "demo-author",
    accessStatus: "free",
    freeGateReady: true,
    products: [],
    campaigns: [],
    capabilities: DEFAULT_COMMERCIAL_ONBOARDING_CAPABILITIES,
    ...overrides,
  });
}

function partialReadiness() {
  return evaluatePublishReadiness(
    basePractice({
      // description present so visible progress > 0; cover/audio/topics still missing
      cover_url: null,
    }),
    [],
    {
      accessStatus: "free",
      activeTopicCount: 0,
    },
  );
}

function emptyDraftReadiness() {
  return evaluatePublishReadiness(
    basePractice({
      title: "Новый черновик",
      slug: "novyi-chernovik",
      description: "",
      format: null,
      cover_url: null,
    }),
    [],
    {
      accessStatus: "free",
      activeTopicCount: 0,
    },
  );
}

function product(overrides = {}, readiness = emptyDraftReadiness()) {
  return {
    id: "practice-1",
    title: "Практика",
    slug: "praktika",
    status: "draft",
    is_free: true,
    price: 0,
    updated_at: "2026-07-01T10:00:00.000Z",
    readiness,
    ...overrides,
  };
}

function testHasUserAuthorAvatar() {
  assert.equal(hasUserAuthorAvatar({}), false);
  assert.equal(
    hasUserAuthorAvatar({ avatar_url: AUTHOR_DEFAULT_AVATAR_PATH }),
    false,
  );
  assert.equal(
    hasUserAuthorAvatar({
      avatar_url: "https://cdn.example/brand/author-default-avatar.png",
    }),
    false,
  );
  assert.equal(
    hasUserAuthorAvatar({
      avatar_url: "https://cdn.example/authors/a/avatar.jpg",
    }),
    true,
  );
  assert.equal(
    hasUserAuthorAvatar({
      avatar_path: "authors/a/avatar.webp",
    }),
    true,
  );
  assert.equal(
    hasUserAuthorAvatar({
      avatar_image: {
        version: 1,
        versionId: "v1",
        profile: "avatar",
        sourceWidth: 400,
        sourceHeight: 400,
        variants: {
          md: {
            path: "authors/a/avatar-md.webp",
            width: 256,
            height: 256,
            byteSize: 1000,
            mimeType: "image/webp",
          },
        },
      },
    }),
    true,
  );
}

function testProfileMinimum() {
  assert.equal(isAuthorProfileMinimumComplete({}), false);
  assert.equal(
    isAuthorProfileMinimumComplete({
      short_positioning: "Помогаю со сном",
      full_bio: "Подробно о себе",
      avatar_url: AUTHOR_DEFAULT_AVATAR_PATH,
    }),
    true,
  );
  assert.equal(
    isAuthorProfileMinimumComplete({
      short_positioning: "Помогаю со сном",
      full_bio: "Подробно о себе",
      avatar_url: "https://cdn.example/avatar.jpg",
    }),
    true,
  );
  assert.equal(
    isAuthorProfileMinimumComplete({
      short_positioning: "   ",
      full_bio: "Подробно о себе",
      avatar_url: "https://cdn.example/avatar.jpg",
    }),
    true,
  );
}

function testPublishReadinessShared() {
  const empty = evaluatePublishReadiness(
    basePractice({
      description: "",
      cover_url: null,
      format: null,
    }),
    [],
    { accessStatus: "free", activeTopicCount: 0 },
  );

  assert.equal(empty.ok, false);
  assert.equal(
    empty.requirements.find((item) => item.key === "description")?.ok,
    undefined,
  );
  assert.equal(
    empty.requirements.find((item) => item.key === "audio")?.ok,
    false,
  );

  const ready = readyReadiness(1);
  assert.equal(ready.ok, true);
  assert.equal(ready.completedCount, ready.totalCount);

  const legacy = validatePublishRequirements(
    basePractice({ description: "" }),
    [baseAudio()],
    "free",
  );
  assert.equal(legacy.ok, true);

  const withTopics = validatePublishRequirements(
    basePractice(),
    [baseAudio()],
    "free",
    0,
  );
  assert.equal(withTopics.ok, true);
}

function testFocusProductSelection() {
  const emptyDraft = product(
    {
      id: "empty",
      title: "Пустой",
      updated_at: "2026-07-20T10:00:00.000Z",
    },
    emptyDraftReadiness(),
  );
  const almostReady = product(
    {
      id: "almost",
      title: "Почти готов",
      updated_at: "2026-07-01T10:00:00.000Z",
    },
    partialReadiness(),
  );
  const publishReady = product(
    {
      id: "ready",
      title: "Готов",
      updated_at: "2026-06-01T10:00:00.000Z",
    },
    readyReadiness(),
  );

  const focus = selectFocusProduct([emptyDraft, almostReady, publishReady]);
  assert.equal(focus?.id, "ready");

  const focusWithoutReady = selectFocusProduct([emptyDraft, almostReady]);
  assert.equal(focusWithoutReady?.id, "empty");

  assert.ok(
    focusProductSuitabilityScore(publishReady) >
      focusProductSuitabilityScore(emptyDraft),
  );
}

function evaluate(overrides = {}) {
  return evaluateAuthorOnboardingChecklist({
    authorId: "author-1",
    authorSlug: "demo-author",
    profile: {},
    products: [],
    campaigns: [],
    ...overrides,
  });
}

function testEmptyAuthor() {
  const state = evaluate();
  assert.equal(state.completedCount, 0);
  assert.equal(state.complete, false);
  assert.equal(state.readyForCommercial, false);
  assert.equal(state.steps[0].completed, false);
  assert.equal(state.steps[0].active, true);
  assert.equal(state.steps[0].ctaLabel, "Оформить страницу");
}

function testPartialAndFullProfile() {
  const partial = evaluate({
    profile: {
      short_positioning: "Позиционирование",
      full_bio: "",
      avatar_url: "https://cdn.example/avatar.jpg",
    },
  });
  assert.equal(partial.steps[0].completed, true);
  assert.equal(partial.steps[0].active, false);
  assert.equal(partial.steps[0].ctaLabel, "Открыть страницу автора");
  assert.equal(partial.steps[1].active, true);

  const full = evaluate({
    profile: {
      short_positioning: "Позиционирование",
      full_bio: "О себе",
      avatar_url: "https://cdn.example/avatar.jpg",
    },
  });
  assert.equal(full.steps[0].completed, true);
  assert.equal(full.steps[1].active, true);
}

function testAnyMeaningfulProfileContent() {
  const cases = [
    ["empty profile", {}, false],
    ["only real avatar", { avatar_url: "https://cdn.example/avatar.jpg" }, true],
    ["only positioning", { short_positioning: "  Помогаю со сном  " }, true],
    ["only bio", { full_bio: "  Подробно о себе  " }, true],
    ...["", null].map((short_positioning) => [
      `Kalinin with positioning ${JSON.stringify(short_positioning)}`,
      {
        avatar_url: "https://cdn.example/avatar.jpg",
        full_bio: "Подробно о себе",
        short_positioning,
      },
      true,
    ]),
    [
      "brand default avatar with empty texts",
      {
        avatar_url: AUTHOR_DEFAULT_AVATAR_PATH,
        short_positioning: "",
        full_bio: "",
      },
      false,
    ],
    [
      "fixture avatar with empty texts",
      {
        avatar_url: "https://cdn.example/avatar.jpg",
        avatar_image: {
          _audiolad_fixture: {
            test_fixture: true,
            namespace: "author-onboarding",
            run_id: "profile-minimum",
          },
        },
      },
      false,
    ],
    [
      "whitespace-only texts without avatar",
      { short_positioning: " \t\n ", full_bio: " \n\t " },
      false,
    ],
  ];

  for (const [label, profile, completed] of cases) {
    assert.equal(isAuthorProfileMinimumComplete(profile), completed, label);
    const step = evaluate({ profile }).steps[0];
    assert.equal(step.completed, completed, label);
    assert.equal(step.active, !completed, label);
    assert.equal(
      step.ctaLabel,
      completed ? "Открыть страницу автора" : "Оформить страницу",
      label,
    );
    assert.equal(
      step.ctaHref,
      completed
        ? "/authors/demo-author"
        : "/author-dashboard/profile?author=demo-author",
      label,
    );
    assert.equal(step.ctaExternal, completed, label);
  }
}

function testFreeProductGate() {
  const paidOnly = evaluate({
    profile: {
      short_positioning: "Позиционирование",
      full_bio: "О себе",
      avatar_url: "https://cdn.example/avatar.jpg",
    },
    products: [
      product(
        {
          id: "paid",
          is_free: false,
          status: "draft",
        },
        emptyDraftReadiness(),
      ),
    ],
  });
  assert.equal(paidOnly.steps[1].completed, false);
  assert.equal(paidOnly.hasNonArchivedPaidOnlyProducts, true);
  assert.match(paidOnly.steps[1].hint ?? "", /бесплатный продукт/i);

  const freeDraft = evaluate({
    profile: {
      short_positioning: "Позиционирование",
      full_bio: "О себе",
      avatar_url: "https://cdn.example/avatar.jpg",
    },
    products: [product({}, emptyDraftReadiness())],
  });
  assert.equal(freeDraft.steps[1].completed, true);
  assert.equal(freeDraft.steps[2].completed, false);
  assert.equal(freeDraft.steps[2].active, true);
}

function testPreparePublishPromotionAndComplete() {
  const profile = {
    short_positioning: "Позиционирование",
    full_bio: "О себе",
    avatar_url: "https://cdn.example/avatar.jpg",
  };

  const partialDraft = evaluate({
    profile,
    products: [product({}, partialReadiness())],
  });
  assert.equal(partialDraft.steps[2].completed, false);
  assert.ok((partialDraft.steps[2].readiness?.completedCount ?? 0) > 0);
  assert.ok(
    (partialDraft.steps[2].readiness?.completedCount ?? 0) <
      (partialDraft.steps[2].readiness?.totalCount ?? 1),
  );

  const publishReadyDraft = evaluate({
    profile,
    products: [product({ status: "draft" }, readyReadiness())],
  });
  assert.equal(publishReadyDraft.steps[2].completed, true);
  assert.equal(publishReadyDraft.steps[3].completed, false);
  assert.equal(publishReadyDraft.steps[3].active, true);

  const published = evaluate({
    profile,
    products: [
      product(
        {
          status: "published",
          updated_at: "2026-07-10T10:00:00.000Z",
        },
        readyReadiness(),
      ),
    ],
  });
  assert.equal(published.steps[3].completed, true);
  assert.equal(published.steps[3].ctaLabel, "Открыть страницу продукта");
  assert.equal(published.steps[4].completed, false);

  const unpublished = evaluate({
    profile,
    products: [
      product(
        {
          status: "unpublished",
        },
        readyReadiness(),
      ),
    ],
  });
  assert.equal(unpublished.steps[3].completed, false);

  const archived = evaluate({
    profile,
    products: [
      product(
        {
          status: "archived",
          is_free: true,
        },
        readyReadiness(),
      ),
    ],
  });
  assert.equal(archived.steps[1].completed, false);
  assert.equal(archived.steps[3].completed, false);

  const withActivePromo = evaluate({
    profile,
    products: [
      product(
        {
          id: "practice-1",
          status: "published",
        },
        readyReadiness(),
      ),
    ],
    campaigns: [
      {
        id: "campaign-1",
        status: "active",
        practice_id: "practice-1",
        practice_status: "published",
      },
    ],
  });
  assert.equal(withActivePromo.complete, true);
  assert.equal(withActivePromo.completedCount, 5);

  const inactivePromo = evaluate({
    profile,
    products: [
      product(
        {
          id: "practice-1",
          status: "published",
        },
        readyReadiness(),
      ),
    ],
    campaigns: [
      {
        id: "campaign-archived",
        status: "archived",
        practice_id: "practice-1",
        practice_status: "published",
      },
      {
        id: "campaign-stale",
        status: "active",
        practice_id: "practice-1",
        practice_status: "unpublished",
      },
    ],
  });
  assert.equal(inactivePromo.steps[4].completed, false);
}

function testPublishedAudioPostCompletesOnboardingPublish() {
  const profile = {
    short_positioning: "Позиционирование",
    full_bio: "О себе",
    avatar_url: "https://cdn.example/avatar.jpg",
  };

  assert.equal(
    isPublishedFreeProductForOnboarding({
      status: "published",
      is_free: true,
      price: 0,
    }),
    true,
  );
  assert.equal(
    isPublishedFreeProductForOnboarding({
      status: "draft",
      is_free: true,
      price: 0,
    }),
    false,
  );

  const publishedAudioPost = evaluate({
    profile,
    products: [
      product(
        {
          id: "audio-post-1",
          title: "Аудиопост",
          slug: "audiopost",
          status: "published",
          is_free: true,
          price: 0,
          product_kind: "audio_post",
          updated_at: "2026-11-21T17:19:59.000Z",
        },
        readyReadiness(),
      ),
    ],
  });

  assert.equal(publishedAudioPost.steps[1].completed, true);
  assert.equal(publishedAudioPost.steps[2].completed, true);
  assert.equal(publishedAudioPost.steps[3].completed, true);
  assert.equal(publishedAudioPost.steps[3].active, false);
  assert.equal(publishedAudioPost.steps[4].completed, false);
  assert.equal(publishedAudioPost.steps[4].active, true);
  assert.equal(publishedAudioPost.completedCount, 4);
  assert.equal(publishedAudioPost.readyForCommercial, false);
  assert.equal(publishedAudioPost.publishedProductId, "audio-post-1");
  assert.equal(publishedAudioPost.publishedProductSlug, "audiopost");
  assert.equal(publishedAudioPost.steps[3].ctaLabel, "Открыть страницу продукта");
  assert.match(publishedAudioPost.steps[3].ctaHref, /audiopost/);

  // Already-published audio_post still completes prepare/publish even if
  // readiness later looks incomplete.
  const publishedWithoutReady = evaluate({
    profile,
    products: [
      product(
        {
          id: "audio-post-2",
          title: "Аудиопост",
          slug: "audiopost-2",
          status: "published",
          is_free: true,
          price: 0,
          product_kind: "audio_post",
        },
        emptyDraftReadiness(),
      ),
    ],
  });
  assert.equal(publishedWithoutReady.steps[2].completed, true);
  assert.equal(publishedWithoutReady.steps[3].completed, true);
  assert.equal(publishedWithoutReady.readyForCommercial, false);
}

function testUiPreferenceStorage() {
  assert.equal(
    buildAuthorOnboardingStorageKey("author-1"),
    "audiolad:author-onboarding:v1:author-1",
  );

  const parsed = parseAuthorOnboardingUiPreference(
    serializeAuthorOnboardingUiPreference({
      collapsed: true,
      dismissed: true,
    }),
  );
  assert.deepEqual(parsed, { collapsed: true, dismissed: true });
  assert.deepEqual(parseAuthorOnboardingUiPreference("not-json"), {
    collapsed: false,
    dismissed: false,
  });

  assert.equal(parseAuthorOnboardingShellCollapsedPreference(null), null);
  assert.equal(parseAuthorOnboardingShellCollapsedPreference("not-json"), null);
  assert.equal(
    parseAuthorOnboardingShellCollapsedPreference(
      JSON.stringify({ dismissed: true }),
    ),
    null,
  );
  assert.equal(
    parseAuthorOnboardingShellCollapsedPreference(
      JSON.stringify({ collapsed: true, dismissed: false }),
    ),
    true,
  );
  assert.equal(
    parseAuthorOnboardingShellCollapsedPreference(
      JSON.stringify({ collapsed: false, dismissed: false }),
    ),
    false,
  );
}

function testAuthorOpportunitiesShell() {
  assert.equal(
    hasAnyPublishedAuthorProduct({
      publishedProductId: null,
      commercial: { publishedPaidProductId: null },
    }),
    false,
  );
  assert.equal(
    hasAnyPublishedAuthorProduct({
      publishedProductId: "free-1",
      commercial: { publishedPaidProductId: null },
    }),
    true,
  );
  assert.equal(
    hasAnyPublishedAuthorProduct({
      publishedProductId: null,
      commercial: { publishedPaidProductId: "paid-1" },
    }),
    true,
  );

  assert.deepEqual(
    getAuthorOnboardingJourneyProgress({
      completedCount: 2,
      totalCount: 5,
      commercial: { completedCount: 1, totalCount: 5 },
    }),
    { completedCount: 3, totalCount: 10 },
  );

  assert.equal(
    resolveAuthorOpportunitiesShellExpanded({
      hasPublishedProduct: false,
      manualCollapsed: null,
    }),
    true,
  );
  assert.equal(
    resolveAuthorOpportunitiesShellExpanded({
      hasPublishedProduct: true,
      manualCollapsed: null,
    }),
    false,
  );
  assert.equal(
    resolveAuthorOpportunitiesShellExpanded({
      hasPublishedProduct: true,
      manualCollapsed: false,
    }),
    true,
  );
  assert.equal(
    resolveAuthorOpportunitiesShellExpanded({
      hasPublishedProduct: false,
      manualCollapsed: true,
    }),
    false,
  );
}

function testSourceGuards() {
  const dashboard = read(
    "src/components/author-dashboard/AuthorDashboardClient.tsx",
  );
  const onboarding = read("src/lib/author-dashboard/onboarding-checklist.ts");
  assert.match(dashboard, /AuthorOnboardingChecklist/);
  assert.match(dashboard, /Чат «\{AUTHOR_TELEGRAM_CHAT_NAME\}» в Telegram/);
  assert.match(dashboard, /AUTHOR_TELEGRAM_CHAT_URL/);
  assert.match(dashboard, /target="_blank"/);
  assert.match(dashboard, /rel="noopener noreferrer"/);
  assert.ok(
    dashboard.indexOf("Присоединиться к чату")
      < dashboard.indexOf("<AuthorOnboardingChecklist"),
    "Telegram card precedes the onboarding checklist",
  );
  assert.equal(AUTHOR_TELEGRAM_CHAT_NAME, "АудиоЛад Авторы");
  assert.equal(AUTHOR_TELEGRAM_CHAT_URL, "https://t.me/+ErmJLvvLQjE4Y2M6");
  assert.equal(AUTHOR_ONBOARDING_STEP_COUNT, 5);
  assert.doesNotMatch(onboarding, /telegram|community/i);
  assert.match(dashboard, /AuthorAccessStatusBanner/);
  assert.match(dashboard, /FREE_AUTHOR_PRODUCTS_EMPTY_STATE/);
  assert.match(dashboard, /Создать бесплатный продукт|ctaLabel/);

  const form = read("src/components/author-dashboard/AuthorProductForm.tsx");
  const initialFormMatch = form.match(
    /function buildInitialForm[\s\S]*?return \{[\s\S]*?isFree:\s*true[\s\S]*?\};/,
  );
  assert.ok(initialFormMatch, "buildInitialForm defaults isFree: true");

  const publishRoute = read(
    "src/app/api/author/products/[id]/publish/route.ts",
  );
  assert.match(publishRoute, /evaluatePublishReadiness/);
  assert.match(publishRoute, /countActivePracticeTopics/);
  assert.doesNotMatch(publishRoute, /validatePublishRequirements\(/);

  const onboardingApi = read("src/app/api/author/onboarding/route.ts");
  assert.match(onboardingApi, /requireAuthorMembership/);
  assert.match(onboardingApi, /loadAuthorOnboardingChecklistState/);
  assert.match(onboardingApi, /syncAuthorOnboardingUiState/);

  const preferenceStore = read(
    "src/lib/author-dashboard/onboarding-preference-store.ts",
  );
  assert.match(preferenceStore, /readOnboardingShellCollapsedPreference/);
  assert.match(preferenceStore, /writeOnboardingShellCollapsedPreference/);
  assert.match(preferenceStore, /parseAuthorOnboardingShellCollapsedPreference/);
  assert.doesNotMatch(onboardingApi, /force_expanded/);

  const checklistUi = read(
    "src/components/author-dashboard/AuthorOnboardingChecklist.tsx",
  );
  assert.match(checklistUi, /Начните работу на АудиоЛаде/);
  assert.match(checklistUi, /Бесплатный старт/);
  assert.match(checklistUi, /Начните зарабатывать на своих аудиопродуктах/);
  assert.match(checklistUi, /Пока недоступно/);
  assert.match(checklistUi, /Скоро будет доступно/);
  assert.match(checklistUi, /Скрыть сейчас/);
  assert.match(checklistUi, /Показать/);
  assert.match(checklistUi, /Коммерческий старт завершён/);
  assert.doesNotMatch(checklistUi, /Поздравляем/);
  assert.doesNotMatch(checklistUi, /Ваша страница автора полностью готова/);
  assert.doesNotMatch(checklistUi, /Показать стартовый чек-лист/);
  assert.doesNotMatch(checklistUi, /useAuthorOnboardingUiPreference/);
  assert.doesNotMatch(checklistUi, /journeyComplete/);
  assert.match(checklistUi, /localShow/);
  assert.match(checklistUi, /shouldBridgeLegacyOnboardingDismiss/);
  assert.match(
    read("src/lib/author-dashboard/onboarding-preference-store.ts"),
    /readLegacyOnboardingDismissed/,
  );
  assert.match(
    read("src/lib/author-dashboard/onboarding-checklist.ts"),
    /audiolad:author-onboarding:v1:/,
  );
  const commercialSrc = read("src/lib/author-dashboard/commercial-onboarding.ts");
  assert.match(commercialSrc, /evaluateCommercialOnboardingChecklist/);
  assert.match(commercialSrc, /COMMERCIAL_ONBOARDING_REQUIRED_STEP_COUNT = 3/);
  assert.match(
    commercialSrc,
    /Создайте и опубликуйте первый платный продукт/,
  );
  assert.match(
    commercialSrc,
    /Добавьте аудиоматериалы, описание, обложку, установите стоимость и опубликуйте продукт\./,
  );
  assert.doesNotMatch(commercialSrc, /Подготовьте платный продукт к публикации/);
  assert.doesNotMatch(commercialSrc, /Опубликуйте первый платный продукт/);
  assert.doesNotMatch(commercialSrc, /prepare_paid_product/);
  assert.doesNotMatch(commercialSrc, /publish_paid_product/);
  assert.doesNotMatch(checklistUi, /prepare_paid_product/);
  assert.doesNotMatch(checklistUi, /Подготовьте платный продукт к публикации/);
  assert.doesNotMatch(checklistUi, /Опубликуйте первый платный продукт/);
  assert.doesNotMatch(
    commercialSrc,
    /paidPromotionComplete,/,
  );
  assert.match(
    checklistUi,
    /isCommercialOnboardingChecklistStepId/,
  );
  assert.doesNotMatch(checklistUi, /Создайте ссылку для продвижения/);
  assert.doesNotMatch(checklistUi, /Реквизиты для выплат/);
  const loadOnboarding = read(
    "src/lib/author-dashboard/load-onboarding-state.ts",
  );
  assert.match(loadOnboarding, /evaluateCommercialOnboardingChecklist/);
  assert.match(
    loadOnboarding,
    /\.eq\(\s*["']author_id["']\s*,\s*authorId\s*\)/,
  );
  assert.match(loadOnboarding, /payoutProfileHasStoredRequisites/);
  assert.doesNotMatch(
    loadOnboarding,
    /legacyCommercialActive:\s*isAuthorCommercialActiveAccess/,
  );

  const payoutVisual = read("src/lib/author-payout-profiles/status.ts");
  assert.doesNotMatch(
    payoutVisual,
    /if \(input\.legacyCommercialActive\) \{\s*return \{\s*state:\s*"completed"/,
  );
}

const REMOVED_COMMERCIAL_CARD_TITLES = [
  "Подготовьте платный продукт к публикации",
  "Опубликуйте первый платный продукт",
];

function assertThreeStepCommercialPath(section) {
  assert.equal(section.steps.length, 3);
  assert.equal(section.totalCount, COMMERCIAL_ONBOARDING_REQUIRED_STEP_COUNT);
  assert.equal(COMMERCIAL_ONBOARDING_REQUIRED_STEP_COUNT, 3);
  assert.deepEqual(
    section.steps.map((step) => step.id),
    ["commercial_application", "terms_acceptance", "paid_product"],
  );
  assert.deepEqual(
    section.steps.map((step) => step.title),
    [
      "Подайте заявку на коммерческий статус",
      "Примите условия сотрудничества",
      "Создайте и опубликуйте первый платный продукт",
    ],
  );
  assert.equal(
    section.steps[2].description,
    "Добавьте аудиоматериалы, описание, обложку, установите стоимость и опубликуйте продукт.",
  );
  for (const title of REMOVED_COMMERCIAL_CARD_TITLES) {
    assert.equal(
      section.steps.some((step) => step.title === title),
      false,
      title,
    );
  }
}

function testCommercialScenarios() {
  // 1. New author without profile
  const emptyFree = evaluate();
  assert.equal(emptyFree.readyForCommercial, false);
  const gated = evaluateCommercial({ freeGateReady: false });
  assert.equal(gated.unlocked, false);
  assert.equal(gated.progressMode, "gated");
  assert.equal(gated.totalCount, COMMERCIAL_ONBOARDING_REQUIRED_STEP_COUNT);
  assertThreeStepCommercialPath(gated);
  assert.deepEqual(
    gated.steps.map((step) => step.id),
    [...COMMERCIAL_ONBOARDING_CHECKLIST_STEP_IDS],
  );
  assert.equal(gated.steps[0].state, "locked");
  assert.equal(gated.steps[0].statusLabel, "Пока недоступно");

  // 2. Profile complete, no product
  const profileOnly = evaluate({ profile: completeProfile() });
  assert.equal(profileOnly.steps[0].completed, true);
  assert.equal(profileOnly.readyForCommercial, false);

  // 3. Free product created, not ready
  const draftFree = evaluate({
    profile: completeProfile(),
    products: [product({}, emptyDraftReadiness())],
  });
  assert.equal(draftFree.steps[1].completed, true);
  assert.equal(draftFree.steps[2].completed, false);
  assert.equal(draftFree.readyForCommercial, false);

  // 4. Free product ready, not published
  const readyFree = evaluate({
    profile: completeProfile(),
    products: [product({}, readyReadiness())],
  });
  assert.equal(readyFree.steps[2].completed, true);
  assert.equal(readyFree.steps[3].completed, false);
  assert.equal(readyFree.readyForCommercial, false);

  // 5. Free published, no promo — commercial gate opens; promo step still open
  const publishedFree = evaluate({
    profile: completeProfile(),
    products: [
      product(
        {
          status: "published",
          is_free: true,
          price: 0,
        },
        readyReadiness(),
      ),
    ],
  });
  assert.equal(publishedFree.readyForCommercial, true);
  assert.equal(publishedFree.steps[4].completed, false);
  assert.equal(
    isFreeOnboardingReadyForCommercial([
      true,
      true,
      true,
      true,
      false,
    ]),
    true,
  );

  // 5b. Draft free + published paid must NOT unlock commercial
  const draftFreePaidPublished = evaluate({
    profile: completeProfile(),
    products: [
      product({ id: "free-draft", status: "draft", is_free: true, price: 0 }),
      product(
        {
          id: "paid-pub",
          status: "published",
          is_free: false,
          price: 990,
        },
        readyPaidReadiness(),
      ),
    ],
  });
  assert.equal(draftFreePaidPublished.readyForCommercial, false);
  assert.equal(draftFreePaidPublished.steps[3].completed, false);

  // 6. Commercial application form available by default → Подать заявку
  const noApplication = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "free",
  });
  assert.equal(noApplication.unlocked, true);
  assert.equal(noApplication.progressMode, "count");
  assert.equal(noApplication.steps[0].id, "commercial_application");
  assert.equal(noApplication.steps[0].state, "active");
  assert.equal(noApplication.steps[0].actionLabel, "Подать заявку");
  assert.equal(
    noApplication.steps[0].href,
    "/author-dashboard/commercial-application?author=demo-author",
  );
  assert.equal(noApplication.steps[1].state, "locked");
  assert.equal(noApplication.steps[2].state, "locked");
  assertThreeStepCommercialPath(noApplication);

  // Capability off still shows coming_soon
  const formUnavailable = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "free",
    capabilities: {
      ...DEFAULT_COMMERCIAL_ONBOARDING_CAPABILITIES,
      applicationSubmissionAvailable: false,
    },
  });
  assert.equal(formUnavailable.steps[0].state, "coming_soon");
  assert.equal(formUnavailable.steps[0].statusLabel, "Скоро будет доступно");

  // 7. Commercial application submitted / in review
  assert.equal(
    resolveCommercialApplicationStatus({
      accessStatus: "commercial_pending",
    }),
    "in_review",
  );
  const submitted = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "commercial_pending",
  });
  assert.equal(submitted.steps[0].state, "active");
  assert.equal(submitted.steps[0].statusLabel, "На рассмотрении");
  assert.equal(submitted.steps[0].actionLabel, "Смотреть заявку");
  assert.equal(submitted.steps[1].state, "locked");
  assert.equal(submitted.steps[2].state, "locked");
  assertThreeStepCommercialPath(submitted);

  const submittedExplicit = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "commercial_pending",
    applicationStatus: "submitted",
  });
  assert.equal(submittedExplicit.steps[0].statusLabel, "Заявка отправлена");
  assert.equal(submittedExplicit.steps[0].actionLabel, "Смотреть заявку");
  assert.match(
    submittedExplicit.steps[0].description,
    /получили заявку/i,
  );
  assert.equal(
    submittedExplicit.steps[0].hint,
    null,
    "submitted must not duplicate description in yellow hint",
  );

  const draftContinue = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "free",
    applicationStatus: "draft",
  });
  assert.equal(draftContinue.steps[0].actionLabel, "Продолжить заполнение");
  assert.match(
    draftContinue.steps[0].href ?? "",
    /commercial-application\?author=demo-author/,
  );

  const needsChanges = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "commercial_pending",
    applicationStatus: "needs_changes",
    applicationReviewComment: "Уточните формат материалов.",
  });
  assert.equal(needsChanges.steps[0].statusLabel, "Нужно уточнить данные");
  assert.equal(needsChanges.steps[0].actionLabel, "Исправить заявку");
  assert.equal(needsChanges.steps[0].hint, "Уточните формат материалов.");

  const legacyPending = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "commercial_pending",
    legacyPendingWithoutApplication: true,
  });
  assert.equal(legacyPending.steps[0].statusLabel, "На рассмотрении");
  assert.equal(legacyPending.steps[0].actionLabel, undefined);
  assert.equal(legacyPending.steps[0].href, undefined);

  const rejected = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "free",
    applicationStatus: "rejected",
  });
  assert.equal(rejected.steps[0].statusLabel, "Заявка не одобрена");

  // 8–9. After approve: terms open; paid locked until access flips; payout optional
  const approved = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "commercial_onboarding",
    applicationStatus: "approved",
    capabilities: {
      applicationSubmissionAvailable: true,
      payoutDetailsAvailable: true,
      termsAcceptanceAvailable: true,
    },
    payoutDetailsHref: "/author-dashboard/commercial/payout-details",
    termsHref: "/author-dashboard/commercial/terms",
  });
  assert.equal(approved.steps[0].state, "completed");
  assert.equal(approved.steps[0].statusLabel, "Одобрена");
  assert.equal(approved.steps[1].id, "terms_acceptance");
  assert.equal(approved.steps[1].state, "active");
  assert.equal(approved.steps[2].id, "paid_product");
  assert.equal(approved.steps[2].state, "locked");
  assert.match(
    approved.steps[2].hint ?? "",
    /условия сотрудничества/i,
  );
  assert.equal(
    approved.steps.some((step) => step.id === "payout_details"),
    false,
  );
  assert.equal(
    approved.steps.some((step) => step.id === "paid_promotion"),
    false,
  );
  assert.equal(approved.steps.at(-1)?.id, "paid_product");
  assert.equal(approved.steps.at(-1)?.state, "locked");
  assertThreeStepCommercialPath(approved);

  // Explicit application href is respected
  const applyReady = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "free",
    applicationHref: "/author-dashboard/commercial-application",
  });
  assert.equal(applyReady.steps[0].state, "active");
  assert.equal(applyReady.steps[0].actionLabel, "Подать заявку");
  assert.equal(
    applyReady.steps[0].href,
    "/author-dashboard/commercial-application",
  );

  // Requirements met unlocks paid create (payout not required)
  const requirementsMet = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "commercial",
    capabilities: {
      applicationSubmissionAvailable: true,
      payoutDetailsAvailable: true,
      termsAcceptanceAvailable: true,
    },
    payoutDetailsComplete: false,
    payoutProfileStatus: null,
    termsAccepted: true,
  });
  assert.equal(requirementsMet.steps[1].state, "completed");
  assert.equal(requirementsMet.steps[2].id, "paid_product");
  assert.equal(requirementsMet.steps[2].state, "active");
  assert.equal(requirementsMet.steps[2].actionLabel, "Создать платный продукт");
  assert.equal(requirementsMet.completedCount, 2);
  assert.equal(requirementsMet.complete, false);
  assert.equal(
    requirementsMet.steps.some((step) => step.id === "payout_details"),
    false,
  );
  assert.equal(requirementsMet.steps.at(-1)?.id, "paid_product");
  assert.equal(requirementsMet.steps.at(-1)?.state, "active");
  assertThreeStepCommercialPath(requirementsMet);

  // 10. Paid draft created
  const paidDraft = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "commercial",
    capabilities: {
      applicationSubmissionAvailable: true,
      payoutDetailsAvailable: true,
      termsAcceptanceAvailable: true,
    },
    payoutDetailsComplete: false,
    termsAccepted: true,
    products: [
      product(
        {
          id: "paid-1",
          is_free: false,
          status: "draft",
          slug: "paid-praktika",
        },
        emptyDraftReadiness(),
      ),
    ],
  });
  assert.equal(paidDraft.steps[2].state, "active");
  assert.equal(paidDraft.steps[2].actionLabel, "Проверить перед публикацией");
  assert.equal(paidDraft.completedCount, 2);
  assert.equal(paidDraft.complete, false);
  assert.equal(paidDraft.focusPaidProductId, "paid-1");
  assertThreeStepCommercialPath(paidDraft);

  // 11. Paid product previewed / ready to publish
  const paidReady = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "commercial",
    capabilities: {
      applicationSubmissionAvailable: true,
      payoutDetailsAvailable: true,
      termsAcceptanceAvailable: true,
    },
    payoutDetailsComplete: false,
    termsAccepted: true,
    products: [
      product(
        {
          id: "paid-1",
          is_free: false,
          status: "draft",
          slug: "paid-praktika",
        },
        readyPaidReadiness(),
      ),
    ],
  });
  assert.equal(paidReady.steps[2].state, "active");
  assert.equal(paidReady.steps[2].actionLabel, "Перейти к публикации");
  assert.match(paidReady.steps[2].href ?? "", /preview=publish/);
  assert.equal(paidReady.completedCount, 2);
  assert.equal(paidReady.complete, false);
  assertThreeStepCommercialPath(paidReady);

  // 12. First paid product published
  const paidPublished = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "commercial",
    capabilities: {
      applicationSubmissionAvailable: true,
      payoutDetailsAvailable: true,
      termsAcceptanceAvailable: true,
    },
    payoutDetailsComplete: false,
    termsAccepted: true,
    products: [
      product(
        {
          id: "paid-1",
          is_free: false,
          status: "published",
          slug: "paid-praktika",
        },
        readyPaidReadiness(),
      ),
    ],
  });
  assert.equal(paidPublished.steps[2].state, "completed");
  assert.equal(paidPublished.complete, true);
  assert.equal(paidPublished.completedCount, 3);
  assert.equal(paidPublished.totalCount, 3);
  assertThreeStepCommercialPath(paidPublished);
  assert.equal(
    paidPublished.steps.some((step) => step.id === "paid_promotion"),
    false,
  );
  assert.equal(
    paidPublished.steps.some((step) => step.id === "payout_details"),
    false,
  );

  // 13. Promo link and payout do not affect commercial complete
  const paidPromo = evaluateCommercial({
    freeGateReady: true,
    accessStatus: "commercial",
    capabilities: {
      applicationSubmissionAvailable: true,
      payoutDetailsAvailable: true,
      termsAcceptanceAvailable: true,
    },
    payoutDetailsComplete: false,
    payoutProfileStatus: null,
    termsAccepted: true,
    products: [
      product(
        {
          id: "paid-1",
          is_free: false,
          status: "published",
          slug: "paid-praktika",
        },
        readyPaidReadiness(),
      ),
    ],
    campaigns: [
      {
        id: "campaign-paid",
        status: "active",
        practice_id: "paid-1",
        practice_status: "published",
      },
    ],
  });
  assert.equal(paidPromo.complete, true);
  assert.equal(paidPromo.completedCount, 3);
  assert.equal(paidPromo.totalCount, 3);
  assertThreeStepCommercialPath(paidPromo);
}

function testOptionalPayoutChecklistDisplay() {
  const base = {
    freeGateReady: true,
    accessStatus: "commercial_active",
    applicationStatus: "approved",
    termsAccepted: true,
    capabilities: {
      applicationSubmissionAvailable: true,
      payoutDetailsAvailable: true,
      termsAcceptanceAvailable: true,
    },
    products: [
      product(
        {
          id: "paid-1",
          is_free: false,
          status: "published",
          slug: "paid-praktika",
        },
        readyPaidReadiness(),
      ),
    ],
    campaigns: [
      {
        id: "campaign-paid",
        status: "active",
        practice_id: "paid-1",
        practice_status: "published",
      },
    ],
  };

  // 1–2. commercial_active + empty payout / missing promo still complete
  const missing = evaluateCommercial({
    ...base,
    payoutProfileStatus: null,
    legacyCommercialActive: true,
    campaigns: [],
  });
  assert.equal(
    missing.steps.some((step) => step.id === "payout_details"),
    false,
  );
  assert.equal(
    missing.steps.some((step) => step.id === "paid_promotion"),
    false,
  );
  assert.equal(missing.complete, true);
  assert.equal(missing.completedCount, 3);
  assert.equal(missing.totalCount, 3);
  assertThreeStepCommercialPath(missing);

  const emptyDraft = evaluateCommercial({
    ...base,
    payoutProfileStatus: "draft",
    payoutProfileHasStoredRequisites: false,
  });
  assert.equal(emptyDraft.complete, true);

  const verified = evaluateCommercial({
    ...base,
    payoutProfileStatus: "verified",
  });
  assert.equal(verified.complete, true);

  const otherAuthorIgnored = evaluateCommercial({
    ...base,
    authorSlug: "german-semenuk",
    payoutProfileStatus: null,
    campaigns: [],
  });
  assert.equal(otherAuthorIgnored.complete, true);

  assert.equal(missing.complete, verified.complete);
  assert.equal(missing.completedCount, verified.completedCount);
  assert.equal(emptyDraft.completedCount, verified.completedCount);
}

function main() {
  testHasUserAuthorAvatar();
  testProfileMinimum();
  testPublishReadinessShared();
  testFocusProductSelection();
  testEmptyAuthor();
  testPartialAndFullProfile();
  testAnyMeaningfulProfileContent();
  testFreeProductGate();
  testPreparePublishPromotionAndComplete();
  testPublishedAudioPostCompletesOnboardingPublish();
  testUiPreferenceStorage();
  testAuthorOpportunitiesShell();
  testSourceGuards();
  testCommercialScenarios();
  testOptionalPayoutChecklistDisplay();
  console.log("author-onboarding-checklist-unit: ok");
}

main();
