# ARCHITECTURE.md

Архитектура приложения «АудиоЛад».

## Business: одна функция допуска (28d2b5bb + 96a75b7b)

`resolve_business_track_eligibility` – единственные ворота воспроизведения.
Порядок: правовой движок `resolve_business_track_eligibility_v1` и запрет
`business_track_eligibility_reviews`, затем при включённом флаге
`manual_content_gate` – ручной допуск альбома или артиста по направлению
заведения (явный альбом важнее артиста, непроверенное исключено), затем статус
звука «Допущен» с совпадением идентичности файла. Автодопуск артиста
(`business_artist_sound_auto`) закрывает шаг звука для текущих и будущих
треков, пока у трека нет явного «Не допущен». Права и допуск направления
остаются. Паспорт и анализатор допуск
не записывают. Флаг по умолчанию выключен: кабинет играет как сейчас.

Список кабинета (`loadWorkspaceCatalog`) собирает кандидатов и оставляет только
треки с решением `ELIGIBLE`. При выключенных воротах кандидаты – прежние
`business_space_admissions` или авторы из `catalog-sources.ts`. При включённых –
альбомы `business_content_candidate_albums`. Адаптер порядка #1015
(`currentCabinetAdmission`) только переставляет этот список.

Подписание URL кабинета и SPA повторно вызывает ту же функцию, когда ворота
включены и известна точка. Прослушивание в табло идёт отдельным same-origin
потоком и не подписывает кабинет: браузеру не отдаётся ссылка на весь файл.
Гостевая кофейная полка и onboarding-превью остаются
публичными примерами каталога и этот фильтр не проходят. Публичный каталог не
меняется. Авторские уведомления не отправляются. Миграции подготовлены и к
рабочим базам не применялись.

## Обзор

```
Браузер → Nginx (audiolad.ru) → Next.js :3000 (PM2: audiolad)
              ↓                           ↓
    /auth/v1/, /rest/v1/            proxy.ts (сессия)
              ↓                           ↓
         Supabase Kong              Self-hosted Supabase (Docker)
```

## Физическая инфраструктура

Подтверждённая структура на сервере Timeweb Cloud:

```
Timeweb Cloud
├── Nginx
│   ├── /auth/v1/ → Supabase Kong :8000
│   ├── /rest/v1/ → Supabase Kong :8000
│   └── /         → Next.js :3000
├── PM2
│   └── Next.js, процесс audiolad, порт 3000
└── Docker
    └── self-hosted Supabase
        ├── supabase-kong (API gateway)
        ├── supabase-rest (PostgREST)
        ├── supabase-auth (GoTrue)
        ├── supabase-db (Postgres)
        └── supabase-studio
```

## Основной поток запроса

```
Браузер
  → Nginx
  → Next.js (или Supabase Kong для /auth/v1/ и /rest/v1/)
  → серверная или клиентская логика приложения
  → Supabase
  → база данных
  → ответ пользователю
```

Конкретный путь зависит от маршрута и типа компонента (client component, server component, прокси сессии).

## Слои приложения

| Слой | Расположение | Назначение |
|------|--------------|------------|
| Страницы | `src/app/**/page.tsx` | UI и маршрутизация (App Router) |
| Server Actions | `src/app/**/actions.ts` | Серверные мутации (профиль) |
| Компоненты | `src/components/` | Переиспользуемые UI-блоки |
| Supabase-клиенты | `src/lib/supabase/` | browser, server, proxy |
| Прокси сессии | `proxy.ts` | Точка входа для обновления сессии |
| Статика | `public/` | Изображения, иконки, manifest |

## Маршруты

### Подключены к Supabase

| Маршрут | Тип | Интеграция |
|---------|-----|------------|
| `/auth/sign-up` | client | `supabase.auth.signUp()` |
| `/auth/sign-in` | client | `supabase.auth.signInWithPassword()` |
| `/catalog` | server | Listing через adapter → CatalogCard; legacy fetch всё ещё `practices` |
| `/profile` | server | `getUser()` + чтение `public.profiles` |
| `/profile/edit` | server + action | Чтение профиля, сохранение через Server Action |

### Только UI (демо-данные)

`/`, `/my-practices`, `/favorites`, `/history`, `/downloads`, `/purchases`, `/playlists`, `/playlists/new`, `/playlist/morning-energy`, `/authors`, `/authors/*`, `/author-dashboard`, `/author-dashboard/**`, `/practice/personal-boundaries`, `/player/personal-boundaries`, `/program/inner-support`, `/checkout/personal-boundaries`, `/settings`.

### Плейлисты

- Схема PR1 + CRUD PR2: list/create/rename/delete/visibility.
- Чтение: Server Component + user session + RLS.
- Мутации CRUD: `POST/PATCH/DELETE /api/playlists` (не прямой клиентский CRUD).
- Membership PR3.1: `GET/PUT /api/playlists/membership` + RPC `set_practice_playlist_membership`.
- Entry point добавления: меню `···` в Аудиотеке (`/my-practices`) → `AddToPlaylistSheet`.
- Private add требует entitlement (`resolveProductAccess`); public add — free catalog rules; плейлист не даёт listen-доступ.
- Public slug серверный (`slugifyTitle` + random suffix).
- `/playlists/new` → redirect `/playlists`.
- PR3.2 на production (`fafe6a5`): `/playlists/[id]` — items, listen, delete item.
- PR3.3 на production (`cbd4db1`, release `20260716-042225-cbd4db1`): custom cover + automatic mosaic; CAS `replace_playlist_cover_path`; private `playlist-covers`; sharp 1200×1200 WebP; signed URLs.
- PR4 на production (`d4b9860`, release `20260716-045024-d4b9860`): `POST /api/playlists/[id]/items/[practiceId]/move` + RPC `move_playlist_item` — атомарный ↑↓ swap соседних `playlist_items.position` по `practice_id`; без DnD / полного массива positions.
- PR5 на production (`6a692a2`, release `20260716-053853-6a692a2`): публичная страница `/p/[slug]` — только `visibility=public` + `published_at IS NOT NULL`; RLS+server loader (`cache()`); signed custom cover после gate; auto mosaic; unavailable drift; copy link (public+slug+published_at); без entitlement / save-чужой.
- Stage 1 каталога плейлистов: отдельный listing-поток `class: "playlist"` (не `kind` продукта). Контракт карточки — `PlaylistListingItem` в `src/lib/playlists/listing-contract.ts`. Сохранения — `playlist_saves`, отдельно от `library_saves`. Текущие `/playlists` и `/playlists/[id]` не менять.
- Stage 2: listing-слой `src/lib/playlists/listing.ts` + `GET /api/playlists/catalog` + серверная страница `/playlists/catalog`. В выдаче только `visibility=public` + `published_at` + `listed_at`. Cursor как у продуктового каталога (`listedAtMs:id`). `/playlists/catalog` публичный, личный `/playlists` остаётся private.
- Stage 3A: мобильная витрина UI. `PlaylistCard` принимает только `PlaylistListingItem` (обложка 1:1 или placeholder, title/creator/meta «N аудио · X мин»). `PlaylistGrid` переиспользует IntersectionObserver-паттерн product catalog, но ходит в `/api/playlists/catalog`. `CatalogProductGridCard` не используется.
- Stage 3B.1: save в каталоге плейлистов. `POST/DELETE /api/playlists/saves` через `playlist-saves-api` и существующий `playlist_saves` domain. Гость уходит на `/auth/sign-in?next=/playlists/catalog` без pending save.
- Stage 3B.2: Play в каталоге плейлистов. `PlaylistPlayButton` собирает ту же `public_playlist` queue, что Play All на `/p`, через `buildPublicPlaylistQueue` + `loadPlaylistQueue`. `returnHref=/playlists/catalog`, `navigationPolicy=stay_on_source`. Повторный клик — pause/resume без нового GET. `GET /api/playlists/public/[slug]` — тонкая обёртка `loadPublicPlaylistBySlug`. Product catalog play и queue implementation не менялись.
- Stage 4A: поиск и сортировка `/playlists/catalog`. `q` фильтрует в SQL `playlists.title` и `playlists.description` (ILIKE + существующий `escapeIlikePattern`), затем order / cursor / limit страницы. Creator, авторы треков и topics не ищутся. UI: `PlaylistCatalogSearch` (debounce) и chips `Новые` / `Популярные`. URL: `?q=`, `?sort=popular`. Пустой поиск — «Ничего не нашлось». Topic/access/duration filters не входят в этот этап.
- Stage 4B.1: темы плейлистов через существующий словарь `topics` и таблицу `playlist_topics`. Запись только RPC `set_playlist_topics`. Listing `?topic=money` фильтрует в SQL: key → `topics.id` → `playlist_topics` → `playlists.id`. В `PlaylistListingItem.topics` возвращаются keys. UI фильтра тем и редактор не входят в этот этап.
- Stage 4B.2: editorial editor назначает до 3 тем через существующий `TopicSelector`. `PUT /api/playlists/[id]/topics` проверяет `canUserEditEditorialPlaylist` и пишет через `set_playlist_topics` (service role). User-owned editor и catalog topic UI не входят в этот этап.
- Stage 4B.3: пользовательский фильтр тем на `/playlists/catalog`. Кнопка «Темы» открывает bottom sheet (одна тема). URL: `?topic=key`, `q` и `sort` сохраняются. «Все» снимает только `topic`. Empty: «В этой теме пока нет плейлистов.» Product `TopicFilterBar`, SEO `/topics/[slug]`, user-owned editor и новые темы не входят в этот этап.
- Stage 5A.1: listing `/playlists/catalog` собирается SQL-first. WHERE public+published+listed, `q` ILIKE title/description, topic через `playlist_topics!inner` + `topics`, newest keyset (`listed_at DESC, id DESC`), `LIMIT pageSize+1`. Cover / topics / access / saved — только для полученной страницы. `FETCH_LIMIT 200` и JS search/filter/sort как источник страницы убраны. Popular cursor не развивался; оставлен прежний SQL-path, чтобы load-more на «Популярные» не регрессировал. UI не менялся.
- Stage 5A.2: popular SQL keyset. Cursor `savesCount:listedAtMs:id` (3 части, число, валидный timestamp, UUID). Несовместимый cursor с текущим sort сбрасывает на первую страницу. Newest cursor `listedAtMs:id` не менялся. ORDER BY `saves_count DESC, listed_at DESC, id DESC`. Индекс `playlists_saves_count_listed_at_idx`. UI и `saves_count` trigger не менялись.
- Editorial publish stamps `listed_at` (`listed_at ?? published_at`) only for `owner_type=platform` + `is_editorial`. User-owned publish does not list. Catalog filters unchanged. Backfill `20260825166000_editorial_playlist_listed_at_backfill.sql`.
- Stage 5B: личная библиотека сохранённых публичных плейлистов. `GET /api/playlists/saved` читает `playlist_saves` SQL-first (`playlists!inner`, только public+published+listed), cursor `createdAtMs:id`, сортировка `created_at DESC, playlist_id DESC`. Ответ `PlaylistListingItem[]`, `viewer.saved` всегда true. Страница `/playlists/saved` (private). Переиспользует `PlaylistCard` / `PlaylistGrid` / save / play. `/playlists` получает ссылку «Сохранённые». Новый пункт нижней навигации, `library_saves` и `/my-practices` не трогались.
- Play All на production (`768a80d`, release `20260716-082442-768a80d`; feature `cf8b947` + corrective `93fc9c6`/`7212af9`/`768a80d`): queue controller поверх `GlobalAudioPlayerProvider` + `useSequentialPlayer`; `PlaylistQueueEntry` (`kind=product`); builders owner/public; GET `/api/listen/product/.../session`; **`pendingQueueNavigationRef` (from→to) + `confirmInternalQueueNavigation`** — ListenPageClient не чистит queue на ещё смонтированной странице A; **persistent `<audio>`** вне keyed engine remount; exhaust dedupe сброс при возврате на продукт; in-memory queue; standalone clears queue; Previous → track 0 предыдущего продукта; compact `PlaylistItemRow` на owner/public.
- Providers разделены: root `BaseProviders` содержит общую analytics/auth/error инфраструктуру, а `PlatformProviders` монтирует `GlobalAudioPlayerProvider`, PWA и retention только для `(platform)` route group. Полноэкранный `(studio)` subtree не монтирует глобальный плеер; `StudioAudioProvider` монтируется только на `/studio/project/new`.
- Studio имеет два режима входа: `/studio` — выбор между редактором аудиопрактик и будущим прямым эфиром; `/studio/project/new` — новый локальный проект; `/studio/live` — отдельный route subtree для эфиров, пока заглушка. Будущие `/studio/projects` и `/studio/project/[id]` зарезервированы для списка и сохранённых проектов.
- Будущий аудиоэфир должен после завершения создавать редактируемый Studio-проект и проходить тот же pipeline монтажа, обработки, сведения и публикации. Редактор обычного проекта и запись эфира используют единый формат проекта, различающий источник (обычная запись или прямой эфир); модель БД и live-инфраструктура пока не определены.

На `/profile` и `/profile/edit` имя и email — реальные; статистика, авторы и часть полей формы — демонстрационные или disabled.

## Поток аутентификации

1. Пользователь заполняет форму на `/auth/sign-up` или `/auth/sign-in`.
2. Браузерный клиент (`src/lib/supabase/client.ts`) вызывает Supabase Auth API через `/auth/v1/`.
3. `proxy.ts` на каждый запрос вызывает `supabase.auth.getClaims()` для обновления сессии через cookies.
4. Серверный клиент (`src/lib/supabase/server.ts`) используется на страницах профиля для чтения сессии и данных.

## Поток регистрации

```
Форма регистрации
  → браузерный Supabase-клиент
  → Supabase Authentication (/auth/v1/)
  → автоматическое создание записи public.profiles (триггер handle_new_user)
  → /auth/sign-in?registered=1
  → сообщение об успешной регистрации
  → вход пользователя
  → /profile
```

## Поток профиля

### Чтение (`/profile`)

```
Запрос /profile
  → Server Component
  → createClient() (server)
  → supabase.auth.getUser()
  → при отсутствии user → redirect /auth/sign-in
  → supabase.from("profiles").select(...).eq("id", user.id)
  → отображение имени (profiles.full_name → metadata → email)
  → отображение email и инициала аватара
```

### Редактирование (`/profile/edit`)

```
Запрос /profile/edit
  → Server Component
  → getUser() + чтение profiles
  → предзаполнение формы (first_name, last_name из metadata / full_name)
  → email read-only

Сохранение (Server Action updateProfile)
  → валидация непустого имени
  → UPDATE public.profiles SET full_name = ... WHERE id = user.id
  → проверка возврата id (строка должна существовать)
  → supabase.auth.updateUser({ data: { first_name, last_name, full_name } })
  → redirect /profile?updated=1
```

Ошибки возвращаются через безопасные коды в query-параметрах (`empty_name`, `profile_not_found`, `profile_update_failed`, `metadata_update_failed`).

## Источник истины

- Постоянные пользовательские и бизнес-данные должны храниться в Supabase/Postgres.
- Демонстрационные данные являются временными.
- Локальные массивы, JSON и состояние интерфейса не должны становиться параллельным постоянным хранилищем.
- Актуальная схема данных документируется в `docs/DATABASE.md`.

## Архитектурные принципы

- Постепенно заменять демонстрационные данные реальными.
- Не создавать параллельную систему авторизации.
- Не создавать дублирующие модели и маршруты без необходимости.
- Расширять существующую архитектуру.
- Новый функционал проектировать для реальных данных, если иное отдельно не согласовано.
- Архитектурные изменения сначала согласовывать.

## Архитектурные ограничения

Без согласования запрещено:

- создавать вторую систему авторизации;
- обходить действующий механизм сессии;
- хранить постоянные бизнес-данные только в локальных файлах;
- создавать новые таблицы без изучения существующей схемы;
- связывать MAX user_id с аккаунтом без серверной проверки данных MAX;
- доверять данным запуска мини-приложения только на клиентской стороне.

## Обложки аудиопродукта (per-track covers)

- Общая обложка: `practices.cover_url` (обязательна для публикации), bucket `practice-covers`, path `practices/{id}/cover.{ext}`.
- Режим: `practices.use_shared_cover` (default `true`). При `false` — необязательные обложки треков в `audio_items.cover_url`, path `practices/{id}/track-covers/{audioItemId}.{ext}`.
- Резолв для плеера: `resolvePlaybackCoverUrl()` в `src/lib/products/cover-display.ts` → `ListenTrack.coverImageUrl` (сервер).
- Каталог Phase 0: карточка читает `cover` + опциональную `gallery`
  (квадратные слайды витрины, не отдельная сущность). Источник данных
  пока legacy `practices`; новые таблицы Course/Offer/Grant не создаются.
- Phase 1: `practices.publication_class` nullable; adapter
  `publication_class > product_kind`. Старые NULL-строки читаются по
  `product_kind`. Course/audiobook не выводятся из `format`.
- UI карточки переключает layout только по `CatalogCard.class`.
- Фильтры витрины: `access` (Подарки/Продукты) и `class`
  (`practice|course|audiobook|release|post`). Legacy `?kind=music`
  читается как `class=release`.
- Author UI: мастер `AuthorCreateWizard` (Продукт / Музыка / Аудиопост)
  → `AuthorProductForm` + `CoverUploadBlock` / `useCoverUpload`; API
  `POST/DELETE .../audio/[audioId]/cover`.
- Phase 1B Product Gallery: `publication_gallery_slides` +
  `isProductGalleryEligible` (`practice` / `course` / `audiobook` /
  `release`). Author API `GET/POST .../gallery`,
  `PATCH .../gallery/reorder`, `PATCH/DELETE .../gallery/[slideId]`.
  Каталог кладёт слайды в `CatalogCard.gallery` для eligible классов;
  `post` всегда `[]`. Cover не является слайдом. Обложки треков музыки
  не генерируют витрину.
- Phase 2A Course Content Foundation: `Course → Lesson → LessonBlock`.
  Section / Module нет. Таблицы `course_lessons`, `course_lesson_blocks`,
  `publication_files`, `course_completion_ctas`. Доступ к содержимому
  курса — только `canAccessCourseContent` в `src/lib/products/access.ts`:
  активный `user_practices` / автор-участник / platform admin
  (`src/lib/auth/platform-admin.ts`). `is_free` / `reason: free` /
  `guest_promo` / `canListen` недостаточно. Listen signed audio и
  загрузка треков для `publication_class=course` требуют этот helper;
  free-by-link для practice / release / post / audiobook не меняется.
  Bucket `publication-files` — private, без public SELECT. CTA курса
  не использует `promo_*`. `audio_items` не мигрируются в уроки.
  Learner API `/learn` в этом этапе нет: будущий API сначала резолвит
  родительский курс, затем `canAccessCourseContent`, затем читает.
- Phase 2A Author Course Builder: кабинет `AuthorCourseBuilder` только
  при явном `publication_class=course`. API
  `/api/author/products/[id]/course/*` (уроки, блоки, reorder, CTA,
  author signed PDF). Новый курс не получает автоматический слот
  `audio_items`. Плоский список `audio_items` для курса скрыт;
  аудио урока идёт через существующий `/audio*` pipeline.
  `course_completion_ctas` не пишет `practices.promo_*`. Публикация
  неопубликованного курса требует ≥1 урок и ≥1 блок; уже
  опубликованные курсы без уроков новым правилом не блокируются.
- Phase 3 Author Course Level Editor: кабинет `AuthorCourseBuilder`
  показывает блок «Уровни доступа» только для `publication_class=course`.
  Пустой `practice_access_levels` = одна покупка на весь курс (legacy L1).
  Автор создаёт L1+L2 одной серверной операцией; дальше только
  `max(level)+1`. Запись каталога — author API →
  `requireCourseBuilder*Access` → `service_role`. Authenticated RLS
  INSERT/UPDATE/DELETE на `practice_access_levels` не добавляется.
  SQL `assert_practice_moderation_ready` (v6) повторяет TS-коды готовности
  уровней, только если в каталоге есть строки; пустой каталог — legacy.
- Phase 4 Native course upgrade checkout: one public audiocourse. Learner
  CTA on the immediate next locked level posts to
  `POST /api/checkout/course-upgrade` (`{ practiceId }`; optional
  `targetAccessLevel` must equal `current+1`). Usable customer email is
  validated before a new pending upgrade order is created. Server creates
  `orders.order_kind=course_upgrade` with snapshot `amount_minor` from
  `upgrade_price`, then the existing Tochka payment + webhook +
  `fulfill_tochka_payment_transactional` path. Upgrade grant happens
  inside that SQL transaction via `grant_practice_access`; `access_source`
  is not rewritten. A paid `course_upgrade` is a canonical author sale from
  the paid transaction (paid order + succeeded real payment + valid amount),
  not from historical `user_practices.access_source`. `product_purchase`
  still requires `access_source='purchase'`. Idempotent replay of the same
  key returns the original upgrade snapshot and does not recompute
  `current+1`. Not a second Product, finance system, or payment provider.
  Product «Код женской притягательности», one-time links, email binding,
  and automatic refund downgrade stay out of scope.

## MAX Mini App (этапы 1–3B)

Изолированная оболочка на `max.audiolad.ru` (см. `src/lib/max/`, `/max-site`).
Каталог, Студия, статьи и прочие маршруты приложения на этом хосте остаются 404.

**Этап 1 (реализован):** серверная HMAC-проверка сырого `window.WebApp.initData`
по официальному алгоритму MAX (`https://dev.max.ru/docs/webapps/validation`).

- Чистый модуль: `src/lib/max/verify-init-data.ts` (только сервер, без Supabase).
- Эндпоинт: `POST /api/max/session/verify`, тело `{ initData }`.
- Токен: только `MAX_BOT_TOKEN` на сервере. `NEXT_PUBLIC_MAX_BOT_TOKEN` запрещён.
- Proxy на MAX-хосте открывает **только** точные пути
  `/api/max/session/verify` и `/api/max/session/link`, не `/api/*`.
- `initDataUnsafe`, platform и version не являются доверенной идентичностью.
- `user.id` хранится как десятичная целочисленная строка из подписанного JSON
  (сырые цифры, не `Number`, не UUID).

**Этап 2 (реализован):** после успешной HMAC-проверки сервер атомарно
`upsert` строку в `public.external_identities` через SECURITY DEFINER RPC
`touch_external_identity` (вызов только `service_role`).

- `provider = 'max'`, `provider_user_id` = проверенный MAX `user.id` (text).
- `user_id` и `linked_at` на этапе 2 не выставляются (остаются NULL).
- Повтор того же MAX id — одна строка, обновляются только `last_verified_at`
  и `updated_at`. Существующие `user_id` / `linked_at` не затираются.
- Успех API: `{ ok: true, linked }` (`linked` true только если у строки уже
  есть `user_id`; для новых строк этапа 2 всегда false).
- HMAC/свежесть не прошли → 4xx, RPC не вызывается.
- HMAC ок, persist нет → 5xx `{ ok: false, reason: "storage_unavailable" }`.
- Ответ не содержит MAX id, `user_id` АудиоЛада, профиль, initData.
- `auth.users` не создаются; вход / регистрация / связка — не этот этап.
- Replay-таблица не вводится.

**Этап 3A (реализован):** `POST /api/max/session/link` после HMAC связывает
проверенный MAX id с `auth.users.id` текущей сессии через RPC
`link_external_identity`. Без UI. Конфликты — `409`
`identity_already_linked` / `user_already_has_max_identity`.

**Этап 3B (реализован):** вход существующего аккаунта внутри MAX-оболочки
(`signInWithPassword` на абсолютный apex `/auth/v1`, затем `POST /link`
с сырым `initData`). Регистрации нет. Каталога нет. Cookie `Domain`
не меняется (host-only на `max.audiolad.ru`). Сессия не выпускается
из одного MAX id. Обычный браузер без `initData` остаётся гостевой
оболочкой и не пишет БД с клиента.

Поздние этапы (регистрация внутри MAX, библиотека) **не реализованы**.

Точный product deep link `startapp=p_<uuid без дефисов>` после HMAC открывает
опубликованный публично доступный продукт с прямой ссылкой: `listed` и
`unlisted` (`isDirectLinkPublicVisibility` в
`resolvePublishedDirectLinkProductById`). `selected_users`, черновики,
снятые с публикации, удалённые и ещё не наступившее расписание не
открываются. Обычный каталог по-прежнему не показывает unlisted. Формат
payload не меняется. VK launch остаётся catalog-listed.

На обложке продукта в MAX Mini App круглые кнопки как на мобильной
веб-странице: сердце сохраняет продукт в Аудиотеку через
`/api/max/library/save` для связанного аккаунта, гостю открывает вход.
Кнопки «В плейлист» в мини-приложении нет. Иконка «Поделиться» вызывает
`window.WebApp.shareMaxContent({ text, link })`
([MAX Bridge](https://dev.max.ru/docs/webapps/bridge/)). В `link`
передаётся тот же product deep link. Получатель открывает мини-приложение
сразу на этом продукте: сервер по-прежнему читает `start_param` только
после HMAC. Если `shareMaxContent` недоступен (в том числе desktop MAX),
клиент копирует ссылку и показывает «Ссылка скопирована». Карточки
каталога отдельного меню не имеют: шаринг живёт на странице продукта.
Превью `max.ru` собирает MAX по Open Graph бота, не по обложке продукта.
Публичные страницы `audiolad.ru/practice/...` уже отдают `og:title`,
`og:description` и `og:image`.

Playlist deep link `startapp=l_<uuid плейлиста без дефисов>` (MAX only,
`buildMaxPlaylistDeepLink` в `src/lib/max/startapp.ts`) после HMAC
разрешается на сервере (`resolveMaxStartTarget`) только для плейлиста с
`visibility=public` и `published_at`, через publishable-ключ и публичный RLS;
slug берётся из БД, не из payload. Mini App открывает вкладку «Плейлисты» и
детальную страницу этого плейлиста. Приватные, снятые с публикации и
несуществующие плейлисты не разрешаются (обычный старт). Ссылку «Открыть в
MAX» показывает редактор `/editorial/playlists/[id]` только для
опубликованного плейлиста. VK этот payload не принимает.

### Связь идентификаторов

```
MAX user_id  ↔  профиль АудиоЛада  ↔  пользователь Supabase Auth
```

## VK Mini App

Гостевой shell на `https://audiolad.ru/vk` для приложения VK `54802101`.
Связки VK ↔ АудиоЛад нет: библиотека и профиль показывают гостевое состояние
и не читают персональные данные.

Верхний уровень совпадает с MAX: Главная, Каталог, Аудиотека, Плейлисты, Профиль.
Нижнее меню — те же подписи и иконки (`MaxBottomNav` / `MAX_PRIMARY_TABS`).
Обычный запуск открывает Главную. Product deeplink `#p_<UUID>` открывает релиз
в контексте Каталога, меню остаётся на месте. Назад закрывает карточку внутри
приложения.

- Цель релиза: общий payload `p_<UUID без дефисов>` (`src/lib/mini-app/product-target.ts`).
  Временный smoke-token `smoke` разрешается только в `aurafon/muzyka-dlya-krepkogo-sna`.
  Карточка каталога открывается по `authorSlug` + `productSlug`.
- Сервер открывает только опубликованный, уже публично доступный и catalog-listed
  продукт. Неопубликованные, отложенные, unlisted и selected_users не отдаются.
- Главная, каталог, плейлисты и благодарность — отдельные `/api/vk/*` адаптеры
  поверх канонических гостевых загрузчиков. MAX initData и MAX HMAC не используются.
  `userId = null`.
- Аудиотека и профиль не ходят в API и не читают сессию. Гость видит
  «Войдите в АудиоЛад, чтобы видеть сохранённое и покупки». Кнопки входа и
  регистрации открывают `https://audiolad.ru/auth/sign-in` и
  `https://audiolad.ru/auth/sign-up` снаружи мини-приложения. Связки VK ↔
  АудиоЛад нет.
- Платный релиз показывает серверную цену и «Купить за … ₽». Кнопка открывает
  каноническую страницу `https://audiolad.ru/practice/{authorSlug}/{productSlug}`
  через `VKWebAppOpenLink` или вкладку браузера. Заказ и оплата остаются на этой
  странице. Preview — отдельное действие. Гостевой заказ без аккаунта АудиоЛад
  не создаётся.
- Благодарность автору показывается, только если канонический
  `product.appreciation` не `null`. `POST /api/vk/appreciation` принимает лишь
  `authorSlug`, `productSlug`, `amountMinor`, `guestEmail`, `idempotencyKey`,
  сам резолвит продукт и вызывает `startAuthorAppreciationCheckout`. Клиентские
  `author_id` / `practice_id` не принимаются. Ответ — https-ссылка в статусе
  `pending`. «Оплачено» до подтверждения провайдера не показывается.
- Профиль, главная и низ карточки продукта используют один `VkPublicFooter`.
  Discovery берётся из `getVisiblePublicFooterLinks(null)` (без «Статьи»; на
  карточке продукта discovery нет), юридические пункты — из `LEGAL_LINKS`.
  Это нативные `<a href>` на точный allowlist `https://audiolad.ru/...`.
  Мобильный VK не отменяет клик: переход остаётся у ссылки. Десктоп вызывает
  существующий `openVkGuestExternalUrl` / `VKWebAppOpenLink` и делает
  `preventDefault` только если мост принял переход. Контакт —
  `mailto:1@audiolad.ru`, без Bridge. Длинные юридические тексты внутрь
  мини-приложения не копируются.
- Остальные внешние https-ссылки идут через `VKWebAppOpenLink`, только если VK Bridge
  сообщает `isEmbedded`. В обычном браузере открывается новая вкладка.
  Ошибка моста или `window.open` не роняет экран.
- `VKWebAppInit` вызывается только на `/vk` и не должен ронять обычный браузер.
- `frame-ancestors` и `noindex, nofollow, noarchive` заданы только для `/vk`
  и официальных origin VK (`vk.com`, `m.vk.com`, `vk.ru`, `m.vk.ru`).


## Business bounded context (Аудиолад Бизнес)

Физическое пространство и Player reliability:

```text
Organization
  ↓
Location
  ↓
Zone
  ↓
Player
  ↓
Assignment
  ↓
Heartbeat
  ↓
Health
```

- **A1** domain: `20261201120000_business_domain_core.sql`.
- **A2** Player foundation: `20261202120000_business_player_foundation.sql`.

- Public marketing `/b` на `audiolad.ru` остаётся отдельным лендингом.
- **Гостевой «Атлас звучания кофеен мира» (085fdfb5):** `/b/atlas-kofeen` (обзор) + `/b/atlas-kofeen/<slug>` (10 кофеен) на `audiolad.ru`, без регистрации и без миграций. Тексты — только из PDF Сергея (`src/lib/business/coffee-atlas/shops.ts`), изображения и PDF — `public/business/atlas-kofeen/`. Музыкальные примеры — опубликованные треки каталога по `authorSlug/productSlug` в `src/lib/business/coffee-atlas/music.ts` (стартово Jazz Relax; замена трека = правка этого файла), разрешаются через `getPublishedCatalogProducts` (read-only) и играют существующим глобальным плеером (`HomeProductPlayButton` → `/api/catalog/play`); неопубликованный трек просто не показывается. CTA «Подобрать звучание моей кофейни» ведёт только в существующий гостевой путь `/b#venues` (`COFFEE_ATLAS_CTA_HREF`). PDF-атлас — ровно одна кнопка «Скачать PDF-атлас» в шапке (`CoffeeAtlasHeader`, рядом со ссылкой «АудиоЛад Бизнес»); в телах страниц PDF-кнопок нет (гость читает и слушает на сайте, PDF также приходит в рассылке MAX), блок «Из PDF-атласа» показывает только изображения страниц. Цели Метрики `business_atlas_coffee_*` (consent-gated). Тест: `npm run test:business-coffee-atlas`.
- **B2B-статьи о кофе (f8e19d51, эталон «Кофе в зёрнах для кофейни»):** `/b/coffee` и `/b/coffee/<slug>`. Это не `/b/cafe` (карточка площадки) и не `/b/atlas-kofeen`. Шаблон вертикали рассчитан на будущие рубрики по адресам `/b/restaurant-guides`, `/b/bar-guides`, `/b/hotel-guides`, чтобы не занять `/b/restaurants`, `/b/bars` и `/b/hotels`. Сейчас открыта одна эталонная статья `kofe-v-zernah-dlya-kofeyni`; прежний пилот `muzyka-dlya-kofeyni` отвечает 301 на неё (`src/lib/business/vertical-guides/legacy-redirects.ts` → `redirects()` в `next.config.ts`). Статья – только данные (`VerticalGuideArticle`), порядок из 15 блоков и переиспользуемые компоненты задаёт `GuideArticleView` (см. `docs/business/coffee-guides/TEMPLATE.md`). Музыки, плееров и комментариев в статье нет. Блок «Четыре чашки» – карусель из семи кадров и кнопка MAX (`https://max-potok.ru/r/gqwvf`), та же кнопка в финале. Баннеры атласа берут данные из `src/lib/business/coffee-atlas`. Реестр экспертов: `src/content/business/coffee-experts.registry.json`. Серия из 103 текстов не начата, частотности Wordstat – в `docs/business/coffee-guides/SERIES-PLAN.md`. Тест: `npm run test:business-coffee-guide`.
- User-facing host `business.audiolad.ru` обслуживает Business App shell (`/business-app/*`).
- Business App **ещё на mock-data** и к domain/Player health не подключён.
- **Player Health ≠ Playback Health** (и ≠ mock Home `healthy/autonomous/stopped`).
- **A3** B2B Playback Attribution (online evidence foundation): `20261203120000_business_playback_attribution.sql` — single ledger `playback_usage_facts` + `usage_kind` + canonical Organization/Location/Zone/Player snapshots; Evidence only (not Qualified Usage / Royalty). `occurred_at` = canonical playback event time (online: server sample-processing time); `created_at` = ledger write time. Attribution reassignment re-baselines media-time. Offline/cache evidence path not in A3.
- **A4** Rights bounded context (Rights Passport foundation): `20261205120000_music_rights_foundation.sql`

```
Track (audio_items.id / AL-T-*)
  ↓
Rights Grants (recording | composition × use_type × territory)
  ↓
Rights Passport Basic projection (REVIEW_REQUIRED | HAS_VERIFIED_GRANTS)
```

  Rightsholder ≠ Author. Rights Grant = legal source of truth; Passport is projection (not `licensed=true`). Draft editable; non-draft legal history (incl. territory) immutable. `REVIEW_REQUIRED` = existing music Track without verified in-term grants (not missing Track). Studio `music_usage_permission` / entitlements are a separate domain and do **not** auto-map into B2B rights. A4 does **not** decide Location eligibility.
- **A5** Rights Eligibility foundation: `20261206120200_business_rights_eligibility.sql`

```
Rights Grant (A4, + ceased_at)
  ↓
Rights Passport Basic (projection)
  ↓
Country Rights Profile (versioned global legal context)
  ↓
Location Rights Context (versioned application to Location)
  ↓
Eligibility Decision (computed short-lived; rights_eligibility_v1)
```

  Decisions: `ELIGIBLE` | `INELIGIBLE` | `CONDITIONAL` | `UNKNOWN`. UNKNOWN never defaults to ELIGIBLE. INELIGIBLE only from explicit negative machine facts (e.g. service_status=unsupported). Absence of grants/profile/context → UNKNOWN. No country-if branches; new countries are data. Rights First: eligibility independent of BPM/genre/Sonic DNA. No Aural Candidate Pool / Music License Passport / economics wiring in A5. No persistent high-volume eligibility ledger.
- **Music Passport Basic** (product, P1-01): `20261214120000_music_passport_basic.sql`. Versioned sonic snapshot on `audio_items.id` (`music_passport_versions` + `music_passport_attributes`). `get_music_passport_basic` / `upsert_music_passport_basic`, service_role only. `NO_PASSPORT` is fail-closed (no invented BPM/energy/mood/genre). Measured and interpreted values stay in separate `origin` rows. This is not Rights Passport, not `music_lab_*`, and not Sonic DNA / Engine.

```
Track (audio_items.id / AL-T-*)
  ↓
Music Passport Basic snapshot (version, analysis_version, as_of window)
  ↓
measured attributes  |  interpreted attributes
```

  Stage-1 storage keys: `bpm`, `musical_key`, `mode`, `energy`, `loudness_lufs`, `vocal_role`, `genre_class`, `mood`, `instrument`. `musical_key` / `genre_class` are the storage names for the ROADMAP key and genre slots (see `docs/DECISIONS.md`). Typed contract: `src/lib/music-passport/contract.ts`. No passport UI in this slice.
- **Jazz Relax music passport pilot:** author UUID `0a847461-a429-4868-986a-59d7bf2fdb2b` only (`src/lib/authors/jazz-relax.ts`). Aurafon and every other author keep the existing wizard CTA. Step 2 (`AuthorProductForm` / `JazzRelaxMusicPassportPanel`) can enqueue the existing analyzer via `enqueue_music_analyzer_run` (`src/lib/music-passport/jazz-relax-pilot.ts`). «Сохранить и создать музыкальный паспорт» принимает альбомную команду: первый запрос копирует один мастер (`JAZZ_RELAX_PASSPORT_ENQUEUE_BATCH_SIZE`), дальше тот же процесс сервера дописывает остальные треки в существующую очередь `music_analyzer_runs` и не зависит от повторных запросов браузера. Повторный запрос, пока это продолжение идёт, не создаёт вторую очередь. Уже поставленные и успешные прогоны не перезапускаются. Пока в очереди ещё не все подходящие треки, экран показывает «Подготавливаем запуск…» и не предлагает закрыть страницу. Фраза про закрытие страницы появляется только когда у каждого подходящего трека уже есть строка прогона и оставшуюся работу держит воркер анализа. Сам анализ выполняет воркер, не этот запрос. Паспортные версии по-прежнему материализует чтение статуса продукта, не воркер. Прогресс показывает «Готово N из M треков» по фактически готовым трекам, без потолка в 2 трека и без доли обработки текущего трека. Сразу после нажатия кнопка называется «Создаём музыкальный паспорт…» и не принимает повторный запуск, пока идёт сохранение, постановка в очередь или свежий статус анализа. Рядом с кнопкой и в блоке паспорта видны стадии «Сохраняем…», «Ставим треки в очередь…», «Треки в очереди» и «Музыкальный паспорт готовится». Пока доли нет, индикатор неопределённый. Сбой опроса показывает «Не удаётся обновить статус» и не рисует живой анализ. «Сохранить» и «Продолжить без музыкального паспорта» этой стадией не блокируются. «Продолжить без музыкального паспорта» saves and opens step 3 without a passport row; a missing album version is the skipped state and is not an error. Existing runs and passports stay. The product API, not the worker, appends a new `music_passport_versions` row per succeeded run and inserts a new `music_album_passports` version (`src/lib/music-passport/album-aggregate.ts`). Step 3 reads that frozen album row (`generated_from_album_passport_version_id`). Re-analysis inserts new versions and does not rewrite the description. After the step 2 action settles, the screen shows that immutable album version in `AlbumMusicPassport` and collapsed track cards in `MusicPassport` `product` mode. «Перейти к оформлению» opens step 3 only for a completed version and does not enqueue another run. A partial version shows the succeeded passports, marks the failed track, and keeps «Повторить анализ» plus «Продолжить без музыкального паспорта». Step 3 still binds `generated_from_album_passport_version_id` to the frozen completed album version, not to a live run. Candidate A stays off. Analyzer pin stays `932c4ce`.
- **Music Analyzer runs (Phase 2A):** `/music-analyzer/runs` next to the human listening hub. Table `music_analyzer_runs`, bucket `music-analyzer-runs`. PM2 `audiolad-music-analyzer-worker` on the audiolad.ru VPS shells out to the pinned checkout `cursor/benchmark-harness-v01` @ `932c4ce` (`analyze_track.py --device cpu`). It does not write `music_lab_*` or `music_passport_*`. Bootstrap: `deploy/docs/MUSIC_ANALYZER_WORKER.md`. The run screen renders `MusicPassport` (`src/components/music-passport/MusicPassport.tsx`) in `full` mode: collapsed provenance and raw JSON stay on the Lab page, and the instrument list keeps the analyzer's top 10. `product` mode hides provenance, raw JSON, and the experimental line, shows five instruments, and on the author wizard is wired only for Jazz Relax step 2 track cards. The album aggregate is `AlbumMusicPassport`, read from the immutable `music_album_passports` version, and is not a track `MusicPassport`. Run routes use the shell subtitle «Автоанализ»; the listening console keeps «Human Listening Validation v0.5». Display rounding (BPM, LUFS, duration, average/max) happens at render time and is not written back into the stored run. Next.js still only displays analyzer fields.
- Следующие слои (отдельные PR): Aural wiring to Eligibility Decision, full Proof of Play UX, offline/cache evidence + provenance, Qualified Usage / billing, Sonic DNA / Engine V1 on top of this passport, Business App / Rights Ops UI.

Business Organization и Author Workspace — разные bounded contexts; один `auth.users` может быть и автором, и владельцем бизнеса. Music Rights Catalog — global/shared domain (не organization-scoped в A4).

- **Classica Production v0.1:** закрытый конвейер `/classica/production` и публичные страницы `/classica` и `/classica/{composer}/{work}`. Роли — существующий platform RBAC (`admin` / `owner` плюс `classica_operator` и `classica_moderator`). Черновики не попадают в каталог практик. Опубликованная работа дополняет `classical_composers` / `classical_works` и читается из `classica_public_works`.

## Что отсутствует в архитектуре

- Глобальная защита приватных маршрутов — не реализована (профиль проверяет сессию локально, но маршрут не защищён на уровне proxy).
- Полная интеграция с MAX (бот, автоматический вход, библиотека) — не реализована.

## Зависимости

Определяются по `package.json` и `package-lock.json`. Основные: Next.js, React, `@supabase/ssr`, `@supabase/supabase-js`, Tailwind CSS.

## Уточнение ревизии анализатора 09d393ce, 24.10.2026

Код `pilot-authors.ts` уже разрешает Jazz Relax и Aurafon; старые описания «только Jazz Relax» выше не отражают актуальный allowlist. `jazz-relax-pilot.ts` также содержит worker-hook `settleJazzRelaxPassportForAnalyzerRun`, поэтому материализация не ограничена чтением статуса браузером.

Для новых прогонов подготовлен аддитивный блок `normalized_json.analysis_features_v1`, рассчитанный из существующих Python DSP/CLAP-полей и ограниченного локального прохода ffmpeg. Freeze `932c4ce` и Candidate A не меняются. Score сходства остаётся score; новые CLAP-теги материализуются как interpreted с nullable confidence. Старые поля/версии не переписываются. Расширенный блок читается через связанный прогон, не копируется в ограниченный `structured_fields`. Автоматический результат и ручные поправки разделены: новый owner/admin API `/api/music-analyzer/runs/[id]/features` возвращает automatic/effective/history, append-only журнал хранится в новой таблице, требующей отдельного согласования миграции перед deploy.

`/api/music-analyzer/runs/reanalyze` принимает явный список до 10 source run IDs и request UUID, использует прежние очередь и воркер, не обходит каталог и не активирует новые продуктовые версии. Существующий продуктовый reanalyze продолжает работать по прежней схеме. Python явно получает каталог проверенного checkpoint и offline-флаги; отсутствующий локальный cache не восполняется сетевой загрузкой. Локальный проход может вернуть unavailable без потери основного анализа. Правила Атласа, кабинет кофейни и воспроизведение не изменялись. Ограничения проверки и продолжение: `docs/music-analyzer/EVAL-09d393ce.md`. Деплой не выполнялся.

## Музыкальный паспорт для всех музыкальных продуктов, 29.10.2026

Allowlist авторов (`pilot-authors.ts`: Jazz Relax, Aurafon, «Чили на виниле», «Кофейник») удалён. Шаг 2 мастера («Сохранить и создать музыкальный паспорт» и «Продолжить без музыкального паспорта») доступен любому музыкальному продукту (`product_kind = music`) любого автора; проверка – `src/lib/music-passport/availability.ts`, сервер повторяет её в `assertJazzRelaxMusicPassport` и в фактах для автоописания. Немузыкальные продукты не затронуты. Анализ старых альбомов автоматически не запускается; анализатор и Candidate A не меняются. Миграции нет.

## Пилот трёх Location (84e4bc65, ветка, без выпуска)

Одна Organization сохраняет до трёх физических Location пилота; каждая использует
свою default Zone и отдельный Player/assignment/point session. Резервные слоты
показываются без создания сущностей. Cookie `al-business-location` – host-only
предпочтение владельца, не полномочие: сервер разрешает его только среди RLS-видимых
Location выбранной организации. Устройство продолжает выбирать точку исключительно
из `al-point`, независимо от владельческого cookie. Переключение полностью
перезагружает кабинет и отменяет старые формы/предпрослушивание; устройства не затрагиваются.

Статус выбранной точки опрашивается существующим `/api/business/point` через
`owner-state`; перед service-role чтением выполняется RLS-проверка Location.
Позиция пилотного проигрывания хранится локально с ключом Location, а не в общем
account/space playback. Сохранённая атмосфера новой Location копируется один раз,
затем редактируется независимо. Проверка прав остаётся действующей для каждой Location.

A3 общий для старого credential RPC и нового пути point session: один алгоритм,
один ledger, baseline и ограничение медиавремени. Платный доступ пилота использует
один заказ с неизменяемым снимком активных Location и общий период +30 дней.
Второй/третий слот без Location не тарифицируется. Новая Location вне снимка
не получает оплаченный доступ, пропорциональная доплата не реализована. Пилот не включён
автоматически. Независимое ревью и staging-проверка двух
устройств обязательны до включения. Необязательный pilot-флаг читается отдельно:
отсутствие колонки или ошибка чтения сохраняет legacy-путь без слотов.
Workspace загружает только membership, выбранную Location и pilot-флаг;
полные health/live и offer RPC остаются в контексте кабинета владельца.
