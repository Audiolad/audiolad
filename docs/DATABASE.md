## Плейлисты на странице автора (t1730u–t1732u, ожидает применения)

Миграция `20271204120000_author_page_playlists.sql` подготовлена, к общей базе
не применялась. Новая таблица `author_page_playlists` хранит явный выбор пары
`(author_id, playlist_id)` (составной PK), необязательную `position` и
`created_at`. Оба внешних ключа имеют `ON DELETE CASCADE`. Переноса данных нет:
по умолчанию ни один плейлист не выбран.

RLS разрешает публичное чтение только связей с плейлистами `visibility='public'`,
`published_at IS NOT NULL`, `slug IS NOT NULL`. Владелец пользовательского
плейлиста, состоящий в соответствующем `author_members`, дополнительно читает
собственный сохранённый выбор для приватных плейлистов. Прямые INSERT/UPDATE/DELETE
для anon/authenticated запрещены. Единственный пользовательский путь записи:
`set_playlist_author_page_visibility(uuid, uuid, boolean)` – SECURITY DEFINER с
пустым search_path, доступный только authenticated. RPC проверяет владельца
(`user_id=auth.uid()`, `owner_type='user'`) и членство в выбранном авторе;
блокировки строк сериализуют запись с изменением владельца и удалением членства.

GET/PATCH `/api/playlists/[id]/author-pages` повторяет проверки прав на сервере.
Профили выбираются независимо. Приватность не удаляет выбор; загрузка страницы
автора повторно фильтрует public/published/slug и для самого владельца. Сортировка:
`position ASC NULLS LAST`, затем `created_at DESC`, затем `playlist_id ASC`.
Пустой раздел скрыт; карточки используют существующий PlaylistCard и `/p/<slug>`.

Проверки: `npm run test:author-page-playlists` и
`npm run test:author-page-playlists:sql` (новый временный локальный кластер
PostgreSQL 17, только локальный Unix-сокет, без сетевых и общих баз).
SQL smoke: `supabase/tests/author_page_playlists_smoke.sql`; фикстуры откатываются.

## Closed Business albums (39a7ef48, pending owner apply)

Migration `20270310120000_business_only_practices.sql` adds
`practices.business_only boolean NOT NULL DEFAULT false`. Existing rows retain
all current access behavior. This migration has not been applied to a shared
or production database.

Designation is one-way and only postgres/service_role or a user with
`admin_panel.access` may designate a never-published album. Both OLD and NEW
status/date are checked and both statuses must be `draft` at designation;
historical `first_publication_date_unknown` also
rejects conversion because it cannot prove the album was never public.
The metadata-only migration sets local lock/statement timeouts to 5s/30s and
commits the full security boundary with the CHECK still NOT VALID (new writes
are checked immediately). `20270310120100_business_only_practices_validate.sql`
validates it in its own transaction after the metadata locks are released.
Validation takes SHARE UPDATE EXCLUSIVE, which permits ordinary reads/writes;
it uses a 5s lock timeout and no statement timeout for the table scan.
The CHECK requires
`selected_users` and `is_catalog_listed=false`.
The existing visibility sync trigger remains unchanged; attempts to expose a
Business album through it fail the CHECK.

`guard_practice_business_only` guards designation.
`reject_business_only_listener_access` rejects INSERT/UPDATE in
`practice_visibility_users`, `user_practices` and `playlist_items`, with a
shared parent-row lock. The same trigger rejects new or retargeted
`practice_access_links`; revoking historical links remains possible.
`preview_practice_access_link` returns the existing `invalid_token` error for
Business albums, including tokens issued before designation, regardless of
link status or viewer. `assert_practice_access_link_target` (used by create and
redeem) and `grant_practice_access` reject Business albums with the existing
`practice_not_found` error. Both errors map to HTTP 404 in the access-link API.
These admission RPCs hold a shared parent-row lock through issuance/grant to
serialize with designation; the user_practices trigger remains the backstop.
Normal-album RPC behavior and existing service-only execution ACLs are preserved.
Historical grant/allowlist rows do not confer Business access.
`can_current_viewer_read_practice` permits non-deleted Business albums only to
authenticated author members or platform admins; its normal-album branch is
unchanged. `practice_is_business_only(uuid)` is a definer flag lookup for audio
entitlement policies so hidden/deleted normal-album access is preserved.

Modified SELECT policies:

- practices: "Selected users can read allowlisted practices" (allowlist branch only).
- practices: "Entitled users can read entitled practices".
- practice_topics: "Entitled users can read practice topics".
- audio_items: "Entitled users can read audio items".
- storage.objects: "Authenticated users can read entitled practice audio".

`get_owned_playlist_mosaic_covers()` skips Business albums, including legacy items.
`resolve_practice_effective_price()` returns no Business pricing rows and
`start_practice_price_promotion()` rejects Business promotion starts. Normal
album pricing and promotion behavior is unchanged.
`create_course_upgrade_order()` and `apply_quick_offer_amount()` reject
Business albums even with legacy grants/orders; `remove_library_practice()`
can remove a legacy save but suppresses its closed album slug.
`viewer_can_commercially_access_practice()` ignores legacy Business allowlists,
so checkout/claim/Studio callers retain the author/admin boundary.
Other metadata policies inherit the read helper. Public practices require
listed/unlisted, excluded by the CHECK. Author-member policies are unchanged.
There is no `practice_tracks` table; `audio_items` is the track table.
`music_audio_assets` already has RLS with no client SELECT policies.
Public cover/author-asset buckets are independent of practice visibility and
are unchanged; this migration does not revoke already issued URLs or change
public storage bucket delivery. Business-only cover images must not be uploaded
to the public `practice-covers` bucket; PR-C will store them privately (known PR-A limitation).

Run `npm run test:business-only-access`. The disposable PG17 harness compiles
both real migrations and rollback in single-user mode, tests seven personas
including an unrelated author, checks pre-existing tokens and normal link
creation/redemption, and compares all normal-album read
paths before/after. It uses a Unix-socket-only postmaster for actual RLS SELECT.
Where the sandbox denies sockets it evaluates the compiled policy predicates
under each role and explicitly reports that limitation. CI requires actual RLS.
Manual rollback is `supabase/rollback/20270310120000_business_only_practices.down.sql`;
it restores the previous eleven functions byte-for-byte and five policies
before dropping the new objects. The harness checks rollback both after
validation and while the constraint is still NOT VALID. Review flagged albums
first: rollback removes their Business boundary.
No Business player, pool or eligibility functions are changed.

## Business track sound review (96a75b7b, pending owner apply)

Migration `20270201120000_business_track_sound_reviews.sql` is applied after
`20270131120000_business_manual_admissions.sql`. It adds
`business_track_sound_reviews` (unchecked/approved/rejected) and append-only
`business_track_sound_review_history`. Missing decisions stay unchecked; there
is no backfill. The admin RPC checks `admin_panel.access` and
`author_products.moderate`. Direct client writes are revoked. Reasons stay
internal. Track UUIDs have no catalogue FK, so catalogue deletion is not blocked.

Audio identity is `audio_path` + `desired_music_master_asset_id` +
`active_music_delivery_asset_id`. Replacement of any part resets the decision
to unchecked. Analyzer writes do not. There is no
`resolve_business_track_eligibility_before_sound`.

`resolve_business_track_eligibility` is the only playback gate. It calls
`resolve_business_track_eligibility_v1`, keeps the eligibility-review overlay,
and returns that result while `manual_content_gate` is false. When the gate is
true it also requires `resolve_business_content_admission` for the location
direction (album overrides artist; unreviewed is excluded) and a matching
approved sound review, or an artist sound auto-admission
(`business_artist_sound_auto`, migration `20270202120000`) when the track has
no explicit matching «Не допущен». Auto-admission does not skip rights or
direction admission and inserts no artists. It never turns a non-eligible legal result into
ELIGIBLE. `business_space_admissions` does not grant playback once the gate is
on. The review queue view `business_sound_admitted_albums` lists direction keys
for albums the content resolver allows. An approved album sibling is playable
for that direction; sound stays per track. The programme-item guard is a no-op
while the gate is off, so existing composition smoke keeps working.
No migration was applied to any shared or production database by this task.

## Listener impressions (pending owner apply)

Migration `20270124140000_practice_listener_comments.sql` is additive and is not
applied by the draft that adds it. Do not apply it from this change. New tables:
`practice_listener_comments`, `practice_listener_comment_reports`,
`practice_listener_comment_moderation_events`,
`practice_listener_comment_edits`,
`practice_listener_comment_notices`, plus the read view
`practice_listener_comment_feed`. No existing table is altered.
`practice_ratings` is not altered. The feed does not expose `user_id`,
email or a surname. `avatar_url` is the only picture field: a public https
address, or `/api/listener-comment-avatars/{comment_id}` when the listener
photo stays in private storage. The storage path and signed URLs are not
selected. An author reply uses the workspace avatar when that public address
is safe. When `avatar_url` is null, or the picture fails to load, the page
draws a round letter from the public display name. The private-photo proxy
returns bytes only when `practice_listener_comment_feed` contains that
impression, so an unpublished practice, a music product, a hidden row for
another viewer, and a deleted row are an empty 404. Writes stay on `service_role`. Listeners read published
rows and their own hidden rows. Authors read published rows on their practices
and cannot delete them. Notices are in-app only: the migration does not send
email or SMS. A moderator with `products.moderate` can hide a comment. The
application does not restore a hidden comment. `practice_listener_comment_edits`
stores one row per successful text edit so the edit rate limit is shared by
every app process. Reply throttling counts `author_reply` rows in the window.
Create, reply, edit and report limits are claimed with `pg_advisory_xact_lock`
and the matching insert in one transaction (`practice_listener_comment_insert_limited`,
`practice_listener_comment_edit_limited`, `practice_listener_comment_report_limited`).
A parallel burst cannot pass the same count. Those functions are executable
only by `service_role`.
Apply on production needs a separate decision from Sergey.

`20270126120000_listener_comments_all_product_kinds.sql` opens comments on
every published product kind, and only when `catalog_visibility` is `listed`
or `unlisted`. `selected_users` stays off the anon feed.
`20270127120000_listener_comments_public_visibility_owner_tx.sql` repeats that
gate and adds `practice_listener_comment_owner_delete` /
`practice_listener_comment_owner_return`. Those two functions are
`service_role` only. Each one updates the comment and inserts the journal row
in one transaction, and owner delete also removes notices for that comment.
Neither file is applied by this change. Production apply still needs Sergey.

### Disable without deleting data

Leave the tables in place. Do not deploy the listener-comment routes. The feed
view is granted `SELECT` to `anon` and `authenticated`. To hide that feed and
keep every row, revoke the view read. This statement is operator-only and is
not executed by the migration:

`REVOKE SELECT ON TABLE public.practice_listener_comment_feed FROM anon, authenticated;`

RLS already denies anon and authenticated writes. Reports, the moderation
journal and edit marks are not granted to those roles. Notices stay readable
by the recipient. `practice_ratings` and product moderation stay independent.
No rows need to be deleted to turn the feature off.

### Rollback of objects (operator only, not executed)

Run only after the feature is disabled and Sergey confirms the stored rows may
go. The migration file repeats these statements as comments and does not run
them. Order matters: the view and the child tables depend on
`practice_listener_comments`, and the comment policy depends on
`practice_listener_comment_row_visible`.

1. `DROP VIEW IF EXISTS public.practice_listener_comment_feed;`
2. `DROP TABLE IF EXISTS public.practice_listener_comment_notices;`
3. `DROP TABLE IF EXISTS public.practice_listener_comment_edits;`
4. `DROP TABLE IF EXISTS public.practice_listener_comment_moderation_events;`
5. `DROP TABLE IF EXISTS public.practice_listener_comment_reports;`
6. `DROP TABLE IF EXISTS public.practice_listener_comments;`
7. `DROP FUNCTION IF EXISTS public.practice_listener_comment_row_visible(uuid, uuid, uuid, text, timestamptz);`
8. `DROP FUNCTION IF EXISTS public.practice_accepts_listener_comments(uuid);`

Do not drop or rewrite `practices`, `practice_ratings`, `auth.users` or the
product-moderation tables. Those objects are not created by this migration, so
there is nothing to put back.

## Business access grants and workspace (pending owner approval)

Migration `20270120120000_access_grants_and_workspace.sql` is prepared but has
not been applied by this task. It is the single trial module for tasks
ba344b7f and 1e008ee8: `access_grants`, `access_paid_periods`,
`access_grant_events`, `business_space_admissions` and
`business_workspace_playback`. Additive only. No seed rows, no email in clear
text, no foreign key to `auth.users`. The admissions table is empty until
task 28d2b5bb writes rows. Payment providers are not called; a later payment
writes `access_paid_periods` through `recordPaidRenewal`.

Validation: `npm run test:business-workspace-trial`.
Details and rollback: `docs/business/access-grants.md`.
Continuation: the owner applies the migration through the established process.

## Business subscription payment (approved, not applied here)

Migration `20270205130000_business_subscription_payment.sql` is additive.
Sergey approved the payment tables on 2026-10-28. This change does not apply
the migration and does not call Tochka.

It allows `orders.order_kind = business_subscription` (no practice, no author
snapshot, 79900 kopecks). `business_subscription_periods` stores one paid
window per order. A repeated webhook does not move `paid_until` again.
`business_offer_acceptances` stores one offer acceptance per account.
RLS is on; `anon` and `authenticated` have no table privileges.
The payer check is the organization owner account. A player credential cannot
call the order or acceptance functions. A test payment does not move
`paid_until`. Author accrual for this order kind is `skipped`
(`platform_business_subscription`), so it does not enter the royalty review
queue. The three extra days of music after the period ends are not stored
in `paid_until`.

Rollback notes are comments at the top of the migration. They are not executed.
Smoke: `supabase/tests/business_subscription_payment_smoke.sql`, run by the
migration compile after the file is applied.

## Business subscription guest fulfilment (prepared, not applied here)

Migration `20270217120000_business_subscription_guest_fulfilment.sql` makes
`email_hash` optional in `access_paid_periods`, `business_subscription_periods`
and `access_grant_events`. Paid summaries now have a UUID primary key; the
unique `(email_hash, kind)` constraint preserves existing email upserts. A
partial unique `(user_id, kind) WHERE email_hash IS NULL` index isolates guest
summaries. Guest event uniqueness mirrors the existing email event index.
No existing paid rows are discarded by the schema change.

Settlement still records exactly one period per order, under the existing
order/payment row locks and per-kind advisory lock. Its start is the maximum
of payment time, gift end (resolved with a nullable email hash), and current
paid end found by user id or email hash. It adds 30 days once. Test periods
have `opens_access=false` and change neither paid summaries nor renewal events.
Receipt email is still only sent to the bank, never stored by this change.

Binding email alone leaves the guest summary readable by user id in both
`peek-reader.server.ts` and `supabase-store.ts`; readers take the maximum end,
never add periods. The next real renewal uses the legacy email upsert and
atomically removes the superseded NULL-hash summary for that user/kind after
including its end in the maximum. It creates no parallel guest/email summary.
Existing email-row ownership and trial identity resolution remain unchanged;
period history keeps its original nullable hash. No TS writer change is needed:
`PaidRow` / `recordPaidRenewal` accept an email hash, while guest settlement
writes through this SQL RPC with its partial-index conflict target.

Rollback prerequisites and service-role post-checks are in the migration.
Continue with CI's isolated migration compile and the extended
`business_subscription_payment_smoke.sql` before any owner-approved deployment.

## Guest practice ratings (pending owner apply)

Migration `20270121120000_guest_practice_ratings.sql` is additive and is not
applied by the draft that adds it. It creates `guest_listen_stats`,
`guest_listen_item_credit`, `guest_practice_ratings`,
`guest_practice_rating_events`, `guest_captcha_tokens`,
`guest_rating_activity` and `guest_rating_network_guests`. RLS is enabled and
only `service_role` can use the tables and RPCs. No `auth.users` rows are
inserted. `practice_ratings` and `set_practice_rating` are not altered.
`claim_guest_practice_ratings` links a guest row to an account.
`p_copy_to_account` defaults to false, so `practice_ratings` is not written.
The application passes true only when `GUEST_RATINGS_CLAIM_COPY_ENABLED` is
on, and only then calls the existing `set_practice_rating` once. An existing
account vote wins and supersedes the guest row without a rewrite. Guest rows
with `excluded_at` set are skipped by the claim, so a moderated-out vote never
reaches `practice_ratings`. Once a row is linked (`claimed_by_user_id`) or
superseded, `set_guest_practice_rating` refuses further guest edits. Rows are
not deleted. `guest_rating_listen_threshold_ms` is revoked from `PUBLIC`,
`anon` and `authenticated`. Apply and rollback steps are in
`docs/ratings/GUEST_RATINGS_ENABLEMENT.md`.

## Business declared rightsholder (pending owner approval)

Migration `20270112120000_business_declared_rightsholder.sql` is prepared but
has not been applied by this task. It adds nullable `declared_rightsholder_name`,
`declared_rightsholder_type` (`person` / `organization`) and
`declared_rightsholder_is_self` to `business_rightsholder_verifications`.
Named checks require either all NULL (legacy cases) or all populated, a trimmed
name length of 1..200, and `person` when the rights holder is the author.
The name must contain a non-whitespace character and have no leading or trailing
POSIX `[[:space:]]` whitespace, including tabs and newlines. The RPC strips this
whitespace before validating and storing the name.
No backfill is performed. Service-specific `provider_details` is unchanged.

`author_business_verification_set_declared_rightsholder(uuid,boolean,text,text)`
is an authenticated SECURITY DEFINER RPC with `search_path = public, pg_temp`.
It refuses support mode, locks only the caller's own verification, requires
`draft` status, validates and stores the trimmed name, type and self flag.
The form calls it after draft_v2/v3 and before evidence uploads and submission.
The admin proposal prioritizes this declaration over account binding, verified
payout name and profile name. The existing moderation RPC creates the rights
holder on approval if needed; account-level admission is unchanged.
`submit_v3` is unchanged: its `to_jsonb(v)` snapshot includes the added fields.

Validation: `scripts/business-declared-rightsholder-sql-unit.mjs`,
`scripts/business-declared-rightsholder-form-unit.mts` and
`scripts/admin-business-rightsholder-proposal-unit.mts`.
Continuation: owner reviews the migration, applies it through the established
deployment process, then checks self / other / legacy applications in the UI.

## Author Appreciation settings

`author_appreciation_settings` is an optional 1:1 table keyed by `author_id`.
It stores `listener_appreciation_enabled`,
`listener_appreciation_profile_enabled`, and
`listener_appreciation_free_products_default`. For an author with active
commercial access, an absent row means all three values default to `true`;
no mass backfill is required.

`practices.listener_appreciation_override` is nullable: `NULL` inherits the
author free-products default, while `true` and `false` are explicit product
overrides. These are visibility settings only; they do not create payments,
orders, ledger entries, commissions, or payouts.

## Author appreciation GetCourse intents

Migration `20260916120000_author_appreciation_getcourse_intents.sql` adds the
isolated `author_appreciation_payment_intents` table for the Stage 3A GetCourse
rollout. It records an `author_id`, optional `practice_id` and `user_id`,
email, whole-RUB minor amount, `author` or `product` surface, GetCourse deal
identifiers, a unique local deal number, and a unique idempotency key.

The only lifecycle states are `pending`, `paid`, `needs_review`, and `failed`.
RLS is enabled with no public or authenticated access; the application uses
the service-role client. Partial unique indexes protect non-null provider deal
IDs and numbers. `apply_author_appreciation_getcourse_callback` locks the
matching intent and moves a matching pending GetCourse callback to `paid` only
once; an amount, offer, status, or identifier anomaly becomes
`needs_review`.

Migration `20260917120000_author_appreciation_finance_projection.sql` projects
a paid intent into the existing author ledger as exactly one `sale_accrual`.
The correlation column is nullable unique
`author_ledger_entries.author_appreciation_intent_id`. Gross is
`author_appreciation_payment_intents.amount_minor`; commission, net, hold and
`available_at` reuse `resolve_author_commercial_terms` + `author_share_minor`.
Paid transition and accrual run in one transaction. Historical paid intents
are reconciled by `reconcile_author_appreciation_paid_intents` using the same
ensure RPC. No ordinary `orders`, `payments`, or entitlements are created.
GetCourse refunds are not automated
(`REFUND_AUTOMATION=MANUAL_OR_REQUIRES_GETCOURSE_PROCESS_EXTENSION`).

Migration `20260918120000_author_appreciation_finance_projection_status.sql`
adds `finance_projection_status` (`pending` | `projected` | `needs_review`),
`finance_projected_at`, and `finance_projection_result_code` on the intent.
Provider `status='paid'` is never rewritten to `failed`. If canonical accrual
cannot be created, the intent stays paid and is marked `needs_review` so
reconciliation can retry after the cause is fixed. Checkout fails closed when
`payout_eligible` is false or `resolve_author_commercial_terms` is not found.

# DATABASE.md

База данных проекта «АудиоЛад».

## Платформа

- Self-hosted Supabase на сервере Timeweb Cloud (Docker).
- Supabase Studio: http://72.56.232.160:8000
- Облачный supabase.com не используется как рабочая база.

## Подключение из приложения

Переменные окружения (имена без значений):

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

Клиенты: `src/lib/supabase/client.ts` (браузер), `src/lib/supabase/server.ts` (сервер).

Доступ к REST API: Nginx проксирует `https://audiolad.ru/rest/v1/` на Supabase Kong (`127.0.0.1:8000`).

## Известные таблицы

### practices

Даты продукта (миграция `20270308120000_product_first_publication_dates.sql`, подготовлена, в этой задаче на production не применяется):

- `created_at` – существующая дата создания записи продукта. Не дата аудиофайла. Триггер сохраняет её при UPDATE, включая исторический NULL.
- `first_published_at timestamptz NULL` – отдельная неизменяемая дата первого фактического выхода. Для новых продуктов заполняется БД при первом доступном `published`; правки и переиздание её не меняют. Существующие `published_at`, RLS, RPC публикации, расписание, outbox и SEO-контракты продолжают работать как прежде.
- `first_publication_date_unknown boolean NOT NULL` – признак неизвестной истории. Для старых записей изначально true, для новых false. Клиент не может изменить его или подставить свою дату публикации. Неизвестную историю нельзя превратить в сегодняшнюю дату переизданием.
- Восстановление берёт сохранённый `published_at` только при известном `created_at`, `created_at < published_at <= now()` и отсутствии более раннего свидетельства публикации в `practice_moderation_events`, противоречащего этой дате. Старые `published_at = created_at` из foundation backfill и даты при NULL creation не считаются доказательством. Транзакционный `scheduled_publish_notification_outbox` также подтверждает первый выход при совпадении с сохранённым `published_at`, даже если дата создания неизвестна; более ранняя история выхода исключает такой backfill. История модерации сама по себе не доказывает выход: одобрение могло предшествовать расписанию. Неоднозначные значения остаются NULL; существующие даты не переписываются.
- Перед backfill миграция вызывает существующий транзакционный claim наступивших расписаний: служебные UPDATE не должны проставить `published_at` в обход очереди индексации. Сетевых запросов миграция не делает. Никогда не публиковавшиеся черновики и будущие расписания без свидетельств прошлого выхода продолжают отслеживаться. Для одобренного расписания фактический выход – наступившее `scheduled_publish_at`, поскольку доступность вычисляется без воркера. Следующая запись, в том числе claim или скрытие продукта, фиксирует этот момент. До записи UI использует наступившее расписание только для явно отслеживаемых записей с пустым `published_at`. Позднее одобрение фиксирует момент одобрения.
- Кабинет (общий список и список музыки) показывает создание и для доступных публикаций первый выход. Публичные страницы всех типов показывают «Опубликовано <дата>». Формат календарной даты – `ru-RU`, `Europe/Moscow`; неизвестная дата публикации не выводится.

Порядок внедрения: сначала применить миграцию через штатный процесс, затем обновить приложение (загрузчики запрашивают новые поля). Проверка: `npm run test:product-publication-dates`; SQL-сценарии отдельно: `python3 scripts/product-publication-dates-isolated.py` (новый временный локальный PostgreSQL без подключения к рабочей БД).


Единая сущность аудиопродукта (практика, музыка или аудиопост). Используется в `/catalog` и кабинете автора.

Ключевые поля каталога: `id`, `title`, `slug`, `description`, `format`, `duration_minutes`, `price`, `is_free`, `status`, `product_kind`, `publication_class`, `music_usage_permission`, `catalog_visibility`, `is_catalog_listed`.

Отложенная публикация (миграция `20261210120000_practice_scheduled_publication.sql`): `scheduled_publish_at timestamptz NULL` — выбранный автором момент первого выхода в UTC. В интерфейсе это московское время (`Europe/Moscow`). `published_at` — фактический первый выход, не расписание. Публичная доступность вычисляется: `status = 'published'` и (`published_at <= now()` или расписание пустое/уже наступило). Отдельного воркера нет. Будущее расписание не прячет продукт, который уже вышел. Модерация по-прежнему выставляет `status = 'published'`; до наступления времени продукт не попадает в каталог, sitemap и публичные выборки. Если одобрение случилось раньше расписания, `published_at` остаётся NULL, пока нет записи. Пока колонка пуста, сортировка новинок, страница автора и sitemap lastmod используют эффективную дату: уже записанный `published_at`, иначе наступившее `scheduled_publish_at`. Миграция `20261211120000_claim_due_scheduled_practice_publications.sql` добавляет идемпотентную `claim_due_scheduled_practice_publications()`: она ставит `published_at = scheduled_publish_at` только у одобренных строк с пустым `published_at` и наступившим расписанием. EXECUTE с первого появления только у `service_role` (anon и authenticated отозваны). Миграция `20261212120000_scheduled_publish_notification_outbox.sql` сохраняет тот же EXECUTE и в той же транзакции пишет одну строку в `scheduled_publish_notification_outbox`. Функция возвращает число, не поля продукта. Штамп остаётся в запросе страницы. Очередь дренируется после ответа через `after()`: каталог, главная и страница автора не ждут IndexNow и Яндекс. Если callback не выполнился, строка остаётся pending до следующего серверного запуска. Доставка внешним API — at-least-once: одно событие на практику, повтор вызова безопасен. Аренда — не больше 5 строк, 15 минут и `lease_token`; завершить или вернуть строку может только тот же token. Успех Яндекса: `disabled`, `submitted`, `already_queued`. `quota_exhausted` остаётся pending. `auth_failed`, `invalid_user_id` и `host_not_verified` — dead-letter, не успешная доставка. Повторный claim не создаёт второе событие. Если процесс умер после записи, следующая серверная попытка видит pending. Если расписание уже прошло, а модератор одобряет позже, триггер оставляет `published_at = now()` момента одобрения; такая строка в claim не попадает.

Очередь переобхода (миграция `20270125120000_search_recrawl_queue.sql`, только новая таблица, без backfill и без изменения существующих строк): `public.search_recrawl_queue` хранит URL `https://audiolad.ru/...`, движок `yandex` или `indexnow`, тип и id сущности, причину, статус (`pending`, `leased`, `delivered`, `dead`, `rejected`), число попыток, `last_error`, `last_http_status`, `next_attempt_at`, `created_at`, `updated_at`. Уникальность — одна pending/leased строка на пару `(engine, url)`. RLS включён, политик для `anon` и `authenticated` нет, все права у них отозваны, EXECUTE функций только у `service_role`. Исторические 87 URL миграция не вставляет. Страницы больше не шлют Яндекс и не дренируют outbox отложенной публикации: воркер PM2 `audiolad-search-recrawl-worker` (`deploy/search-recrawl-worker.ecosystem.config.cjs`, примерно раз в 5 минут; `deploy.sh` перезапускает только его с нового релиза и не трогает веб-процесс `audiolad`) забирает due-расписание, переносит outbox в эту очередь и отправляет запросы. `409` — доставлено, `429` и нулевая квота — повтор на следующий день, `5xx`/`504` — экспоненциальная пауза до 6 часов и не больше 20 попыток. Проверка квоты, которая оборвалась по таймауту, не отменяет POST. `host_id` берётся только из списка хостов Яндекса при точном совпадении с `https://audiolad.ru` и совпадении с `YANDEX_WEBMASTER_HOST_ID`; чужой хост не используется. Откат — удалить функции и таблицу вручную, приложение не откатывает базу само:

```sql
DROP FUNCTION IF EXISTS public.search_recrawl_yandex_health();
DROP FUNCTION IF EXISTS public.reject_search_recrawl(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.dead_letter_search_recrawl(uuid, uuid, integer, text, integer);
DROP FUNCTION IF EXISTS public.retry_search_recrawl(uuid, uuid, integer, text, integer, timestamptz);
DROP FUNCTION IF EXISTS public.complete_search_recrawl(uuid, uuid, integer, integer);
DROP FUNCTION IF EXISTS public.take_due_search_recrawl(integer);
DROP FUNCTION IF EXISTS public.enqueue_search_recrawl(text, text, text, text, uuid);
DROP TABLE IF EXISTS public.search_recrawl_queue;
```

Необязательные SEO-поля публичной страницы продукта (миграция `20260906120000_practice_seo_fields.sql`, без backfill): `seo_primary_query` (text, max 120), `seo_title` (text, max 140), `seo_description` (text, max 300). NULL сохраняет прежние HTML title / description. Поля не делают продукт индексируемым сами по себе.

Product SEO v2 (миграция `20260908120000_product_seo_v2.sql`, без backfill) добавляет nullable `seo_about` и `seo_secondary_queries` (`text[]`, не более 10 фраз на уровне БД; каждую фразу валидирует сервер). Нормализованные и упорядоченные таблицы: `practice_seo_usage_items` (не более 8 непустых `content`), `practice_seo_faq_items` (не более 8 пар непустых `question`/`answer`), `practice_related_products` и `practice_related_listens`. Все используют `id`, `practice_id`, `position`, `created_at`, `updated_at`; позиции уникальны внутри продукта.

Колонка `seo_about` сохраняется в базе для отката и не удаляется. Она больше не участвует в активном Product SEO UX: не показывается на публичной карточке, не редактируется в кабинете автора, не входит в готовность SEO и не генерируется Autofill. Обычный PATCH без ключа `seo_about` не затирает сохранённое значение. Публичный блок «О продукте» берётся только из `description`.

Необязательный заголовок блока рекомендаций автора на публичной карточке (миграция `20260911120000_author_recommendations_title.sql`, без backfill): `author_recommendations_title` (text, nullable, max 80). Пустое / пробельное значение сохраняется как NULL. NULL показывает стандартный заголовок «Рекомендации автора». Колонка не меняет связи `practice_related_products`.

`practice_related_products` не допускает self-relation. Триггер разрешает target только если он `published`, не удалён и `catalog_visibility='listed'`; автор может связать только продукт своего author workspace, platform admin — любой такой продукт. Публичная RLS-политика повторно проверяет source и target при чтении, поэтому последующее снятие target с публикации или витрины не раскрывает relation. `practice_related_listens.listen_slug` проверяется БД только по безопасной lowercase slug-форме; будущий серверный код обязан сверять его с registry `src/lib/seo/listens/registry.ts`. Публичный вывод всех v2-таблиц доступен только у published listed source. Авторы управляют строками своих продуктов, platform admins — любых.

`catalog_visibility` — источник истины (`listed` | `unlisted` | `selected_users`). `is_catalog_listed` остаётся совместимым флагом и синхронизируется триггером: `listed` → true, `unlisted`/`selected_users` → false. Backfill: `is_catalog_listed=true` → `listed`, `false` → `unlisted` (никогда `selected_users`). Колонка без DEFAULT: legacy INSERT `is_catalog_listed=false` без `catalog_visibility` становится `unlisted`, а обычный INSERT без обоих полей — `listed` (через default `is_catalog_listed=true`).

Обычный каталог `/catalog` и `/api/catalog`: guest видит только `listed`; авторизованный — `listed` плюс свои `selected_users` по allowlist `practice_visibility_users`. `unlisted` в каталоге нет. Карточка скрывается, если у зрителя есть активный `user_practices` или `library_saves` (это не одно и то же; оба только убирают карточку из обычного каталога). Источник решения ordinary catalog — `applyOrdinaryCatalogEligibility`; legacy post-filter `is_catalog_listed === true` туда не применяется. Если viewer state (allowlist / grants / saves) недоступен, ordinary catalog отвечает ошибкой, а не «у пользователя ничего нет». Публичные витрины (главная, sitemap, editorial, страница автора) остаются listed-only.

Режим «Только по ссылке» = `published` + `unlisted`. Режим «Только выбранным пользователям» = `published` + `selected_users` + строка в `practice_visibility_users`. Allowlist означает только видимость, не grant и не запись в `user_practices`. `approve_and_publish_practice` / `publish_audio_product` сохраняют выбранное `is_catalog_listed` (миграция `20260805194500_preserve_catalog_listed_on_publish.sql`); starters остаются unlisted. `unpublish_approved_practice` и `start_practice_editing` не меняют `is_catalog_listed` / `catalog_visibility`: `status=unpublished` уже убирает продукт из публичных витрин (`20260929120000_preserve_catalog_visibility_on_unpublish.sql`, `20260915120000_preserve_catalog_visibility_on_start_editing.sql`). Переиздание через `publish_audio_product` снова применяет сохранённый выбор автора.

Сортировка каталога: `created_at.desc`.

Живое обновление публичных витрин (миграция `20261213120000_public_content_revision.sql`, в этой задаче на production не применяется): таблица `public.public_content_revision` хранит счётчик `scope` / `revision` / `updated_at` без id продукта, slug, названия, обложки, цены и режима видимости. Клиентам разрешён только SELECT; INSERT, UPDATE и DELETE политик нет. Триггер на `practices` увеличивает `scope='practices'`, если предыдущая или новая строка была на публичной поверхности (`practice_is_publicly_available` и `catalog_visibility IN ('listed','unlisted')`): первая публикация, наступившее расписание, снятие с публикации, удаление публичного продукта, переход listed/unlisted в непубличный режим и обратно, а также изменение полей уже публичного продукта. Тот же счётчик увеличивают `practice_topics`, `practice_price_promotions`, `publication_gallery_slides` и `audio_items`, только если связанная практика на публичной поверхности; DELETE берёт предыдущий id связи и не пишет его в строку ревизии. `authors` увеличивает счётчик, если у автора есть хотя бы один публичный продукт; `topics` — если тема используется хотя бы одним публичным продуктом. `practice_price_promotion_starts` счётчик не меняет. `GET /api/public-content/revision` сначала вызывает `releaseDueScheduledPublications()`, затем возвращает только `{ revision }` без кэша. Клиент хранит последний увиденный номер и после повторной подписки сравнивает его с текущим. В публикацию `supabase_realtime` добавляется только эта таблица; `public.practices` туда не добавляется и `REPLICA IDENTITY FULL` на неё не ставится. Событие для браузера — только «публичные данные могли измениться». Дальше каталог, главная и страница автора заново читают данные через текущие загрузчики (`/api/catalog` и серверный refresh). Строка ревизии остаётся читаемой и после того, как сам продукт перестал проходить публичный SELECT.

RLS включён. Политика SELECT: `Public can read published practices` — `practice_is_publicly_available(status, scheduled_publish_at, published_at) AND catalog_visibility IN ('listed', 'unlisted')`. `selected_users` читают allowlist / автор / admin / entitled (отдельные политики). `is_practice_author_member(uuid,uuid)` имеет `EXECUTE` у `authenticated` (нужно для RLS) и не имеет у `anon`. `audio_items`, gallery и `practice_topics` публично читаются только если `can_current_viewer_read_practice` разрешает родителя. Allowlist-таблица: клиентский SELECT своих/авторских строк, записи только через SECURITY DEFINER RPC.

Публичные discovery RPC: `get_public_quick_offer` отдаёт только `listed`; `get_public_promo_page` не делает `selected_users` публичным из‑за `guest_access_enabled` (гость не видит продукт; allowlisted/author/admin/entitled — да). Публичный SELECT `author_featured_products` и `playlist_items` не раскрывает `product_id` / слот для `selected_users`; публичные плейлисты остаются listed-only, кабинет автора и управление плейлистами сохраняются.

#### practice_visibility_users (2026-08-27)

Миграции: `20260901120100_practice_catalog_visibility_modes.sql`, `20260901120200_create_practice_order_visibility.sql`, `20260901120300_public_playlist_selected_visibility.sql`, `20260901120400_fix_visibility_allowlist_author_policy.sql` (restamp of unapplied `20260830120100`–`20260830120400`; never present in production history).

| Колонка | Тип | Правила |
|---------|-----|---------|
| `practice_id` | uuid NOT NULL | FK `practices(id)` ON DELETE CASCADE |
| `user_id` | uuid NOT NULL | FK `auth.users(id)` ON DELETE CASCADE |
| `created_by` | uuid NULL | FK `auth.users(id)` ON DELETE SET NULL |
| `created_at` | timestamptz | default now() |

UNIQUE `(practice_id, user_id)`. Это только VISIBILITY: пользователь может увидеть `selected_users` продукт. Не purchase, не grant, не claim, не library save. Lookup автора — exact email или exact UUID через `lookup_practice_visibility_user` (rate limit 20 / 10 мин, generic not-found). Не использовать editorial search / service-role ilike.

#### product_kind / music_usage_permission (2026-07-29, audio_post 2026-08-05)

Миграции: `20260729200000_practice_product_kind_music.sql`, `20260805120000_practice_product_kind_audio_post.sql`.

| Колонка | Тип | Правила |
|---------|-----|---------|
| `product_kind` | text NOT NULL DEFAULT `practice` | `practice` \| `music` \| `audio_post`; после первой публикации (`published_at IS NOT NULL`) смена запрещена триггером. Phase 1: legacy shadow рядом с `publication_class`. |
| `music_usage_permission` | text NULL | для `practice` и `audio_post` всегда NULL; для `music` при публикации обязательно `listen_only` \| `platform_reuse_allowed` |

#### Music WAV master foundation (Slice 1)

Migration `20261007120000_music_wav_master_foundation.sql` adds an isolated,
versioned music-master pipeline. `audio_items` remains the logical track and
its existing `audio_path` stays the sole listener/public playback pointer.

- `music_audio_assets` holds immutable verified masters and future stream
  derivatives: item relation, optional source-asset link, role, private
  bucket/path, accepted MIME, original name, verified size/duration and
  lifecycle (`uploading`, `verified`, `rejected`, `abandoned`).
- `audio_items.active_music_delivery_asset_id` is an intentionally NULL
  future pointer; its trigger only permits a verified `stream` asset for the
  same item. Slice 1 never writes it.
- `music_transcode_jobs` is a separate durable queue bound to one master
  asset. States: `queued`, `processing`, `ready`, `failed`; a partial unique
  index permits at most one queued/processing job per source asset. Lease and
  safe-error columns are reserved for a later worker.
- Private buckets: `music-masters` accepts WAV variants up to 300 MiB;
  `music-streams` reserves private MP3 delivery. Neither has browser
  `storage.objects` policies or public reads. The server issues master upload
  tokens only after author/product checks.

Finalization materializes the private master server-side, uses `ffprobe` for
the authoritative positive duration, then atomically marks the asset verified
and queues the job. No stream object, FFmpeg worker, public playback change,
or legacy backfill is part of Slice 1.

#### Per-asset storage provider for music masters

Migration `20270411120000_music_master_storage_providers.sql` adds an additive
hybrid-storage layer without changing existing file locations:

- `music_audio_assets.storage_provider` is `supabase_file` by default and may
  be `timeweb_s3` only for master assets. Streams remain on `supabase_file`.
- `storage_bucket = music-masters` remains a logical namespace; the physical
  S3 bucket is server configuration and is never stored in browser-readable
  data.
- `content_sha256` records the verified bytes. A verified master may change
  only this hash, `storage_provider` and `updated_at`; provider switching
  requires a previously recorded unchanged hash.
- `music_storage_copies` is the service-only idempotency and verification
  ledger for shadow copy, cutover and rollback. It does not authorize deletion
  of the local source. `source_released_at` records when the Supabase master
  duplicate was removed after cutover (migration `20271126130000`, restamp of
  `20270412120000` after catalog `20271126120000`; never in production history).
- `music_storage_cleanup_jobs` durably records both providers before a track
  teardown. `pending` objects can be retried after a transient delete failure;
  `blocked` objects are never auto-deleted until teardown is confirmed.
- `music_storage_daily_metrics` contains daily operation/error/byte counters.
  Only `service_role` can call `record_music_storage_metric`.

Both tables have RLS enabled and no browser policies. Existing rows are
backfilled by the column default to `supabase_file`, so deploying the migration
alone does not activate S3 or change listener playback.

#### Music transcode worker (Slice 2)

Migration `20261007140000_music_transcode_worker.sql` adds worker RPC and an
optional `music_transcode_jobs.output_asset_id` to a verified `stream` asset.
A ready job must point at a verified stream of the same master, have
`completed_at`, and clear its lease. Service-role RPCs claim the oldest queued
job with `FOR UPDATE SKIP LOCKED`, renew/release the lease, recover stale
processing rows, and complete or fail with safe error text only.

The worker writes the MP3 256 kbps derivative to private `music-streams` at
`<audio_item_id>/<source_asset_id>/mp3-256.mp3`. Reuse of an existing verified
stream row first checks DB identity, then downloads the private object and
re-runs ffprobe. A matching identity with a missing or invalid object is
repaired in place (same asset id and path). Renew/complete/fail/release
require a still-valid lease (`lease_expires_at > clock_timestamp()`); expired rows go
through `recover_stale_music_transcode_jobs`. It never sets
`audio_items.active_music_delivery_asset_id` or `audio_items.audio_path`.
Public playback stays on the legacy pointer until a later delivery slice.

#### Music delivery promotion (Slice 3)

Migration `20261007150000_music_delivery_promotion.sql` adds
`audio_items.desired_music_master_asset_id` (verified master of the same item)
and `promote_music_item_delivery(audio_item_id, stream_asset_id)`. Promotion
sets `active_music_delivery_asset_id` only when the stream is a verified
`music-streams` object whose `source_asset_id` equals the current desired
master. Stale completions of an older master return false and leave the
current pointer. Failed transcodes do not touch the pointer. Browser roles
cannot update either pointer column; service-role `complete_music_transcode_job`
promotes in the same transaction after the job becomes ready.
`finalize_music_master_asset` sets `desired_music_master_asset_id` only on the
real `uploading → verified` transition and enqueues the first job then. A
verified retry with matching metadata is idempotent: it returns the asset and
does not change desired/active or create another job. Direct music MP3 finalize
uses service-role `activate_music_direct_mp3_delivery`, which atomically sets
`audio_path` and clears both desired and active pointers so a later stale WAV
completion cannot take delivery back. Both activate and uploading→verified
finalize reuse `practice_is_content_locked_after_sale` and block replacement when
any current audio exists (`audio_path`, active stream, or desired master).
Locked promotion of a replacement stream leaves the delivered active stream
unchanged and clears the stale desired pointer. Public listen signs the active stream
when it is valid and otherwise falls back to `audio_path` in `practice-audio`.
Masters are never signed. Stale `complete_music_transcode_job` may still mark
the job `ready`, but promotion is a no-op when the source is no longer desired.


#### publication_class (2026-08-25, Phase 1)

Миграция: `20260825133000_practice_publication_class.sql`.

| Колонка | Тип | Правила |
|---------|-----|---------|
| `publication_class` | text NULL | `practice` \| `course` \| `audiobook` \| `release` \| `post`; NULL = старая запись, класс читается из `product_kind`. Backfill нет. |

Новые черновики кабинета пишут оба поля. Тень `product_kind`:

- `practice` / `course` / `audiobook` → `practice`
- `release` → `music`
- `post` → `audio_post`

Course / audiobook не выводятся из `format`. Section / Module tables в Phase 2A нет.

#### Course content foundation (2026-08-26, Phase 2A)

Миграция: `20260827120000_course_content_foundation.sql`.

Одна публикация → уроки → блоки. `publication_id = practices.id`. Parent
обязан иметь явный `publication_class = 'course'` (BEFORE INSERT/UPDATE
trigger `enforce_course_content_parent_is_course`). Legacy NULL+practice
не считается курсом. Backfill / `UPDATE practices` / смена
`publication_class` / авто-уроки из `audio_items` — нет.

| Таблица | Назначение |
|---------|------------|
| `course_lessons` | Уроки курса: `title`, `position >= 0`. Индекс `(publication_id, position, id)`. Лимита 30 нет. |
| `course_lesson_blocks` | Блоки `audio` \| `text` \| `file`. `asset_id` полиморфный (audio → `audio_items.id` того же курса, file → `publication_files.id`). text: `asset_id IS NULL`, payload `{ text: string }`. |
| `publication_files` | Приватные файлы. Phase 2A: `mime = 'application/pdf'`, `size_bytes <= 20MiB`. Колонки публичного URL нет. |
| `course_completion_ctas` | 1:1 CTA курса (`publication_id` PK). `title`, `description`, `button_text`, `url`, `enabled`. Не `promo_*` и не блок урока. |

### Studio audiobook projects

Миграция: `20260911130000_audiobook_projects_and_chapters.sql`.

Изолированный author-only domain Studio: он не связан с `studio_projects`,
`practices` или `audio_items`. `audiobook_projects.author_id`
ссылается на `authors.id`; title нормализуется сервером и ограничен 1–200
символами. `audiobook_chapters.project_id` удаляется каскадно с книгой,
а `position` уникален внутри книги и хранится непрерывно от 1. Создание и
удаление главы выполняют отдельные service-role RPC под блокировкой проекта;
удаление нормализует позиции в той же транзакции. Reorder
выполняет service-role RPC `reorder_audiobook_chapters` после server-side
проверки author membership; RPC принимает полный ordered set и проверяет
его точное совпадение с главами книги.

#### Fragments (2026-09-11)

Миграция `20260911140000_audiobook_chapter_fragments.sql` добавляет
`audiobook_fragments`: приватные исходные аудиофайлы главы с непрерывной
`position`, размером до 200 MiB и состоянием `uploading` или `active`.
`reserve_audiobook_fragment` под блокировкой проекта атомарно резервирует
квоту книги 5 GiB и следующую позицию. Объект кладётся браузером напрямую в
private bucket `audiobook-fragments` по signed upload token; в
Next API не передаётся тело файла. Finalize проверяет объект в Storage и
переводит зарезервированную строку в `active`; повторный finalize идемпотентен.
`delete_audiobook_fragment` удаляет строку и нормализует позиции в одной
транзакции. Storage-очистка после удаления фрагмента, главы или проекта
выполняется приложением best-effort и не отменяет удаление данных БД.
Записи с микрофона сначала сохраняются браузером локально: IndexedDB stores
`recording_drafts` (метаданные) и `recording_chunks` (1-секундные Blob chunks)
используются в serial transaction-complete записи. После безопасного drain при
stop готовый черновик в FIFO порядке использует тот же reserve → signed direct
upload → finalize путь с `source_type='recording'`. Для уже зарезервированного
фрагмента восстановление сначала вызывает idempotent finalize и повторно
загружает только если объект отсутствует. Локальные черновики не являются
данными БД: отдельных таблиц и миграций для них нет.

### Studio draft projects (long-form user audio)

Миграция `20260928120000_studio_longform_asset_limits.sql` поднимает **только**
bucket `studio-draft-assets` до `file_size_limit = 314572800` (300 MiB) и
лимиты строк `studio_project_assets` / `studio_asset_sources`. Другие bucket
(practice-audio, publication-files, user-avatars, audiobook-fragments) не
меняются. Аудиокнижный лимит фрагмента 200 MiB остаётся.

Канонические константы приложения (`src/lib/studio/limits.ts`):

| Лимит | Значение |
|-------|----------|
| `MAX_STUDIO_AUDIO_DURATION_SECONDS` | 10800 (3 часа) |
| `MAX_STUDIO_ASSET_BYTES` | 314572800 (300 MiB) |
| `MAX_STUDIO_PROJECT_BYTES` | 786432000 (750 MiB) — без изменения |

`upload_state` на `studio_project_assets`: `reserved` → `uploading` →
`processing` → `ready` | `failed`. Существующие строки backfill в `ready`.
`upload_state_changed_at` обновляется на каждом переходе состояния; stale
cleanup смотрит на него, не на `created_at`. Квота проекта считает
`reserved` + `uploading` + `processing` + `ready`; `failed` не занимает
квоту. Playback, download, list и ссылки в `project_data` принимают только
`ready`.

`duplicate_studio_project` создаёт новые project-ref строки на те же
immutable `studio_asset_sources` и **не** копирует Storage. После
`20260928120000` DEFAULT `upload_state` стал `'reserved'`; миграция
`20261002120000_studio_duplicate_project_upload_state_ready.sql` явно
ставит `upload_state = 'ready'` и `upload_state_changed_at = now()` на
скопированных refs. Та же миграция системно чинит живые shared refs с
`upload_state='reserved'`, `source_id <> id`, живым source и (если
каталог `storage.objects` есть) существующим объектом. `source_id = id`
(обычный in-progress upload) не трогается.

Загрузка: JSON reserve (метаданные) → браузерный signed PUT напрямую на
Storage host (`NEXT_PUBLIC_SUPABASE_URL/storage/v1/object/upload/sign/...`) →
finalize. Тело файла не проходит через Next.js. Клиентская длительность
(HTMLAudioElement `preload=metadata`) — только preflight; authority на
finalize — размер объекта в Storage + `ffprobe`. Если PUT принят Storage,
а браузер потерял ответ, клиент не создаёт новый reserve и вызывает
finalize той же строки; совпадение размера + успешный probe → `ready`.
Неполный/отсутствующий объект даёт `upload_not_complete` без снятия
reservation, retry переиспользует её. Сверх 300 MiB, 10800 с или
невалидное аудио отклоняется, объект удаляется, reservation снимается.

Замена готового ассета (`replaceStudioProjectAsset`) пишет
`pending_source_id` / `pending_storage_path` / `pending_reserved_at`, не
трогая ready-поля. Ошибка PUT/abort/finalize чистит pending и Storage
orphan; старый ready-актив остаётся. Stale pending старше 8 часов
снимается cleanup без `release` ready-строки.

Orphan cleanup: `studio_cleanup_stale_asset_uploads` (лениво из reserve).
`p_max_age` игнорируется. State-aware TTL от `upload_state_changed_at`:
reserved 30 мин, uploading 8 ч (медленный 300 MiB PUT), processing
45 мин, failed 15 мин. `ready` никогда не release-ится этим RPC.

Peaks V1 схема и хелперы сохранены, но finalize **не** вызывает FFmpeg
peaks. Готовность ассета не зависит от peaks. Timeline/playback используют
fallback waveform. Peaks generation — отдельный шаг (PR3b), не worker.

Новые/изменённые SECURITY DEFINER RPC этой миграции: `EXECUTE` только у
`service_role`. `REVOKE ALL` у `PUBLIC` / `anon` / `authenticated`. Клиент
не вызывает privileged RPC напрямую — только Next.js API + service role.

**Ручная приёмка после merge/deploy (не в этом PR):**

- A: реальный файл 70–90 мин — reserve → PUT → finalize → play/save/export
- B: синтетический ~3 ч — accept
- C: >3 ч — reject с текстом «Максимальная продолжительность одной аудиодорожки — 3 часа.»
- D: >300 MiB — reject с текстом про 300 МБ
- E: сумма дорожек проекта >750 MiB — reject

Production DB mutation этой миграции — только после отдельного merge/deploy
gate. Старые объекты `studio-draft-assets` продолжают открываться через
signed Range playback без повторной загрузки.

**Доступ:** наличие строки урока / блока / файла / CTA **никогда** не даёт
чтение. Learner SELECT policy нет. RLS: ENABLE, REVOKE PUBLIC/anon, нет
public SELECT, author members (`owner`/`editor`) CRUD, `service_role` ALL.
Чтение слушателем — только server + service role после
`canAccessCourseContent` (`user_practices` entitlement / автор / platform
admin). Будущий learner API обязан сначала резолвить родительский курс,
затем helper, затем читать. GET-by-lesson-id без parent check запрещён;
эндпоинта в этом PR нет.

#### Course access levels foundation (Phase 1)

Миграция: `20260923120100_course_access_levels_foundation.sql`. Additive only.
No mass INSERT of Level 1 catalog rows. No finance / checkout changes.

| Объект | Назначение |
|--------|------------|
| `practice_access_levels` | Optional catalog of paid tiers for one `practices.id`. Columns: `level >= 1`, `title`, `description` NULL, `upgrade_price` NULL/`>= 0`, `currency='RUB'`. UNIQUE `(practice_id, level)`. FK CASCADE. Empty catalog = legacy single Level 1. Ordering uses `level`. Not a second public Product. |
| `course_lessons.required_access_level` | `integer NOT NULL DEFAULT 1`, CHECK `>= 1`. Existing lessons stay available to ordinary owners. No learner filtering in this phase. |
| `user_practices.access_level` | `integer NOT NULL DEFAULT 1`, CHECK `>= 1`. One entitlement row per `(user, practice)`. Higher includes lower. Existing purchases become Level 1 via DEFAULT, without a backfill UPDATE. |
| `user_practices.access_source` | Existing values plus `external_manual` (future external payment / one-time link). No `upgrade` source — native upgrade stays `purchase`. |
| `grant_practice_access(user_id, practice_id, target_level, access_source, metadata)` | Canonical SECURITY DEFINER grant. Monotonic only here: `INSERT … ON CONFLICT DO UPDATE SET access_level = GREATEST(current, target)`. No table-wide anti-downgrade trigger — trusted service_role UPDATE may lower (future refund/revoke). |
| `grant_practice_purchase_access(order_id)` | Backward-compatible Level-1 wrapper for paid Tochka orders. Same call shape; does not lower a higher entitlement. `EXECUTE` granted to `service_role` only (PUBLIC / anon / authenticated revoked). |

**Target validation:** Level 1 is always grantable (implicit baseline). Level 2+ requires a matching `practice_access_levels` row. Products with no catalog rows accept only Level 1.

**Course-only public path:** `grant_practice_access` rejects `target_level > 1` unless `practices.publication_class = 'course'`. This is not a table CHECK, so future product types can grow without a schema rewrite. Ordinary audio practices cannot receive L2 through the grant RPC.

**Security:** `authenticated` / `anon` cannot EXECUTE `grant_practice_access` or `grant_practice_purchase_access`. `service_role` has EXECUTE on both. Clients cannot INSERT/UPDATE/DELETE `user_practices` or `practice_access_levels`. Users may SELECT their own `user_practices` (including `access_level`). Authors cannot client-side grant paid levels. Writes go through service_role / SECURITY DEFINER only.

#### Course access levels author editor (Phase 3)

SQL readiness for a non-empty catalog is additive in
`20260924120000_course_access_levels_moderation_readiness.sql` (v6).
No new tables. Author catalog writes stay on `practice_access_levels` via
`/api/author/products/[id]/course/access-levels` after
`requireCourseBuilderReadAccess` / `requireCourseBuilderMutationAccess`.
The browser never receives the service-role key. Preferred: no new
authenticated INSERT/UPDATE/DELETE RLS on `practice_access_levels`.
`course_lessons.required_access_level` is assigned in the existing lesson
PATCH/POST. Raising a lesson level after `getPracticeSaleLock` is
forbidden; lowering is allowed. Deleting a level is only the highest
non-L1 row, and only when no lessons and no `user_practices.access_level >= level`.
`practices.price` is not written by this editor. SQL
`assert_practice_moderation_ready` now uses the same access-level DETAIL
codes as TS when catalog rows exist; empty catalog stays legacy. Author
lesson POST/PATCH parse `requiredAccessLevel` strictly when the field is
present. Level title/description reject HTML markup.

#### Course access-level native upgrade checkout (Phase 4)

Additive migrations: `20260925120000_course_upgrade_order_kind.sql`,
`20260925120100_create_course_upgrade_order.sql`,
`20260925120200_fulfill_tochka_course_upgrade.sql`,
`20260925120300_create_course_upgrade_order_idempotency.sql`,
`20260925120400_course_upgrade_canonical_sale.sql`,
`20260925120500_course_upgrade_canonical_sales_projection.sql`,
`20260925120600_course_upgrade_canonical_sales_amount_match.sql`,
`20261001120000_course_upgrade_entitled_unpublished.sql`,
`20261003120300_create_course_upgrade_order_pending_kind.sql`,
`20261005120000_create_course_upgrade_order_base_price_snapshot.sql`.

| Объект | Назначение |
|--------|------------|
| `orders.order_kind` | `TEXT NOT NULL DEFAULT 'product_purchase'`. Existing rows stay base purchases via DEFAULT. `course_upgrade` is a sequential access-level upgrade for the same `practices.id`. `studio_music_license` is a Studio-use license for a music publication (see below). Not a second public Product. |
| `orders.target_access_level` | `INTEGER NULL`, CHECK NULL or `>= 1`. `course_upgrade` requires `>= 2`. Immutable snapshot. Not duplicated on `payments`. |
| `create_course_upgrade_order` | Authenticated RPC (`v5`). For a new key, server derives `current+1` and `practice_access_levels.upgrade_price` (integer RUB → kopecks). Ignores client amount. Requires an ACTIVE entitlement. An already-entitled learner may start the next sequential upgrade even when the course is unpublished; strangers still hit `practice_not_published` / commercial catalog gates. Does **not** use `already_owned`. Reuses pending `course_upgrade` via kind-scoped unique index. Replay of an existing key for the same user/practice/`course_upgrade` returns the original snapshot before recomputing `current+1`. Fresh INSERT writes `amount_minor`, `price_minor_snapshot`, and `base_price_minor_snapshot` as the charged upgrade amount (`v_amount_minor`). |
| `fulfill_tochka_payment_transactional` | Same function, latest body replaced (`20261003120400`). `product_purchase` still calls `grant_practice_purchase_access`. `course_upgrade` calls `grant_practice_access(..., target, 'purchase', {granted_via:'course_upgrade'})` inside the same transaction. `studio_music_license` grants `studio_music_entitlements` only and never writes `user_practices`. Success is not `access_inserted`. Entitlement `access_source` is not rewritten. |
| Canonical sale (`course_upgrade` / `studio_music_license`) | Paid order + succeeded real payment + valid amount/currency (`p.amount_minor = o.amount_minor`, `p.currency = o.currency`, `p.currency = 'RUB'`). Defined by the paid transaction, not by historical `user_practices.access_source`. Helpers: `canonical_sale_has_paid_access`, `canonical_sale_qualifies`. `author_canonical_sales_base` uses the same payment/order money invariant. `product_purchase` still requires `access_source='purchase'`. |
| Delete guard | Cannot DELETE a `practice_access_levels` row while a pending/paid `course_upgrade` targets that level. Failed/cancelled/refunded do not block; a later attempt uses the live catalog price. Fulfill charges the order snapshot, not live `upgrade_price`. |

`price_minor_snapshot` on an upgrade order is the charged upgrade amount (same as `amount_minor`), because `/api/payments` requires them equal. Base `already_owned` is unchanged.

Pending uniqueness is `(user_id, practice_id, order_kind)` where `status='pending'` (`orders_one_pending_per_user_practice_kind_idx`). Listener and Studio pending orders can coexist. `create_practice_order` reuses only `product_purchase` pendings; `create_course_upgrade_order` reuses only `course_upgrade` pendings.

#### Studio music entitlements (PR1 foundation)

Migrations: `20261003120000_studio_music_entitlements.sql`,
`20261003120100_studio_music_license_orders.sql`,
`20261003120200_create_practice_order_pending_kind.sql`,
`20261003120300_create_course_upgrade_order_pending_kind.sql`,
`20261003120400_fulfill_tochka_studio_music_license.sql`,
`20261003120500_studio_music_canonical_sales.sql`,
`20261003120600_studio_music_entitlement_order_revoke.sql`.

Publication-level Studio-use right for music (`product_kind=music` or `publication_class=release`). Album = one row on `practices.id` covering all `audio_items`. This is **not** listen access and **not** `user_practices`.

| Объект | Назначение |
|--------|------------|
| `studio_music_entitlements` | `user_id`, `practice_id`, `grant_source` (`purchase` \| `free` \| `owner`), optional `order_id` (required for purchase), `granted_at` / `created_at`, `revoked_at` / `revoke_reason`. Partial UNIQUE `(user_id, practice_id) WHERE revoked_at IS NULL`. Partial UNIQUE `(order_id) WHERE order_id IS NOT NULL` (active or revoked — one row per paid order). FK `practice_id` ON DELETE RESTRICT. RLS: users SELECT own rows; writes only via SECURITY DEFINER / `service_role`. |
| `can_acquire_studio_music` | New grant only: published music/release + `music_usage_permission='platform_reuse_allowed'` + commercial visibility. Later permission/price/unpublish changes do **not** revoke an existing grant. |
| `has_studio_music_entitlement` / `can_use_music_in_studio` | Active stored grant, or live `author_members` owner/editor. Must **not** live-check current `platform_reuse_allowed`. Must **not** be used by ordinary listen APIs. |
| `create_studio_music_order` | Authenticated RPC. Amount from `resolve_studio_music_acquisition` (PR3.1). `auto_2x_listener` = `2 ×` listener checkout effective; `fixed` = `studio_music_price_minor`; `free` → `practice_not_for_sale`. Client is not the price source. `already_studio_entitled` is separate from listener `already_owned`. Expected-amount race → `price_changed`. |
| `acquire_free_studio_music` | Authenticated RPC. First factual acquire when **Studio** pricing is free (not listener `is_free`). Permanent entitlement, no order. Idempotent. |
| Refund / revoke | `payment_refunds` still do **not** auto-revoke listen or Studio access. `revoke_studio_music_entitlement` (admin, current active user+practice row) and `revoke_studio_music_entitlement_for_order` set `revoked_at`. The order hook updates **only** `WHERE order_id = p_order_id AND revoked_at IS NULL` (purchase rows). It must not revoke another order, a newer repurchase, `grant_source='free'`, or live owner/editor access. Grant/fulfill of a revoked `order_id` does not insert a new active row. A later lawful order B for the same user+practice may grant again. Publication edits never revoke. Exported Studio MP3s are not clawed back. |
| Sale lock | `practice_is_content_locked_after_sale` also treats active Studio entitlements as a lock. Paid Studio orders already lock via `orders.status='paid'`. |
| Finance | Paid `studio_music_license` qualifies in `canonical_sale_has_paid_access` from the paid order (no fake `user_practices`). `ensure_author_sale_accrual` already accrues any succeeded payment with `author_id_snapshot`. Listener `product_purchase` still requires `access_source='purchase'`. |

Owner path: live `is_practice_author_member` (owner/editor). MVP does not store an `owner` entitlement row. Leaving the author workspace drops that live path unless a purchase/free grant exists.

**Out of scope for this foundation:** Studio UI, catalog overlay, attach-to-project, full-track Studio playback, FFmpeg worker/render, `studio_price` column, `studio_allowed` flag.

PR2 (app-layer, no schema change): Studio catalog browse + MPEG preview clip +
server Studio price / ownership labels. Still out of scope: checkout / «Купить»,
free acquire callers, attach-to-project, full-track Studio playback, FFmpeg.

PR3 (app-layer, no schema change): Studio catalog acquire + paid checkout.
`POST /api/studio/music/acquire` calls `acquire_free_studio_music`.
`POST /api/checkout/studio-music` calls `create_studio_music_order` then
reuses `startTochkaCheckoutForPendingOrder`. No new finance rules, no
`user_practices` writes. Still out of scope:
attach-to-project, full-track Studio playback, FFmpeg.

PR3.1 (additive): independent listener vs Studio pricing.
Migration `20261003120700_studio_music_independent_pricing.sql`.
Columns `practices.studio_music_pricing_mode` (`free` \| `auto_2x_listener` \|
`fixed`) and `practices.studio_music_price_minor` (fixed only, kopecks,
whole-ruble 49–100000 ₽). Only for music/release with
`platform_reuse_allowed`. Backfill: existing eligible free listener →
`free`; existing eligible paid listener → `auto_2x_listener`. No existing
track changes price. Canonical resolver
`resolve_studio_music_acquisition` is used by catalog, free acquire, paid
order, and `price_changed`. Catalog `free` filter = Studio-free, not
`practices.is_free`. Entitlements stay permanent. Finance 70/30 and
`platform_absorbs` unchanged.

PR4 (additive): catalog music attaches to a Studio project by reference.
Migration `20261004120000_studio_catalog_project_assets.sql`.
`studio_project_assets.source_type` adds `catalog`. New columns
`catalog_practice_id` / `catalog_audio_item_id` (FK RESTRICT to
`practices` / `audio_items`). Catalog rows have `storage_path` NULL,
`source_id` NULL, `size_bytes = 0`, `upload_state = ready`. No copy into
`studio-draft-assets`. Trigger rejects mismatched
`audio_item.practice_id`. Partial UNIQUE
`(project_id, catalog_practice_id, catalog_audio_item_id) WHERE
deleted_at IS NULL AND source_type='catalog'` — soft-deleted rows do not
block reattach. RPC `attach_studio_catalog_project_asset` is
`service_role` only and gates with `can_use_music_in_studio` (never
`user_practices`). `project_data` stays schemaVersion 2; tracks still
only store `assetId`. Full playback is a same-origin stream after a
fresh entitlement/author check. Render of an active catalog track is
rejected until PR5 (`catalog_music_render_not_available`). Existing
upload/recording rows stay valid.

PR4.1 (hotfix, additive function replace only):
Migration `20261004120100_studio_catalog_attach_asset_id.sql`.
`studio_project_assets.id` stays `uuid PRIMARY KEY` with **no column
default** (applied in `20260809150000`; upload/recording still pass a
client UUID). `attach_studio_catalog_project_asset` now INSERTs
`id = gen_random_uuid()`. Same signature and access rules as PR4.
No table-level DEFAULT. No Storage copy. `project_data` stays
schemaVersion 2.

**Storage:** private bucket `publication-files` (не `personal-materials`,
не `practice-audio`, не public). Нет storage SELECT для anon/authenticated.
Валидация PDF переиспользует magic `%PDF-` / MIME / 20MB cap из
personal-materials, но объекты пишутся только в `publication-files`.

#### publication_gallery_slides (2026-08-25, Phase 1B Product Gallery)

Миграция: `20260825150000_publication_gallery_slides.sql`.

Одна таблица extra-слайдов 1:1 для Product Gallery. Это не галерея каждого класса публикаций.

| Колонка | Тип | Правила |
|---------|-----|---------|
| `publication_id` | uuid NOT NULL | FK `practices.id` ON DELETE CASCADE |
| `image_url` | text NOT NULL | публичный URL в `practice-covers` |
| `image_manifest` | jsonb NOT NULL | тот же shape, что `practices.cover_image` |
| `position` | integer NOT NULL | 0..29; каталог читает `position ASC, id ASC` |
| `alt` | text NULL | до 200 символов, без переносов |

Лимит 30 слайдов — CHECK + INSERT trigger. RLS: public SELECT для published; author members CRUD.

Eligibility только в приложении через `isProductGalleryEligible` / `resolvePublicationClass`: `practice` / `course` / `audiobook` / `release` (включая legacy NULL+`practice` и legacy `product_kind=music`). `post` / `audio_post` не создают и не показывают слайды. Колонки класса на слайдах нет. Cover остаётся на `practices`. Обложки отдельных музыкальных треков в витрину не копируются. Backfill / `UPDATE practices` нет.

Трек vs альбом для музыки не хранится отдельным полем: 1 `audio_item` → «Музыкальный трек», ≥2 → «Музыкальный альбом».

Для отправки обычного аудиопродукта на модерацию `assert_practice_moderation_ready` требует только непустое название и хотя бы один `audio_item` с загруженным файлом и определённой длительностью. Описание продукта и треков, обложка, формат, темы, SEO, цена и рекомендации не участвуют в readiness. Для `audio_post` сохраняется ограничение ровно на один `audio_item` на уровне readiness / UX (не CHECK на число треков). Миграция: `20260913120000_minimal_product_moderation_readiness.sql`.

Для `publication_class='course'` `assert_practice_moderation_ready` не требует плоских `audio_items`. Готовность курса — семантическая: ≥1 `course_lessons` и у каждого урока ≥1 валидный блок (`text` с непустым `payload.text`, `audio` с загруженным `audio_items`, либо `file` с `publication_files`). Остаточные плоские треки курс не валят. `published_at` не освобождает от этой проверки: TS-gate и SQL совпадают на первом publish и на republish / start-editing. Если в `practice_access_levels` нет строк, каталог уровней не проверяется (legacy, в том числе «25 готовых решений…»). Если строки есть, те же коды, что и в TS: `missing_access_level_1`, `access_levels_not_contiguous`, `invalid_level_1_upgrade_price`, `invalid_paid_upgrade_price`, `lesson_level_not_in_catalog`, `paid_level_missing_lessons`. Миграция функции: `20260924120000_course_access_levels_moderation_readiness.sql` (v6; предыдущая v5: `20260913120000_minimal_product_moderation_readiness.sql`).

#### promo_* — универсальная внутренняя рекомендация (2026-08-05)

Миграция: `20260805120000_practice_product_kind_audio_post.sql`.

| Колонка | Тип | Правила |
|---------|-----|---------|
| `promo_enabled` | boolean NOT NULL DEFAULT false | показывать блок «следующий шаг» |
| `promo_title` | text NULL | заголовок |
| `promo_text` | text NULL | короткий текст |
| `promo_button_text` | text NULL | текст кнопки |
| `promo_url` | text NULL | internal `/...` или безопасный external URL |
| `promo_open_in_new_tab` | boolean NOT NULL DEFAULT false | только для external |

На MVP блок включается в UI только для `audio_post`. Поля универсальны для будущего использования на других типах.

### profiles

Используется в `/profile` и `/profile/edit`.

#### Колонки

| Колонка | Тип | Nullable | Default |
|---------|-----|----------|---------|
| `id` | `uuid` | NOT NULL | — |
| `email` | `text` | YES | — |
| `full_name` | `text` | YES | — |
| `role` | `text` | NOT NULL | `'listener'` |
| `created_at` | `timestamptz` | YES | `now()` |
| `author_project_limit_override` | `integer` | YES | — |
| `author_premium_enabled` | `boolean` | NOT NULL | `false` |

Primary key: `id`.

Foreign key: `profiles.id` → `auth.users(id)` ON DELETE CASCADE.

#### Лимит авторских проектов (2026-07-30)

Миграция: `20260730120000_author_multi_project_limits.sql`.

Эффективный лимит owned-проектов (`author_members.role = 'owner'`):

`admin_override ?? (premium → 3) ?? 1`

Создание проекта: RPC `create_author_project` (advisory lock + проверка лимита).  
JWT-сессии не могут сами менять `author_project_limit_override` / `author_premium_enabled` (триггер-защита).

Проект в продуктовой модели = строка `authors` + membership; отдельной таблицы projects нет.

#### author_contacts (2026-08-27)

Миграция: `20260829130000_author_contacts.sql`.

Внешние контакты/ссылки автора. Не колонки `telegram_url` / `max_url` на `authors`: у автора может быть несколько контактов, список платформ будет расти.

| Колонка | Тип | Правила |
|---------|-----|---------|
| `id` | uuid PK | `gen_random_uuid()` |
| `author_id` | uuid | FK → `authors.id` ON DELETE CASCADE |
| `platform` | text | `telegram` \| `max` \| `custom`; CHECK расширяется при новых платформах |
| `title` | text | авторский заголовок, 1–120 символов |
| `description` | text NULL | короткий текст, max 120; пустое значение = NULL |
| `url` | text | `https://…` или `mailto:email@domain` |
| `icon_url` / `icon_path` / `icon_image` | text / text / jsonb | загруженная иконка в `author-assets`; NULL = стандартная иконка платформы |
| `sort_order` | integer | 0–5, unique `(author_id, sort_order)` |
| `is_visible` | boolean | `false` скрывает контакт с публичной страницы |
| `created_at` / `updated_at` | timestamptz | |

Max 6 контактов на автора (`sort_order < 6`).

RLS: публичный SELECT только `is_visible = true`. Members (`owner`/`editor`) — полный CRUD своих контактов. `anon`/`authenticated` SELECT; `authenticated`/`service_role` ALL.

#### author_onboarding_ui_state (2026-09-05)

Миграция: `20260905120000_author_onboarding_ui_state.sql`.

Приватное UI-состояние чек-листов кабинета автора. Не колонки `authors` и не `author_settings` jsonb. Presentation (`expanded` / `compact`) не хранится: только epoch-метки.

| Колонка | Тип | Правила |
|---------|-----|---------|
| `author_id` | uuid PK | FK → `authors.id` ON DELETE CASCADE |
| `free_completed_at` | timestamptz NULL | первый `now()` эпохи, когда free = 100%. Не перезаписывается, пока complete |
| `free_hidden_at` | timestamptz NULL | `now()` по «Скрыть сейчас». Только если free complete |
| `commercial_completed_at` | timestamptz NULL | то же для commercial (3 required steps: заявка, условия, создать и опубликовать первый платный продукт). `paid_promotion` и `payout_details` не входят в 100% и не являются строками чек-листа) |
| `commercial_hidden_at` | timestamptz NULL | то же для commercial |

Миграция `20260907120000_commercial_onboarding_legacy_complete.sql`: одноразовый backfill того времени. Авторы, которые уже удовлетворяли тогдашнему 5/5 (те же источники, что evaluator) и ещё не имели `commercial_completed_at`, получили `commercial_completed_at` и `commercial_hidden_at` = `now()` — сразу compact, без нового 3-дневного grace. Авторы, уже проштампованные как 6/6, не трогались.

Живой чек-лист — 3 шага: заявка, условия, создать и опубликовать первый платный продукт. `complete` по-прежнему означает одобренную заявку, принятые текущие условия и опубликованный платный продукт. Отдельной миграции для слияния карточек нет. Новое завершение по-прежнему first-stamp `completed_at = now()` без `hidden_at`.
| `updated_at` | timestamptz | trigger `set_author_onboarding_ui_state_updated_at` |

Incomplete → `completed_at` и `hidden_at` этой стороны очищаются (новая эпоха). Следующий rising edge ставит новый `completed_at`.

RPC (service_role only, после `requireAuthorMembership` в Next.js):

- `sync_author_onboarding_ui_completion(author_id, free_complete, commercial_complete)` — GET stamp/clear
- `hide_author_onboarding_checklist(author_id, 'free' \| 'commercial')` — PATCH hide

RLS: ENABLE, нет anon SELECT. Members (`owner`/`editor`) SELECT/INSERT/UPDATE своей строки. `service_role` ALL. DELETE-политики нет.

#### RLS

RLS **включён**.

| Политика | Команда | Условие |
|----------|---------|---------|
| Users can view own profile | SELECT | `auth.uid() = id` |
| Users can insert own profile | INSERT | `WITH CHECK (auth.uid() = id)` |
| Users can update own profile | UPDATE | `USING (auth.uid() = id)` |

DELETE-политики **нет**.

#### Триггер создания профиля

На `auth.users` AFTER INSERT:

```
on_auth_user_created → handle_new_user()
```

Функция `public.handle_new_user()` (SECURITY DEFINER) вставляет:

```sql
insert into public.profiles (id, email, role)
values (new.id, new.email, 'listener');
```

Триггер **не заполняет** `full_name`. У существующих пользователей `full_name` может быть NULL; приложение использует fallback на `user_metadata` и при сохранении записывает `full_name` вручную.

#### Связь с auth

`profiles.id` совпадает с `auth.users.id`. При регистрации `first_name`, `last_name`, `full_name` попадают в `user_metadata` через `signUp()`, но не копируются в `profiles.full_name` автоматически.

## playlists / playlist_items (PR1, 2026-07-15)

Миграция: `supabase/migrations/20260715270000_create_playlists.sql`.  
**На production пока не применялась** — только файл миграции + проверка на изолированной тестовой БД.

### Модель

- Элемент плейлиста всегда имеет **`practice_id`** (аудиопродукт). С 2026-08-18 музыкальный трек дополнительно хранит **`audio_item_id`**.
- Программа из нескольких `audio_items` по-прежнему может быть одной строкой (`audio_item_id IS NULL`).
- Наличие строки в `playlist_items` **не является entitlement** и не открывает доступ к продукту.
- `visibility`: только `private` | `public` (CHECK). Режим `unlisted` (доступ по ссылке без каталога) **зарезервирован на будущее**, в SQL/MVP не реализован.
- Приватный плейлист видит только владелец.
- Публичный плейлист читают `anon` и `authenticated`; мутации — только владелец.
- Содержимое публичного плейлиста схемой **не** валидируется; publish gate — будущий API/RPC (бесплатные + published + catalog-listed).
- Публичность плейлиста ≠ доступ к платным/личным материалам.

### playlists

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid PK | `gen_random_uuid()` |
| `user_id` | uuid NOT NULL | → `auth.users(id)` ON DELETE CASCADE |
| `title` | text NOT NULL | trim length 1..80 (`char_length(title) <= 80`) |
| `visibility` | text NOT NULL DEFAULT `private` | только `private` \| `public` |
| `slug` | text NULL | `private` → всегда NULL; `public` → непустой; UNIQUE среди NOT NULL |
| `published_at` | timestamptz NULL | `private` → всегда NULL; `public` → NULL или timestamp до/после publish |
| `created_at` / `updated_at` | timestamptz NOT NULL | DEFAULT `now()` (общей trigger-функции в проекте нет) |
| `cover_path` | text NULL | PR3.3: storage path в private bucket `playlist-covers`; NULL = automatic mosaic |
| `cover_updated_at` | timestamptz NULL | PR3.3: время последней загрузки/замены custom cover |
| `is_editorial` | boolean NOT NULL DEFAULT false | PR editorial: `true` только для публичных плейлистов АудиоЛада; наполнение через RPC `add_editorial_playlist_practices` (platform admin) |

CHECK согласованности:

- `playlists_visibility_slug_consistency_check` — private↔slug NULL, public↔непустой slug;
- `playlists_visibility_published_at_consistency_check` — private → `published_at IS NULL` (у public `published_at` может быть NULL);
- `playlists_editorial_requires_public_check` — `is_editorial = true` → `visibility = public`.

**Редакционные плейлисты:** `profiles.role = platform_admin` (функция `is_platform_admin()`). Обычные личные плейлисты по-прежнему наполняются только из Аудиотеки / entitlement. Редакционный плейлист не выдаёт доступ к платным материалам.

Одинаковые `title` у одного пользователя разрешены.

### playlist_items

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid PK | |
| `playlist_id` | uuid NOT NULL | → `playlists(id)` ON DELETE CASCADE |
| `practice_id` | uuid NOT NULL | → `practices(id)` ON DELETE CASCADE |
| `audio_item_id` | uuid NULL | → `audio_items(id)` ON DELETE CASCADE; 2026-08-18 |
| `position` | integer NOT NULL | `>= 1`; UNIQUE `(playlist_id, position)` |
| `added_at` | timestamptz NOT NULL | DEFAULT `now()` |

UNIQUE `(playlist_id, practice_id)` originally meant one product once.  
Since `20260818180000_playlist_item_audio_track.sql`:

- `audio_item_id IS NULL` — legacy whole-product row; unique `(playlist_id, practice_id)` among those rows.
- `audio_item_id IS NOT NULL` — concrete published track; unique `(playlist_id, audio_item_id)`.
- Trigger `playlist_items_audio_matches_practice` requires the track to belong to `practice_id`.
- Music editorial adds store the track id. Old rows stay NULL and keep playing as the whole product.
- Practices / programs with several `audio_items` can still be stored as one product row.

### Лимиты MVP (API + RPC)

- максимум **50** плейлистов на пользователя (`POST /api/playlists`);
- максимум **100** продуктов в одном плейлисте (`set_practice_playlist_membership`);
- длина названия **1–80** (CHECK + API).

### Membership (PR3.1)

- Элемент плейлиста = `practice_id` (целый продукт).
- `playlist_items` **не** выдаёт entitlement / listen-доступ.
- Атомарная смена набора плейлистов: RPC `public.set_practice_playlist_membership(uuid, uuid[])`
  (`supabase/migrations/20260715280000_playlist_membership_rpc.sql`) — **применена к production**.
- Порядок: ownership → gates (только для add) → locks → **preflight** gates/limits → delete → insert → `updated_at` (`clock_timestamp()` только при реальном изменении).
- Private add: действующий доступ как у `resolveProductAccess`.
- Public add: условия `claim_free_practice` / `isPracticeEligibleForPublicPlaylist`.
- Remove из public/private разрешён даже если продукт больше не проходит gate.
- Position нового элемента: `MAX(position)+1` под `FOR UPDATE`.
- API: `GET/PUT /api/playlists/membership`.

### Будущие маршруты

- владелец: `/playlists`, `/playlists/[id]` (PR3.2+ на production: просмотр + delete item + covers + reorder);
- публичный просмотр: `/p/[slug]` (PR5 на production);
- демо `/playlist/morning-energy` не использовать для реальных данных.

### Covers (PR3.3) — на production

- Поля: `cover_path`, `cover_updated_at` (nullable).
- Private bucket `playlist-covers` (JPEG/PNG/WebP, max 5 MB); path `{user_id}/{playlist_id}/{uuid}.webp`.
- Нет browser Storage policies — upload/delete/signed URL только через server API после ownership.
- CAS RPC `replace_playlist_cover_path(uuid, text, text)` (SECURITY DEFINER, `FOR UPDATE`); EXECUTE: authenticated + service_role; anon denied.
- Mosaic RPC `get_owned_playlist_mosaic_covers()` (SECURITY DEFINER, owner-only); anon denied.
- Custom cover приоритетнее automatic mosaic (0/1/2/3/4+ на UI).
- Удаление плейлиста очищает storage object после успешного DELETE строки.
- Migrations: `20260716120000_playlist_covers.sql`, `20260716121000_playlist_cover_path_cas.sql`.

### Reorder (PR4) — на production

- RPC `public.move_playlist_item(p_playlist_id uuid, p_practice_id uuid, p_direction text)` → `(moved, from_position, to_position)`.
- Клиент шлёт только `direction: "up" | "down"`; не принимает массив positions / произвольную позицию / `user_id`.
- Ownership через `auth.uid()`; playlist row `FOR UPDATE`; swap двух соседей по `position ASC`.
- Temp = `max(position)+1` под lock; при `max >= 2147483647` → `reorder_conflict` без частичного изменения.
- `playlists.updated_at` только при фактическом move; no-op на границе → `moved=false`, `updated_at` не трогается.
- Не пишет в `user_practices`, не меняет entitlement / progress / `audio_items.position`.
- Недоступный материал можно перемещать.
- API: `POST /api/playlists/[id]/items/[practiceId]/move` (session client, без service role).
- Migration: `20260716140000_move_playlist_item.sql` (применена к production).
- Drag-and-drop — нет. Play All / queue corrective — только app-layer (без миграции / без изменений entitlement / `user_practices` / progress schema).

### Public page (PR5) — на production

- Маршрут `/p/[slug]`; migration не требуется.
- Gate: `visibility = 'public'` AND `published_at IS NOT NULL` AND valid slug; иначе `notFound()`.
- Загрузка: session/anon Supabase client + RLS (`loadPublicPlaylistBySlug`, React `cache()`); без новой RPC.
- Service role только для signed custom cover после public gate; path через `isValidPlaylistCoverPath(userId, playlistId)`.
- Bucket `playlist-covers` остаётся private.
- Drift/unavailable item остаётся в позиции («Материал сейчас недоступен»); без audio signed URL / entitlement / `user_practices` / progress / `updated_at` writes.
- Copy link в owner UI только при public + slug + `published_at`.

### Description length (2026-08-16)

`playlists.description` — optional text for the whole table (user and platform). New limit: `char_length(description) <= 300` (`playlists_description_length_check`). Migration `20260816120000_playlist_description_max_300.sql` is fail-closed: it errors if any existing row is longer than 300 and does not truncate text. **Not applied to production.**

### Playlist catalog foundation (Stage 1, 2026-08-25)

Миграция: `supabase/migrations/20260825163000_playlist_catalog_foundation.sql`.

Плейлист остаётся существующей сущностью `public.playlists`. Это **не** новый `kind` продукта. Витрина `/playlists/catalog` — отдельный listing-поток (`class: "playlist"`). Личные `/playlists` и `/playlists/[id]` не меняются.

Добавлены только поля витрины на `playlists`:

| Колонка | Тип | Правила |
|---------|-----|---------|
| `items_count` | integer NOT NULL DEFAULT 0 | денормализованный count `playlist_items` |
| `duration_seconds` | integer NOT NULL DEFAULT 0 | сумма длительностей: track → `audio_items.duration_seconds`; whole-product → сумма треков продукта |
| `saves_count` | integer NOT NULL DEFAULT 0 | денормализованный count `playlist_saves` |
| `listed_at` | timestamptz NULL | NULL = не в витрине. Editorial publish (`owner_type=platform`, `is_editorial`) ставит `listed_at = listed_at ?? published_at`. User-owned publish поле не трогает |

Индекс newest: `(listed_at DESC, id DESC) WHERE listed_at IS NOT NULL` (`playlists_listed_at_idx`).

Индекс popular (Stage 5A.2): `(saves_count DESC, listed_at DESC, id DESC) WHERE listed_at IS NOT NULL` (`playlists_saves_count_listed_at_idx`, миграция `20260825165000_playlist_catalog_popular_index.sql`). Trigger `touch_playlist_saves_count` не менялся.

Для platform editorial publish `listed_at` выставляется вместе с публикацией (`listed_at ?? published_at`, helper `resolveListedAtOnPublish`). User-owned publish по-прежнему не ставит `listed_at`. Trigger `playlists_clear_listed_at_when_unlisted` обнуляет `listed_at`, если плейлист перестаёт быть public + published + slug. One-shot backfill уже опубликованных editorial: `20260825166000_editorial_playlist_listed_at_backfill.sql`.

Агрегаты поддерживает `refresh_playlist_listing_aggregates(uuid)` + trigger на `playlist_items`. `saves_count` обновляет trigger на `playlist_saves`. `updated_at` и entitlement не трогаются.

#### public.playlist_saves

Отдельно от `library_saves` (сохранение продукта в Аудиотеку). Save плейлиста ≠ право слушать его элементы.

| Колонка | Тип | Правила |
|---------|-----|---------|
| `user_id` | uuid NOT NULL | FK `auth.users(id)` ON DELETE CASCADE |
| `playlist_id` | uuid NOT NULL | FK `playlists(id)` ON DELETE CASCADE |
| `created_at` | timestamptz NOT NULL | default `now()` |

UNIQUE `(user_id, playlist_id)`. Индексы: `(user_id, created_at DESC)`, `(playlist_id)`.

RLS: пользователь видит / создаёт / удаляет только свои строки.
`GRANT SELECT, INSERT, DELETE` → `authenticated`. Нет UPDATE. Нет claim RPC.

Stage 5B: `GET /api/playlists/saved` читает `playlist_saves` с inner join на listed public playlists. Новый индекс не добавлялся — используется `(user_id, created_at DESC)`.

### Playlist topics (Stage 4B.1, 2026-08-25)

Миграция: `supabase/migrations/20260825164000_playlist_topics.sql`.

Плейлисты используют существующий словарь `public.topics`. Новый словарь категорий, свободные tags и `direction_id` не используются.

#### public.playlist_topics

| Колонка | Тип | Правила |
|---------|-----|---------|
| `playlist_id` | uuid NOT NULL | FK `playlists(id)` ON DELETE CASCADE |
| `topic_id` | uuid NOT NULL | FK `topics(id)` ON DELETE CASCADE |
| `created_at` | timestamptz NOT NULL | default `now()` |

PK `(playlist_id, topic_id)`. Индекс: `(topic_id)`.

Темы необязательны: listed/public плейлист без строк в `playlist_topics` остаётся в общей выдаче.

RLS: SELECT для anon/authenticated только у public + published + listed + slug. Прямого INSERT/UPDATE/DELETE у клиентов нет.

Запись только через RPC `set_playlist_topics(playlist_id, topic_keys[])`: полная замена набора, только `is_active` keys, max 3, дубликаты и неизвестный key — ошибка, пустой набор допустим. Authenticated caller должен быть `is_platform_staff`; user-owned editor не реализован.

### Мутации

Чтение своих/публичных строк возможно через RLS. Безопасные мутации — через **API routes** (`/api/playlists`, `/api/playlists/[id]`, `/api/playlists/membership`, `DELETE /api/playlists/[id]/items/[practiceId]`, `POST .../items/[practiceId]/move`) и SECURITY DEFINER RPC (membership, covers CAS/mosaic, move).

Delete одного item: ownership через `getOwnedPlaylistById` + RLS; не требует entitlement; не пишет в `user_practices`; gaps в `position` допустимы; `updated_at` обновляется при реальном удалении.

Reorder (PR4): атомарный swap соседних `playlist_items.position` по `practice_id`; mosaic после refresh отражает новый top-4.

Public slug генерируется только сервером (транслит названия + короткий hex-suffix). При `private → public` сервер проверяет элементы по той же модели, что `claim_free_practice`: `status=published`, `is_catalog_listed IS TRUE`, `is_free IS TRUE`, `price` null или не `> 0`.

## practices / audio_items — обложки (per-track covers)

Миграция: `supabase/migrations/20260716181000_per_track_covers.sql`.  
**На production пока не применялась.**

### practices (дополнительно)

| Колонка | Тип | Default | Назначение |
|---------|-----|---------|------------|
| `use_shared_cover` | boolean NOT NULL | `true` | При `true` плеер использует `cover_url` продукта для всех треков. При `false` допускается override через `audio_items.cover_url`. |
| `cover_url` | text | — | Обязательная общая обложка продукта (public URL, bucket `practice-covers`). |

### audio_items (дополнительно)

| Колонка | Тип | Default | Назначение |
|---------|-----|---------|------------|
| `cover_url` | text NULL | — | Необязательная обложка трека. Используется только при `practices.use_shared_cover = false`. |

### Storage paths (`practice-covers`, public)

`practice-covers` — общий public bucket (`storage.buckets.public = true`). Поэтому
URL `/storage/v1/object/public/practice-covers/...` обходят RLS `storage.objects`.
После появления `selected_users` это известное ограничение: известный путь обложки
selected продукта пока можно запросить напрямую. Закрытие требует отдельного
перехода bucket в private и замены существующих public URL на server-signed delivery;
row-aware Storage policy в public bucket это не исправляет. Не считать обложку
секретной до отдельной миграции этой архитектуры.

- Общая обложка: `practices/{practiceId}/cover.{jpg|png|webp}`
- Обложка трека: `practices/{practiceId}/track-covers/{audioItemId}.{jpg|png|webp}`

RLS: существующие политики author members на `practices/{practiceId}/...` — без новой Storage-миграции.

### Fallback при воспроизведении

1. Если `use_shared_cover = false` и у трека есть `cover_url` → обложка трека (cache-bust: `audio_items.updated_at`).
2. Иначе → `practices.cover_url` (cache-bust: `practices.updated_at`).
3. Иначе → gradient + symbol в UI.

Каталог, карточки продукта и список содержания используют только `practices.cover_url`.

### API

- `POST/DELETE /api/author/products/[id]/audio/[audioId]/cover` — upload/delete обложки трека (только при `use_shared_cover = false`).
- `PATCH /api/author/products/[id]` — поле `use_shared_cover`.

## Platform RBAC (внутренняя команда)

Миграция: `supabase/migrations/20260725120000_platform_rbac_foundation.sql`.

Отдельная модель доступа для сотрудников платформы. **Не смешивать** с `author_members.role` (`owner` / `editor` авторского пространства).

### Таблицы

| Таблица | Назначение |
|--------|------------|
| `platform_permissions` | Коды разрешений (`admin_panel.access`, `dashboard.view`, …) |
| `platform_roles` | Роли команды: `owner`, `admin`, `editor`, `support`, `analyst`, `finance`, `classica_operator`, `classica_moderator` |
| `platform_role_permissions` | Наборы permissions для ролей |
| `platform_user_roles` | Many-to-many: пользователь → роли команды |

### Решение о доступе

- Приложение и SQL используют `has_platform_permission(user_id, permission_code)`.
- Роль `owner` даёт все текущие и будущие permissions (bypass в функции).
- Legacy `profiles.role` (`platform_owner` / `platform_admin`) временно учитывается внутри `has_platform_permission` и при миграции копируется в `platform_user_roles`.
- Колонка `profiles.role` **сохраняется**; отказ от legacy — отдельный этап.

### RLS

- Чтение справочников ролей/permissions — `authenticated`.
- Чтение `platform_user_roles` — свои строки или при наличии `team.view`.
- Мутации назначений — через `service_role` / SQL. Роли Classica (`classica_operator`, `classica_moderator`) можно выдать в `/classica/production/team`.

## Classica Production v0.1

Миграция `supabase/migrations/20261220123000_classica_production_v01.sql`.

Закрытый многопользовательский конвейер будущей Classica. Не создаёт практики и не наполняет каталог автоматически.

| Таблица | Назначение |
|--------|------------|
| `classica_production_jobs` | Карточка работы и статус |
| `classica_production_assets` | Исходник, рендер, итоговое аудио, обложка, слайдер |
| `classica_production_events` | История действий и смен статуса |
| `classica_production_reviews` | Принятие, возврат, комментарий |
| `classica_production_prompts` | Один мастер-промпт оформления |
| `classica_production_accruals` | Начисление исполнителю при принятии, включая 0 ₽ |
| `classica_public_works` | Опубликованная страница `/classica/{composer}/{work}` |

Статусы: `queued`, `in_progress`, `audio_ready`, `packaging_ready`, `in_review`, `needs_revision`, `accepted`, `published`.

«Взять в работу» блокирует строку `FOR UPDATE` и проходит только из `queued` без исполнителя. Запись — через `SECURITY DEFINER` RPC. Прямой INSERT/UPDATE клиенту не выдан.

Публикация создаёт `classical_composers` только если такого slug ещё нет. Существующего композитора она связывает по slug и не меняет его канонические поля и `editorial_status`. Новое произведение создаётся в `classical_works`. Аудио страницы лежит в публичном bucket `classica-public`, черновики — в приватном `classica-production`. Запись в `classica-production` проверяет `classica_production_storage_can_write`: администратор — любая редактируемая работа, оператор — только объекты своей работы в редактируемом статусе. Прямой SELECT мастер-промпта разрешён только `classica.production.admin` (включая owner). Начисления читает исполнитель только свои, администратор Classica — все.

Разрешения: `classica.production.access`, `.operate`, `.moderate`, `.admin`. Их получают `owner` и `admin`. `classica_operator` — access и operate. `classica_moderator` — access и moderate.

## practice_audio_progress (resume cursor)

Миграции:

- `supabase/migrations/20260715200000_practice_audio_progress.sql` — таблица;
- `supabase/migrations/20260919120000_harden_practice_audio_progress_rls.sql` — hardening RLS.

Пер-пользовательский курсор возобновления прослушивания трека внутри практики. `position_seconds` — **только resume cursor**, не рейтинг и не listen-stats. Колонок `real_listened_ms` / `rating_eligible` нет.

| Колонка | Тип | Назначение |
|---------|-----|------------|
| `user_id` | uuid | слушатель (`auth.users`), CASCADE |
| `practice_id` | uuid | практика, CASCADE |
| `audio_item_id` | uuid | трек, CASCADE |
| `position_seconds` | integer ≥ 0 | позиция resume |
| `completed` | boolean | трек отмечен прослушанным |
| `updated_at` | timestamptz | последнее обновление |

UNIQUE `(user_id, practice_id, audio_item_id)`.

### RLS

- RLS **включён**.
- `authenticated`: **SELECT только своих строк** (`user_id = auth.uid()`). Прямые INSERT / UPDATE / DELETE **запрещены** (нет политик, GRANT только SELECT).
- `anon` / `PUBLIC`: нет доступа.
- `service_role`: ALL. Мутации идут через server API после access check (`purpose=progress`, `canWritePracticeProgress`): free / entitled / author / зарегистрированный `guest_promo` — запись разрешена; preview-only — 403, REST write тоже DENY.

Чтение в приложении: SSR / API с user-JWT (`listPracticeProgress`, главная, история, профиль, resume-session). Браузер таблицу не читает и не пишет — player ходит в `/progress`. Гостевой прогресс без сессии остаётся в localStorage.

### Запись

`src/lib/listen/progress-write.ts` — service-role upsert/reset после серверной проверки доступа. Product и legacy `/progress` плюс `POST /api/promo/complete-signup` (перенос guest localStorage после claim). `user_id` берётся из сессии, не из тела запроса.

Admin test-user-reset считает и удаляет строки через service-role / CASCADE `auth.users`. Сброс прогресса слушателем (`DELETE /progress`) **не** трогает `practice_listen_stats`.

## practice_listen_stats (trusted MEDIA-TIME / eligibility)

Миграция: `supabase/migrations/20260920120000_practice_listen_stats.sql`.

Это **не** resume cursor. `practice_audio_progress` остаётся только позицией воспроизведения. Сюда пишется накопленное реальное прослушивание (продвижение `currentTime`, не wall-clock) и одноразовый порог рейтинга.

| Колонка | Тип | Назначение |
|---------|-----|------------|
| `user_id` | uuid | слушатель (`auth.users`), CASCADE |
| `practice_id` | uuid | продукт, CASCADE |
| `real_listened_ms` | bigint ≥ 0 | сумма принятого MEDIA-TIME по всем трекам практики |
| `rating_eligible_at` | timestamptz NULL | ставится один раз при ≥ 30000 ms; rewind/reset прогресса не сбрасывает |
| `last_audio_item_id` | uuid NULL | последний трек heartbeat, SET NULL при удалении трека |
| `last_position_ms` | bigint ≥ 0 | baseline для следующего тика |
| `last_reported_at` | timestamptz NULL | время последнего принятого тика |
| `created_at` / `updated_at` | timestamptz | создание / обновление строки |

PRIMARY KEY / UNIQUE `(user_id, practice_id)`.

Константа приложения: `RATING_ELIGIBILITY_LISTEN_MS = 30000` в `src/lib/listen/listen-stats-constants.ts`.

Анти-накрутка (серверная граница доверия):  
`real_listened_ms <= floor((now - created_at) * 1.5)`.  
`created_at` первой строки — trusted baseline (первый heartbeat = +0).  
`1.5` — максимум каталожного плеера (`PLAYBACK_RATES`). Client `playback_rate` — только телеметрия, бюджет не поднимает. Постоянного bootstrap (+8000) и повторяющегося per-tick slack нет.  
Если `now - last_reported_at > LISTEN_STATS_MAX_HEARTBEAT_GAP_MS` (20000): тик +0, новая позиция становится baseline, `last_reported_at` обновляется. Простой / фон без heartbeat не догоняется.

### Семантика

- Суммируется на уровне user+practice: паузы, визиты, дни, несколько треков одного `practice_id`.
- Seek / существенный jump относительно `last_position_ms` → +0, новая позиция становится baseline.
- Pause / замороженный `currentTime` → +0. Фон с двигающимся `currentTime` считается.
- Честный rewind и повтор того же сегмента в v1 может начислиться снова (уникальные сегменты не считаются).
- После порога `real_listened_ms` продолжает расти.
- Аноним без `user_id` — строки нет.
- `catalog_preview` **не** полный доступ: не `full_audio`, не signed full Storage URL, не `practice_audio_progress`.
- Авторизованный легальный paid `catalog_preview` (сервер уже разрешил storefront preview: published + catalog-listed, не client `preview=1` / playbackMode) **может** копить trusted MEDIA-TIME **только** для rating eligibility. После ≥ 30000 ms ставится `rating_eligible_at`.
- Если легальный preview короче 30 с — отдельной short-preview eligibility нет; действует только порог ≥ 30000 ms.
- Автор (`author_preview`) копит `real_listened_ms` и получает `rating_eligible_at` по тому же порогу 30000 ms, что и слушатель.
- Курсы (`publication_class=course`) в Stage 1 не начисляются (FOLLOW-UP); access/clip/progress курса не меняются.

### RLS / RPC

- RLS **включён**.
- `authenticated`: SELECT только своих строк. Прямые INSERT / UPDATE / DELETE запрещены.
- `anon` / `PUBLIC`: нет доступа.
- `service_role`: ALL.
- Мутация только через `apply_practice_listen_stats_heartbeat` (`SECURITY DEFINER`). `EXECUTE` отозван у `anon` / `authenticated` / `PUBLIC`. RPC **не** принимает произвольные секунды — считает accepted ms из хранимого `last_position_ms` и капает тик. Маршрут `PUT .../listen-stats` сначала проверяет rating-listen доступ (`entitled` / `author_preview` / легальный `catalog_preview`), не полный listen-доступ.

### API

- `GET /api/listen/product/{author}/{product}/listen-stats` — own-state (`realListenedMs`, `ratingEligible`, `ratingEligibleAt`). 401 без сессии. Чужие строки не отдаются.
- `PUT` того же пути — heartbeat. Legacy-маршрут зеркалит product.
- Session payload (`loadListenSessionPayload`) включает own `listenStats`.
- `DELETE /progress` и rewind **не** чистят эту таблицу.
- Admin test-user-reset считает `practice_listen_stats`; полное удаление тестового `auth.users` снимает строки через CASCADE.

## playback_usage_facts (period listening time)

Миграция: `supabase/migrations/20261127120000_playback_usage_facts.sql`.

Это **не** рейтинг и **не** замена `practice_listen_stats`.  
`practice_listen_stats.real_listened_ms` остаётся накопленным MEDIA-TIME для eligibility (user_id NOT NULL, без дневной истории, анонимы не покрыты). Его **нельзя** суммировать за период.  
Канон аналитики «Время прослушивания» — append-only `playback_usage_facts.listened_ms`: сервер принял продвижение `HTMLMediaElement.currentTime`. Это нейтральный факт использования, не royalty.

`listening_time_valid_from` в singleton `playback_usage_settings` ставится в `now()` в момент применения миграции. Исторического backfill нет. Окно целиком до этой даты — неизмеренное (`listened_ms` JSON null, в UI «—»), не ноль. Частичное окно показывает измеренную сумму и текст «Время прослушивания собирается с …».

| Колонка / объект | Назначение |
|---------|------------|
| `playback_usage_facts.id` | уникальный факт |
| `client_event_id` | idempotency key одного физического heartbeat; UNIQUE |
| `sample_seq` | монотонный номер сэмпла внутри `listening_key` |
| `listening_key` | контекст `practiceId:audioItemId:startedAt`, тот же формат, что у ListenAnalyticsTracker |
| `context_id` | строка `playback_usage_contexts`; `ON DELETE SET NULL`, не CASCADE |
| `session_id` | analytics session, если anonymous_id сессии совпал; иначе NULL |
| `user_id` | NULL для анонима; SET NULL при удалении пользователя |
| `anonymous_id` / `visitor_key` | существующая анонимная идентичность |
| `practice_id` / `audio_item_id` | снимки UUID без FK: удаление продукта или трека не удаляет факт |
| `listened_ms` | принятые миллисекунды этого тика; в таблицу попадают только значения > 0 |
| `occurred_at` | canonical playback event time (online path: sample processing time on server; see A3 time semantics) |
| `author_id_snapshot` | автор продукта на момент принятия; для будущего закрытого ledger |
| `business_account_id`, `venue_id`, `billing_period_start`, `royalty_eligible_ms` | NULL-задел. Биллинг и royalty в этой миграции не считаются |
| `playback_usage_contexts` | последняя позиция и сумма по контексту, чтобы следующий тик не доверял клиентской дельте |

Правила принятия (зеркало `evaluatePlaybackUsageTick` / `applyPlaybackUsageSample` / `apply_playback_usage_heartbeat`): клиент увеличивает `sample_seq` на каждый новый физический сэмпл, включая seek, pause, ended и смену трека. `sample_seq > last_sample_seq` обрабатывается. `sample_seq <= last_sample_seq` — устаревший порядок: accepted 0 и baseline (`last_position_ms`, `last_reported_at`, `audio_item_id`, сумма) не меняется. Первый сэмпл контекста +0; seek и смена трека +0 и новый baseline; отрицательная дельта +0; явный невозможный скачок (кандидат > wall×1.5+2000 и > wall×1.5×2) +0; иначе cap `min(дельта, wall×1.5, остаток lifetime×1.5)`. Нулевые сэмплы обновляют только строку контекста. Факт пишется только при `listened_ms > 0`. Client `playback_rate` только телеметрия и потолок 1.5 не поднимает. Повтор того же `client_event_id` возвращает уже принятые ms и не добавляет время. Пауза, ended и flush дописывают честный хвост по тем же правилам. Потеря последнего события может недосчитать до ~5 с и не может задвоить.

FK факта: `user_id` → `auth.users` ON DELETE SET NULL, `session_id` → `analytics_sessions` ON DELETE SET NULL, `context_id` → `playback_usage_contexts` ON DELETE SET NULL. `practice_id`, `audio_item_id` и `author_id_snapshot` — снимки без FK. Удаление пользователя, практики, трека или автора не удаляет исторический факт. Контекст практики может исчезнуть вместе с продуктом (`practice_id` контекста ON DELETE CASCADE); цепочка до фактов этим не продолжается.

Нагрузка v1 без нулевых строк фактов, один положительный факт примерно на 5 с реального воспроизведения: 20 одновременных слушателей ≈ 3,5×10⁵ строк/сутки; 100 ≈ 1,7×10⁶; 1 000 ≈ 1,7×10⁷; 100 площадок × 12 ч ≈ 8,6×10⁵; × 24 ч ≈ 1,7×10⁶. Rollup в v1 нет.

Защита журнала (t1578u M1–M4, миграция `20270330120000_playback_log_protection.sql`, подробно – `docs/business/evidence-matching.md`): таблица только дописывается (триггер `playback_usage_facts_guard` запрещает UPDATE/DELETE/TRUNCATE, кроме обнуления FK-колонок самой базой; `created_at` ставит сервер; у service_role UPDATE/DELETE/TRUNCATE отозваны); `client_offline` и `device_occurred_at` – отметка зала, отправленная позже из буфера (`apply_business_point_usage_sample_offline`); часовые печати с цепочкой хешей – `playback_usage_fact_seals` (`seal_playback_usage_facts`, `verify_playback_usage_fact_seal`); реестр версий индекса отпечатков – `evidence_index_versions`.

Админ читает только `listened_ms > 0` через `playback_usage_admin_facts` (LEFT JOIN практики, автор — `author_id_snapshot` на момент потребления, UTM/device через session-touch, те же исключения staff/test/bot). Удаление практики не вычитает факт из платформенного итога. Разбивка показывает такую строку как «Удалённая практика». Средние «на слушателя» и «на запуск» делят измеренные `listened_ms` на слушателей и `audio_play_started` окна `effective_from = greatest(selected_from, listening_time_valid_from)` … `selected_to` (для «Всё» `effective_from = listening_time_valid_from`). Обычные KPI слушателей и запусков выбранного периода не меняются. RPC: `admin_analytics_listening_time` (`measured_listeners`, `measured_play_starts`; точные интервалы 7 и 30 суток пропускают знаменатели, миграция `20261223120000_admin_listening_time_keep_sum.sql`; сумма считается через `playback_usage_admin_listened_ms`: сначала строки группируются по сессии, пользователю, анониму, практике и снимку автора в `MATERIALIZED` CTE, потом те же фильтры применяются к каждой группе один раз. Значение совпадает с `SUM` по `playback_usage_admin_facts`, миграция `20261224120000_admin_listening_sum_grouped.sql`), `admin_analytics_listening_time_timeseries` (ряд по дням/неделям считается через `playback_usage_admin_listened_ms_by_bucket`: тот же приём, группировка по бакету, сессии, пользователю, анониму, практике и снимку автора в `MATERIALIZED` CTE, фильтры один раз на группу; значение совпадает с `GROUP BY` бакета по `playback_usage_admin_facts`, миграция `20261226120000_admin_listening_timeseries_grouped.sql`; откат — вернуть тело функции из `20261127120000_playback_usage_facts.sql`), расширенный `admin_analytics_p2_practices` (сорт `listened_ms`). `admin_analytics_listening_time_windows` остаётся в базе и дашбордом не вызывается. Существующие summary/timeseries product-event RPC не переписаны.

Миграция `20261206120100_stats_table_column_sort.sql` не меняет формулы метрик. Она добавляет белый список сортировки практик (`title`, `author`, прежние числовые ключи и `listened_ms` как число, NULL если окно целиком до `listening_time_valid_from`), авторов (`name` и прежние числовые ключи) и UTM (`p_group` source/campaign/medium сворачивает полный набор кортежей до LIMIT). Поиск практик — литеральный `p_query` до ORDER BY. NULL в ключе сортировки остаются последними. «Все» режется предохранителем 5000 уже отсортированных строк. Кабинет автора сортирует полный список продуктов на сервере после склейки listening и благодарностей, без новой формулы.

Кабинет автора читает те же факты отдельными RPC `author_stats_listening_summary`, `author_stats_listening_timeseries`, `author_stats_listening_products` (миграция `20261130120000_author_stats_listening_time.sql`). `author_stats_summary` / `timeseries` / `products` не переписываются. Доступ только `service_role`; HTTP-маршрут передаёт `author_id` после `requireAuthorStatsAccess`. Атрибуция автора — строго `author_id_snapshot = p_author_id`, без подстановки текущего `practices.author_id`. Поэтому передача продукта другому автору и удаление продукта не переписывают прошлую сумму. В таблице продуктов строка есть только у практики, которая всё ещё принадлежит этому автору; время удалённой практики остаётся в итоге кабинета. Самотрафик и тест: как у `playback_usage_admin_facts` при `include_test = false` (staff, test, bot, не-human, тестовый anonymous id, тестовая кампания, platform staff, analytics test user) плюс исключение `author_members` этого снимка автора. Аноним и авторизованный не-участник считаются одинаково. Знаменатели средних — уникальные слушатели и `audio_play_started` из `analytics_product_event_facts(..., include_test false)` только в измеренном окне и только пока каждая практика этой суммы всё ещё принадлежит автору: тогда снимок автора и текущий `practices.author_id` совпадают. Если в сумме есть время удалённой или переданной практики, `averages_withheld = true`, знаменатели и средние — null. Историческую сумму на запуски текущих продуктов не делят. Обычные KPI запуска не меняются. Факты не содержат `audio_play_started`, отдельный счётчик запусков в v1 не добавляется. День, который заканчивается до `listening_time_valid_from`, в динамике JSON null, не ноль.

RLS включён, политик нет. `REVOKE` у `anon` / `authenticated` / `PUBLIC`, `GRANT` только `service_role`. Анонимный `PUT .../listen-stats` с usage-полями пишет факт и **не** создаёт `practice_listen_stats`. `GET` без сессии по-прежнему 401.

Протокол ручной проверки: `docs/playback-usage-listening-time.md`.

## practice_ratings (current active rating)

Миграция: `supabase/migrations/20260921120000_practice_ratings.sql`.

Это **не** resume cursor и **не** trusted listening.  
`practice_audio_progress` — только позиция воспроизведения.  
`practice_listen_stats` — накопленный MEDIA-TIME и одноразовый порог `rating_eligible_at`.  
`practice_ratings` — **текущая активная** оценка пользователя (одна строка на user×practice).  
`practice_rating_events` — неизменяемая история смен оценки.

| Колонка | Тип | Назначение |
|---------|-----|------------|
| `id` | uuid PK | суррогатный ключ |
| `user_id` | uuid | слушатель (`auth.users`), CASCADE |
| `practice_id` | uuid | продукт, CASCADE |
| `stars` | smallint 1..5 | текущие звёзды |
| `created_at` | timestamptz | **время первой оценки**; не меняется при редактировании |
| `updated_at` | timestamptz | меняется только когда `stars` реально изменились |
| `vote_ip_hmac` | text NULL | HMAC доверенного IP при первой оценке; сырой IP не хранится |
| `device_id_hmac` | text NULL | HMAC first-party `audiolad_anonymous_id`; не fingerprint |

HMAC считается только из `RATINGS_SIGNAL_HMAC_SECRET` (префикс `v1:`). Если секрета нет — колонки остаются NULL, оценка всё равно принимается. Не использовать `SUPABASE_SERVICE_ROLE_KEY` как запасной ключ: ротация service-role не должна менять смысл `v1:`. Для будущей ротации HMAC — поднять `RATING_SIGNAL_HMAC_VERSION`; старые строки сохраняют прежний префикс.
| `excluded_at` / `excluded_reason` / `excluded_by` | moderation | скрыть из публичного агрегата; Stage 3 админка показывает active vs excluded (read-only) |

UNIQUE `(user_id, practice_id)`.

### Семантика

- Первая оценка: INSERT + событие `NULL → N`. `created_at = updated_at = now()`.
- Смена (например 3→5): та же строка, `created_at` неизменен, `updated_at` обновляется, событие `3 → 5`.
- Повтор той же оценки: no-op — строка не обновляется (`updated_at` не трогаем), нового события нет.
- Удаление оценки пользователем в v1 нет.
- IP — только сигнал. Один IP ≠ один пользователь.

### Кто может оценить (только сервер)

- Зарегистрированный пользователь.
- `practice_listen_stats.rating_eligible_at IS NOT NULL` для этого продукта (Stage 1, ≥ 30000 ms MEDIA-TIME).
- Rating-listen доступ того же духа, что `PUT .../listen-stats`: `entitled`, `author_preview` или легальный серверный `catalog_preview`. Purchase/entitlement **не** обязателен. `catalog_preview` по-прежнему не даёт full audio / progress.
- Автор/владелец своего rateable продукта (`author_preview` на practice/music/audio_post) — те же правила, что у слушателя: rating-listen доступ и `rating_eligible_at` после 30000 ms. Отдельной author-оценки нет. Публикация не является gate: автор может оценить в author preview до публикации; после публикации строка входит в публичный агрегат как обычный голос.
- Аноним — никогда. Неопубликованный чужой продукт, продукт без разрешённого preview и курс — никогда через preview.
- Одна строка на user×practice: оценка после preview, затем покупка и повторная оценка — тот же ряд (edit), `created_at` сохраняется, count не растёт.

Публичный агрегат: **`totalStars` = SUM(stars)**, **`ratingCount` = COUNT(*)** по строкам с `excluded_at IS NULL`. Среднее — не публичная метрика.

Пример: оценки 5, 3, 4 → `12 / 3`. Если 5→2 → `9 / 3`.

### Временная семантика (admin Stage 3 и будущее «Популярное сейчас»)

Членство в окне 7/30 дней — по `practice_ratings.created_at` (**время первой оценки**), не по `practice_rating_events.occurred_at`.

- Example A: создана вчера, сейчас `stars=5` → входит в 7d и 30d со вкладом 5.
- Example B: создана год назад, сегодня правка на 5 → all-time 5; **не** в когорте 7d/30d.
- All-time: сумма и счётчик **текущих** активных строк (`excluded_at IS NULL`).
- Дельты `practice_rating_events` не являются первичным источником рейтинга по времени. Журнал админки — только audit.

### RLS / RPC

- RLS **включён**.
- `practice_ratings`: `authenticated` SELECT только своих строк. Прямые INSERT / UPDATE / DELETE запрещены.
- `practice_rating_events`: клиентского доступа нет (anon / authenticated / PUBLIC отозваны).
- Мутация только через `set_practice_rating` (`SECURITY DEFINER`). `EXECUTE` только у `service_role`.
- Маршрут `PUT .../rating` сначала проверяет сессию, доступ и eligibility, затем считает HMAC на сервере и вызывает RPC.

### API

- `GET /api/listen/product/{author}/{product}/rating` — own-state (`stars`, `createdAt`, `updatedAt`, `ratingEligible`) + `aggregate.totalStars` / `aggregate.ratingCount`. 401 без сессии. Анонимный GET не открывается ради публичного агрегата.
- Публичный агрегат на PDP — server-rendered `totalStars` / `ratingCount` через `getPracticeRatingAggregate` (active `practice_ratings`, `excluded_at IS NULL`). После PUT клиент берёт канонический агрегат из ответа.
- `PUT` того же пути — тело `{ stars: 1..5 }`. Legacy-маршрут зеркалит product, как listen-stats.
- Ошибки: `unauthorized` (401), `rating_not_eligible` (403), `invalid_stars` (400), `not_found` (404).
- UI на PDP за флагом `RATINGS_UI_ENABLED` (явное включение, как `PAYOUT_PROFILES_ENABLED`). Схема и API от флага не зависят.
- Клиентский GET `ratingEligible` только для начального UI. Клик авторизованного пользователя всегда шлёт PUT; сервер заново проверяет eligibility. После 30 с прослушивания на уже открытой PDP оценка ставится без перезагрузки.
- До 30 с легального paid preview PUT отвечает 403 `rating_not_eligible`; после `rating_eligible_at` — 200. Preview-derived оценка — обычная `practice_ratings`. UI оценки не меняем: до порога PDP может показать общее «Не удалось сохранить оценку…».

Admin test-user-reset считает `practice_ratings` и `practice_rating_events`; удаление тестового `auth.users` снимает строки через CASCADE.

## practice_rating_events (immutable audit / change history)

Та же миграция `20260921120000_practice_ratings.sql`.

| Колонка | Тип | Назначение |
|---------|-----|------------|
| `id` | uuid PK | суррогатный ключ |
| `user_id` / `practice_id` | uuid | CASCADE с пользователем / продуктом |
| `old_stars` | smallint NULL | `NULL` на первой оценке |
| `new_stars` | smallint 1..5 | новое значение |
| `occurred_at` | timestamptz | момент записи |

Append-only. Клиент не читает и не пишет. Идентичный повтор оценки события не создаёт.

## Admin Ratings analytics (Stage 3)

Миграция: `supabase/migrations/20260922120000_admin_ratings_analytics.sql`.

Вкладка **Оценки** внутри существующего `AdminAnalyticsWorkbench` (`view=ratings`). Отдельного admin-приложения нет.

RPC (все `SECURITY DEFINER`, `EXECUTE` только `service_role`; HTTP-слой требует `admin_panel.access` + `analytics.view`):

- `admin_ratings_summary(p_from, p_to)`
- `admin_ratings_products(...)` / `admin_ratings_authors(...)`
- `admin_ratings_events(...)` — журнал, newest first, `occurred_at DESC, id DESC`, страница 50
- `admin_ratings_diagnostics(p_now)` — observe-only
- `admin_ratings_excluded(...)` — список исключённых, без мутаций

Обычный authenticated listener **не** может вызвать admin RPC, читать чужие `practice_ratings`, события или HMAC. Агрегация тысяч строк на клиенте запрещена.

Eligible listeners — пары user×practice с `rating_eligible_at`, **включая авторизованных слушателей легального paid preview**. Preview-derived оценка входит в публичный и admin-агрегат как обычная active `practice_ratings` (отдельной preview-модели нет).

Индексы только под admin-запросы: `practice_ratings(created_at) WHERE excluded_at IS NULL` и `practice_rating_events(occurred_at DESC, id DESC)`.

Диагностика использует `vote_ip_hmac` / `device_id_hmac` только для группировки. В ответ не попадают сырой IP и значения HMAC. Формулировки нейтральные («совпадающий IP-сигнал», «совпадающий device-сигнал», «повышенная активность»). Автоисключения нет.

Exclude/Restore в этом этапе нет: `analytics.view` — право чтения; колонки `excluded_*` хранят только актуальное состояние, истории циклов exclude/restore в схеме нет. Follow-up — отдельное право записи + аудит, не фейковая таблица истории.

## private_audio_items (MVP, 2026-07-29)

Миграция: `supabase/migrations/20260729190000_private_audio_items.sql`.

Listener-owned private audio (ручная загрузка MP3). Не связано с `practices`, `audio_items`, `user_practices`, `personal_materials`.

### private_audio_items

| Колонка | Тип | Назначение |
|---------|-----|------------|
| `owner_user_id` | uuid | владелец (`auth.users`), CASCADE |
| `source_type` | text | MVP: только `manual_upload` |
| `title` / `author_text` | text | метаданные слушателя |
| `audio_path` / `cover_path` | text | пути в private bucket `private-audio-items` |
| `rights_accepted_at` | timestamptz | подтверждение права на личное использование |

RLS: authenticated SELECT только своих строк. INSERT/UPDATE/DELETE — через server API + service role.

Прогресс: `private_audio_item_progress` + RPC `get/upsert_private_audio_item_progress` (no-regress).

Storage: bucket `private-audio-items` (private, без browser policies).

## remove_library_practice (Аудиотека, 2026-08-04)

Миграция: `supabase/migrations/20260804130000_remove_library_practice.sql` — **применена к production**.

RPC `public.remove_library_practice(p_practice_id uuid)`:

- `SECURITY DEFINER`, `search_path = public, pg_temp`;
- `user_id` только из `auth.uid()` (параметра `user_id` нет);
- удаляет **только** строку `user_practices` с `access_source = 'free_claim'`;
- `starter` / `purchase` / `gift` / `subscription` / `program` / `admin` → `not_removable`;
- не трогает плейлисты, прогресс, историю;
- `EXECUTE` только у `authenticated` (не у `anon`).

API: `POST /api/library/remove` `{ practice_id }` → success / `not_in_library` / `not_removable` / `unauthorized` / `internal_error`.

## library_saves + preview window (каталог, фундамент Phase 1)

Миграция: `supabase/migrations/20260823200000_library_saves_and_preview_window.sql`.

Save ≠ право слушать. Сердце / bookmark только сохраняет продукт в Аудиотеку.
Покупка по-прежнему выдаёт доступ через `user_practices` / `orders`.
Не добавляет `favorites`, не использует `access_source=saved`, не меняет entitlement.

### public.library_saves

| Колонка | Тип | Правила |
|---------|-----|---------|
| `user_id` | uuid NOT NULL | FK `auth.users(id)` ON DELETE CASCADE |
| `practice_id` | uuid NOT NULL | FK `practices(id)` ON DELETE CASCADE |
| `created_at` | timestamptz NOT NULL | default `now()` |

UNIQUE `(user_id, practice_id)`. Индексы: `(user_id, created_at DESC)`, `(practice_id)`.

RLS: пользователь видит / создаёт / удаляет только свои строки.
`GRANT SELECT, INSERT, DELETE` → `authenticated`. Нет UPDATE. Нет claim RPC.

### audio_items preview window

На существующей таблице `audio_items` (поле `is_preview` уже было):

| Колонка | Тип | Правила |
|---------|-----|---------|
| `preview_start_ms` | integer NULL | миллисекунды; вместе с `preview_end_ms` или оба NULL |
| `preview_end_ms` | integer NULL | длительность окна 30 000–90 000 мс включительно |

Существующие строки не ломаются: оба поля NULL. Для обычных платных практик окно читает catalog preview. Для `publication_class='course'` витринный фрагмент выбирается только из **опубликованного** аудио уроков Level 1 (`audio_items.status='published'` после `publish_audio_product`) с явно заданным окном 30–90 с; L2 / `required_access_level > 1` и draft-ассеты в preview не входят. Автор задаёт одно L1-аудио и границы в кабинете курса (`/api/author/products/[id]/course/storefront-preview`), в том числе у уже опубликованного курса — это витринная метаданных, не замена файлов урока. Авторский список кандидатов совпадает с runtime-гейтом, чтобы нельзя было сохранить фрагмент, который витрина затем отклонит. Публичная PDP показывает «Прослушать фрагмент» у платного курса только если тот же гейт истинен (опубликованный/в каталоге курс + опубликованное L1-аудио + окно 30–90 с); без настройки и после «Убрать фрагмент» кнопки нет. Обычные платные практики не зависят от этого флага.

## external_identities (MAX Mini App, этап 2)

Миграция: `supabase/migrations/20260822200000_external_identities.sql`.

Таблица внешних идентификаторов мессенджера. На этапе 2 пишется только
после серверной HMAC-проверки `initData`. Строка **не** создаёт
`auth.users` и **не** связывает MAX id с аккаунтом АудиоЛада.

### public.external_identities

| Колонка | Тип | Назначение |
|---------|-----|------------|
| `id` | uuid PK | `gen_random_uuid()` |
| `provider` | text NOT NULL | этап 2: `'max'`; non-empty trimmed |
| `provider_user_id` | text NOT NULL | десятичная целочисленная строка MAX `user.id`, не UUID |
| `user_id` | uuid NULL | FK `auth.users(id)` ON DELETE CASCADE; этап 2 всегда NULL |
| `created_at` / `updated_at` | timestamptz | defaults `now()` |
| `last_verified_at` | timestamptz | обновляется при каждом успешном touch |
| `linked_at` | timestamptz NULL | этап 3; touch не выставляет и не затирает |

UNIQUE `(provider, provider_user_id)`. Частичный UNIQUE
`(provider, user_id) WHERE user_id IS NOT NULL`.

RLS включён, политик нет. `REVOKE ALL` у `PUBLIC` / `anon` / `authenticated`.
Запись только через RPC.

### RPC `public.touch_external_identity(p_provider, p_provider_user_id)`

- `SECURITY DEFINER`, `search_path = public, pg_temp`.
- `REVOKE ALL FROM PUBLIC/anon/authenticated`; `GRANT EXECUTE` только `service_role`.
- Атомарно: `INSERT ... ON CONFLICT (provider, provider_user_id) DO UPDATE SET last_verified_at = now(), updated_at = now()`.
- UPDATE **не** трогает `user_id` и `linked_at`.
- Возвращает `{ linked boolean }` (`user_id IS NOT NULL`).
- Пустые provider / provider_user_id — ошибка.

Приложение: `src/lib/max/touch-external-identity.ts` через
`createServiceRoleClient()`. Маршрут `POST /api/max/session/verify` после
успешного HMAC вызывает RPC и отвечает `{ ok: true, linked }`.

Откат до появления связей этапа 3: `DROP FUNCTION public.touch_external_identity(text, text); DROP TABLE public.external_identities;`. Прикладного destructive rollback нет.

### RPC `public.link_external_identity` (этап 3A)

Миграция: `supabase/migrations/20260823120000_link_external_identity.sql`.
Этап 3B **не** добавляет миграцию и не меняет схему: клиент вызывает уже
существующий `POST /api/max/session/link`.

## Прайс и акции (base price + promotions, 2026-08-23)

Миграции: `20260823180000_practice_price_promotions.sql`, `20260823181000_create_practice_order_price_promotions.sql`, `20260823183000_price_promotion_oneshot_bind.sql`, `20260823190000_start_practice_price_promotion_qualify_identifiers.sql`, `20260830120000_personal_timer_promotion_copy.sql`, `20260831120000_personal_start_sale_price_snapshot.sql`.

Деньги:

- Базовая цена продукта — `practices.price`, целое число рублей (не float).
- Платежи и снимки заказа — целое число копеек: `amount_minor = price * 100`.
- Диапазон платной цены: 49–100 000 ₽. Рекомендованные чипы (199/299/888/…) только подставляют значение.

`practices.price` остаётся базовой/листовой ценой. Вторая цена на продукте не заводится. Акции — отдельная сущность `practice_price_promotions`. Не путать с `promotion_campaigns` (маркетинговые UTM-кампании).

### practice_price_promotions

| Колонка | Тип | Правила |
|---------|-----|---------|
| `id` | uuid PK | `gen_random_uuid()` |
| `practice_id` | uuid NOT NULL | → `practices(id)` ON DELETE CASCADE |
| `name` | text | 1–80 символов |
| `promotion_type` | text | `calendar` \| `personal_countdown` |
| `sale_price` | integer | 49–100000, должна быть строго ниже `practices.price` на resolve |
| `starts_at` / `ends_at` | timestamptz | обязательны для `calendar`, `ends_at > starts_at` |
| `duration_seconds` | integer | обязателен для `personal_countdown`, 60–2 592 000 |
| `above_timer_text` | text NULL | опциональный текст над таймером; 1–280 после trim; `NULL` → дефолт с `{time_left}` |
| `below_button_text` | text NULL | опциональный текст под CTA; 1–280 после trim; `NULL` → дефолт с `{full_price}` |
| `is_active` | boolean | default true |
| `start_token` | text UNIQUE | универсальный триггер персонального таймера |
| `created_at` / `updated_at` | timestamptz | |

RLS: публичный SELECT активных акций опубликованных практик; авторы CRUD своих. Купоны / проценты / сегменты / стекинг не реализованы и схемой не блокируются.

### practice_price_promotion_starts

Персональное окно посетителя после триггера. Каталог эти строки не использует.

| Колонка | Тип | Правила |
|---------|-----|---------|
| `id` | uuid PK | |
| `promotion_id` | uuid | → promotions ON DELETE CASCADE |
| `visitor_id` | text | cookie `audiolad_price_visitor` (httpOnly UUID) |
| `user_id` | uuid NULL | → `auth.users`, ON DELETE SET NULL |
| `started_at` / `expires_at` | timestamptz | `expires_at > started_at` |
| `sale_price_snapshot` | integer NOT NULL | Целые рубли, замораживаются на первом INSERT. Reuse/bind не переписывают. Resolve применяет снимок только если `sale_price_snapshot > 0` и `sale_price_snapshot <` текущей `practices.price`; иначе текущая база. |

Уникальность: `(promotion_id, visitor_id)` и частичный unique `(promotion_id, user_id) WHERE user_id IS NOT NULL`. Персональный таймер одноразовый для пары (акция, посетитель/пользователь): повторный `?promo=` / start после expiry не создаёт новое окно и не продлевает `started_at` / `expires_at`. Тот же токен может стартовать другого посетителя. Таблица недоступна anon/authenticated; чтение/запись только через SECURITY DEFINER RPC.

Гость → логин: cookie `audiolad_price_visitor` биндится на `user_id` (`bind_practice_price_promotion_starts`) без нового окна. Resolve/checkout смотрят visitor_id OR user_id, но только исходное окно (самое раннее `started_at`). Истёкшее окно не оживает.

### Снимки заказа

На `orders` при создании:

- `price_minor_snapshot` / `amount_minor` — итоговая сумма к оплате (копейки)
- `base_price_minor_snapshot` — базовая цена на момент создания (NOT NULL, backfill из старого snapshot)
- `promotion_price_minor_snapshot` — цена акции или NULL
- `promotion_id` / `promotion_type` — или оба NULL. FK `promotion_id` ON DELETE SET NULL.

История не переписывается при поздней смене цены/акции.

### RPC

- `resolve_practice_effective_price(practice_id, surface, visitor_id, user_id, now)` — `catalog` игнорирует personal countdown; иначе lowest effective sale wins, без стекинга. При наличии visitor+user сначала bind. Personal: исходное окно и `start.sale_price_snapshot` (не live `promotion.sale_price`), только пока снимок строго ниже текущей базы. GRANT anon+authenticated.
- `start_practice_price_promotion(start_token, visitor_id, user_id)` — одноразовый старт; первый INSERT пишет `sale_price_snapshot = promotion.sale_price`. Если строка уже есть, возвращает исходные `started_at` / `expires_at` / `sale_price_snapshot` (в том числе после expiry). `INSERT … ON CONFLICT DO NOTHING`. GRANT anon+authenticated.
- `bind_practice_price_promotion_starts(visitor_id, user_id)` — вешает `user_id` на самое раннее guest-окно cookie. Не создаёт и не продлевает окно. GRANT authenticated. Вызывается из start/resolve/auth callback.
- `create_practice_order(..., p_expected_amount_minor, p_price_visitor_id)` — резолвит цену на сервере; при расхождении с `expected` → `price_changed` (не создаёт заказ). Pending reuse фиксирует сумму уже созданного заказа.

### quick_offers / quick_offer_materials (2026-08-23)

Миграция: `20260823191000_quick_offers.sql` (restamp of unapplied `20260823140000_quick_offers.sql`; never present in production history).

Переиспользуемый шаблон продающей страницы «Быстрый оффер» (`template_key = catalog/quick-offer`).

Отдельной таблицы скидок в проекте нет. Обычная цена оплаты живёт в `practices.price`. `quick_offers.promo_price` — цена витрины/оффера в рублях, применяется только на этой странице, пока активно окно таймера посетителя. Checkout не принимает сумму от клиента: `create_practice_order` создаёт pending-заказ, затем `apply_quick_offer_amount` переписывает `amount_minor` / `price_minor_snapshot` на сервере.

| Таблица | Назначение |
|---------|------------|
| `quick_offers` | Оффер автора: продукт, slug, обложка, описание, promo_price, CTA, timer, status |
| `quick_offer_materials` | Упорядоченные карточки 3:4. Подпись = автономер + `format_label` (≤ 6 символов, без переносов) |

RLS: `user_can_read_author_promotion(author_id)` (owner/editor или platform admin). Публичное чтение только через `get_public_quick_offer(slug)` — `status = published` и продукт с `catalog_visibility = listed`. `selected_users` и `unlisted` не раскрываются через public quick offer. Direct-link acquisition unlisted не меняется.

Ownership: триггер `enforce_quick_offer_product_owner` запрещает привязать чужой `practices.author_id`.

Публичный маршрут: `/offers/[slug]`.

### operational_email_deliveries — listener welcome

Таблица `public.operational_email_deliveries` (миграция `20260722103000_operational_email_deliveries.sql`) хранит прямые SMTP-попытки с уникальным `dedup_key`. `message_type` — свободный text, без CHECK на набор типов.

Одноразовое welcome-письмо слушателя переиспользует эту таблицу:

| Поле | Значение |
|------|----------|
| `message_type` | `listener_welcome` |
| `dedup_key` | `listener_welcome:{user_id}` |
| `application_id` | NULL (не заявка автора) |

Claim (INSERT) выполняется до SMTP. Повторный вызов с тем же `user_id` не отправляет письмо. Не использовать author sale / moderation outbox workers для welcome.

### Приглашённые авторы и письмо о первой активации (2026-10-31)

Миграции: `supabase/migrations/20261031120000_author_partner_invitees_and_activation_email.sql`,
`20261103120000_author_partner_reward_ledger_pr4a.sql`.

PR4A добавляет отдельный append-only `author_partner_reward_ledger_entries` и
устойчивую очередь `author_partner_reward_obligations`. Это не payout и не UI:
partner reward считается только от фактически записанного
`author_ledger_entries.sale_accrual`, с отдельным floor policy
`partner_reward_floor_v1`. Первый accrual eligibility использует
`source.effective_at ∈ [referral.activated_at, referral.expires_at)`;
последующие refund reversals корректируют уже созданное начисление независимо
от текущего expiry. Migration не делает historical backfill.

| Сущность | Роль |
|----------|------|
| `author_referrals` | Канонический ряд. Ожидающий: `status = attributed`, `activated_at IS NULL`. Момент фиксации приглашения — `attributed_at` (новый или уже существующий слушатель, не «дата регистрации»). Активированный: канонические `activated_at`, `expires_at`, `invitee_author_id`. |
| `list_author_partner_invitees(author_id)` | Читает только владелец (`author_partner_is_owner`) и только `referrer_author_id = author_id`. В ответе нет email и auth id. Имя активированного — `authors.name`. |
| `author_partner_activation_email_outbox` | Одна устойчивая строка на `referral_id` (`UNIQUE` + `ON CONFLICT DO NOTHING`). Постановка в очередь в той же транзакции, что и первая активация: ошибки INSERT не глотаются. Доставка воркером — at-least-once, не строгий SMTP exactly-once. Lease как у `author_sale_email_outbox`. Стабильный Message-ID и best-effort защита от дублей. |
| Триггер `author_referrals_enqueue_activation_email_trg` | `AFTER UPDATE`, только переход `activated_at` NULL → значение и `status = activated`. Запись слушателя (INSERT `attributed`) письмо не ставит. Если email владельца-партнёра нет, активация откатывается (`partner_activation_email_recipient_missing`). SMTP в этой транзакции нет. |

Получатель письма — email владельца-партнёра. Отправитель — каноническая личность `authors` (`authors@audiolad.ru`). Отдельного ящика `author@audiolad.ru` в конфиге нет.

Повторные попытки не ждут следующего запроса активации и не требуют нового systemd unit. Уже установленный `audiolad-author-sale-email-outbox.timer` каждые 2 минуты запускает код текущего релиза: `run-author-sale-email-outbox.sh` → `npm run run:author-sale-email-outbox`. Этот скрипт дренирует и sale outbox, и `author_partner_activation_email_outbox`. Очереди изолированы: свой lease, свой Message-ID, сбой одной не пропускает другую. Обычный Production Deploy обновляет release, следующий тик таймера подхватывает новую очередь без `systemctl enable`. Сразу после активации приложение может сделать best-effort drain; он не заменяет таймер. Подробности: `deploy/docs/AUTHOR_PARTNER_ACTIVATION_EMAIL_OUTBOX.md`.

## Analytics heavy RPC (2026-08-28)

Миграция: `supabase/migrations/20260902120100_analytics_heavy_rpc_idempotent.sql`.

`link_analytics_session_user`: если `analytics_sessions.user_id` уже равен `auth.uid()`, функция сразу возвращает `true` — без `pg_advisory_xact_lock`, без массового `UPDATE analytics_events`, без повторного `link_analytics_identity`. Первый link по-прежнему пишет session/events (`user_id IS NULL`) и identity/first-touch.

`record_platform_signup_completed`: семантика `signup_completed` / first-touch сохранена. Повторный вызов для уже записанной регистрации и уже принадлежащей сессии не вызывает link. Новый session после регистрации по-прежнему линкуется.

`ensure_anonymous_first_touch` / `ensure_user_first_touch`: существование first-touch проверяется до advisory lock; lock берётся только на мутацию.

Приложение защищает `POST /api/analytics/session/link` и `POST /api/analytics/signup/complete` process-local rate limit + circuit breaker до RPC. Состояние breaker в Postgres не хранится.

## Схема, триггеры, RLS

Таблица `profiles` задокументирована выше. Таблица `practices` — частично. `playlists` / `playlist_items` — в этом разделе. Остальные таблицы требуют изучения через Supabase Studio.

## Миграции

Инкрементальные файлы: `supabase/migrations/`. Baseline для пустых БД: `supabase/baseline/` (не применять к production).

## Allowlisted test-user reset после activated referral

Миграция `supabase/migrations/20261030120000_allowlisted_test_user_reset_db_cleanup.sql`.

Сброс тестового адреса `audiolad@mail.ru` — две фазы, не одна транзакция Postgres:

1. Владелец платформы и фраза подтверждения.
2. `public.reset_allowlisted_test_user_db(uuid)` — одна транзакция, `SECURITY DEFINER`, `search_path = ''`, `EXECUTE` только у `service_role`. Не удаляет `auth.users`. Если RPC блокируется, транзакция откатывается, и приложение не вызывает очистку почты, аналитики, аватара и приватного аудио.
3. Только после успеха фазы 1 приложение чистит почту, scoped-аналитику, аватар и приватное аудио.
4. Затем существующий `auth.admin.deleteUser`. Если фаза 2 не удалась, повторный вызов снова проходит фазу 1 (уже пустую), повторяет не-FK очистку и доудаляет auth-пользователя.

`author_referrals.invitee_user_id` остаётся `ON DELETE RESTRICT`. Триггер `author_referrals_protect_activated` по-прежнему запрещает менять и удалять обычный activated referral. Исключение на `DELETE` срабатывает только вместе: transaction-local GUC `audiolad.allowlisted_test_user_reset` равен `invitee_user_id`, и email этого пользователя в `auth.users` точно `audiolad@mail.ru`.

RPC перед удалением авторов и перед завершением транзакции сканирует `pg_catalog` на `RESTRICT` / `NO ACTION` к `public.authors` и `auth.users`, включая составные ключи. Одиночная колонка даёт `author_fk:` / `auth_fk:`. Составной ключ даёт `composite_fk:`. Такие строки не чистятся, сброс блокируется.

Жёсткие блокеры: заказы, платежи, возвраты, роялти, выплаты, оплаченные capacity grants, чужие membership, другие участники своих авторов, referral где тестовый аккаунт — referrer другого invitee, незавершённая атрибуция без invitee (`pending_referrer_attribution`, `invitee_user_id IS NULL` на своём авторе), автор Sergey (`7f3a9c12-4b8e-4d21-9c6a-1e2f4d6b8a0c`) и код `sergey`. Удаляются только атрибуции с `invitee_user_id` тестового аккаунта. Свои membership, заявки, invitee referral, свои пустые авторские проекты и partner bonus — цели очистки. Журнал `admin_operation_log` не удаляется.

## Связывание SEO-брони с продуктом — music gate

Миграция `supabase/migrations/20261031120200_seo_reservation_link_music_gate.sql`.

`link_seo_reservation_to_product(uuid, uuid)` по-прежнему выполняется ролью `authenticated`: прямого вызова RPC недостаточно, чтобы обойти проверку. Функция загружает фактическую строку `practices` и не принимает `publication_class` от клиента. Для автора «Аурафон» (`59c7e5b8-eae4-4394-82fb-b815a10be6c2`) сохраняется прежний beta-flow, включая продукты не-music. Для остальных linking разрешён только если `product_kind = music` или `publication_class = release`. Идемпотентность, блокировки и прежние отказы RPC не меняются. Seed `seo_queries` миграция не добавляет.

## Снятие SEO-брони администратором

`public.admin_release_seo_query_reservation(uuid)` — `SECURITY DEFINER`, вызов только у `authenticated`, внутри проверяется `has_platform_permission(auth.uid(), 'seo.manage')`. Миграция `supabase/migrations/20261217120100_admin_release_seo_reservation_clear_product.sql` заменяет функцию версии v2.

Ограничение `seo_query_reservations_product_active_check` разрешает `product_id` только при статусе `active` или `used`. Версия v2 ставила `status = 'released'`, не обнуляя `product_id`. Для брони, уже связанной с продуктом, Postgres возвращает `23514` / `seo_query_reservations_product_active_check`, и транзакция откатывает очистку `practices.primary_seo_query_id` и `practices.seo_primary_query`.

v3 в том же обновлении строки брони ставит `product_id = NULL`. Очистка SEO-полей практики остаётся прежней: только если `primary_seo_query_id` совпадает с `query_id` брони, под флагом `audiolad.allow_primary_seo_query_link`.

## Занятость SEO-запроса опубликованным продуктом

Миграция `supabase/migrations/20261125120000_seo_reservation_published_occupancy.sql` заменяет `reserve_seo_query`. Повторный вызов с уже активным бронированием того же автора возвращает существующую строку и не создаёт вторую. Опубликованная практика с `primary_seo_query_id` блокирует новое бронирование даже без строки в `seo_query_reservations`. Пока отдельный backfill не заполнен, то же делает точное нормализованное равенство `practices.seo_primary_query` и `seo_queries.normalized_query` при `primary_seo_query_id IS NULL`. Это не ILIKE и не нечёткое сравнение. Лимит активных бронирований остаётся 5; статусы `used`, `released` и истёкшие слот не занимают. Миграция не обновляет существующие строки и не запускает backfill.

## Business Domain Core (Organization → Location → Zone)

Миграция: `supabase/migrations/20261201120000_business_domain_core.sql`.

Каноническая терминология B2B физического пространства:

```text
Organization
  ↓
Location
  ↓
Zone
```

| Domain | Таблица |
|--------|---------|
| Organization | `business_organizations` |
| Organization Member | `business_organization_members` |
| Location | `business_locations` |
| Zone | `business_zones` |

Не использовать в этой модели `business_account` / `venue` как канонические имена (они остаются зарезервированными NULL-полями в `playback_usage_facts` для будущего A3 и отдельно нормализуются).

### Связи

- `business_organization_members.organization_id` → `business_organizations(id)` (`ON DELETE RESTRICT`)
- `business_organization_members.user_id` → `auth.users(id)` (`ON DELETE CASCADE`)
- `business_organizations.created_by` → `auth.users(id)` (`ON DELETE SET NULL`) — audit-origin, не ownership
- `business_locations.organization_id` → `business_organizations(id)` (`ON DELETE RESTRICT`)
- `business_zones.location_id` → `business_locations(id)` (`ON DELETE RESTRICT`)

Ownership определяется только `business_organization_members.role = 'owner'`. Колонки `owner_user_id` нет. A1 роли: `owner`, `manager` (без `employee`).

Location с v1 обязана иметь `country_code` (две латинские uppercase буквы) и IANA `timezone` (проверка через `pg_timezone_names` в bootstrap RPC).

Каждая Location в approved creation flow получает ровно одну default Zone: `is_default = true`, `name = NULL` (UI локализует ярлык). Partial unique: `UNIQUE(location_id) WHERE is_default = true`.

### RLS

Все четыре таблицы: RLS enabled. `anon` — без доступа. `authenticated` — только `SELECT` по membership. Прямые `INSERT`/`UPDATE`/`DELETE` клиенту в A1 не выдаются. `service_role` — полный доступ.

| Таблица | SELECT (authenticated) |
|--------|------------------------|
| `business_organizations` | member (`owner`/`manager`) своей Organization |
| `business_organization_members` | своя строка; owner видит membership своей Organization |
| `business_locations` | member родительской Organization |
| `business_zones` | member Organization родительской Location |

Helpers: `is_business_organization_member`, `is_business_organization_owner` — `STABLE` `SECURITY DEFINER`, `search_path = public, pg_temp`.

### Bootstrap RPC

`create_business_organization_with_location(p_organization_name, p_location_name, p_business_category, p_country_code, p_timezone)` → `jsonb` с `organization_id`, `location_id`, `zone_id`.

Owner всегда `auth.uid()`. Не создаёт Player, Subscription, Sonic DNA, Rights, billing, Author workspace и не трогает `profiles.role`.

Business App UI в A1 **не** подключается к этим таблицам (остаётся mock).

### Публичный код лицензии точки

Миграция `supabase/migrations/20270210170000_business_location_licence_public_id.sql` (задача 90d24628). Аддитивная, на рабочую базу сама не накатывается – нужно отдельное подтверждение владельца.

Колонка `business_locations.licence_public_id`: 32 шестнадцатеричных символа, уникальная, не первичный ключ и не идентификатор владельца. Её адрес на хосте кабинета: `/v/<id>`. Существующие точки получают новый код, новые – из значения по умолчанию, в том числе через `create_business_organization_with_location`. Публичная страница читает название и адрес точки (`name`, `address_line1`, `address_line2`, `city`, `region`, `postal_code`) и, если они появятся, `venue_name` и `venue_address`. Срок – часы доступа владельца организации (подарок с подтверждения регистрации, оплата, трёхдневная отсрочка). Почта и идентификатор владельца на страницу не попадают. Пока флаг `AUDIOLAD_BUSINESS_VENUE_LICENCE_PUBLIC` не равен `1`, маршрут отвечает 404.

Публичный `/v/<id>` переписывается во внутренний `/business-venue-licence/v/<id>` вне layout кабинета: `src/app/(venue-licence)/layout.tsx` подключает только оформление. Данные кабинета, сессия посетителя и провайдеры кабинета этим layout не загружаются. Флаг проверяется в proxy до общего пропуска внутренних маршрутов и повторно в странице; при выключенном флаге публичный и внутренний адреса закрыты на всех хостах. Старый `/business-app/v/*` закрыт.

Подарок определяется общим с кабинетом механизмом `peekAccessPeriodsWith` и service-role reader: замыкание связей `access_grant_identities` / `access_grants`, затем самый ранний подарок по `starts_at`, `ends_at`, `email_hash`. Почта владельца читается сервером через `auth.admin.getUserById`, хешируется существующей `hashAccessEmail`. Оплаченный срок берётся по текущему аккаунту владельца или его хешу почты, как в кабинете. Публичный компонент получает только результат `presentVenueLicence`.

## Business Player Foundation (Zone → Player → Assignment → Heartbeat → Health)

Миграция: `supabase/migrations/20261202120000_business_player_foundation.sql`.

Каноническая цепочка после A1:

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
Health (derived)
```

| Domain | Таблица |
|--------|---------|
| Player | `business_players` |
| Assignment | `business_player_assignments` |
| Credential | `business_player_credentials` |
| Runtime | `business_player_runtime` |

Player принадлежит Organization. `zone_id` на Player **нет** — размещение только через Assignment.

`player_code` — immutable human-readable `AL-P-#########` (sequence `business_player_code_seq`). Canonical PK — UUID.

Status Player: `active` / `suspended` / `retired`. Hard DELETE API нет.

Assignment: максимум один active на Player (`UNIQUE(player_id) WHERE unassigned_at IS NULL`). Несколько Players в одной Zone **разрешены**. Cross-organization assignment запрещён (RPC + trigger).

Credential: canonical plaintext — 64 lowercase hex (entropy from two `gen_random_uuid()`). Hash — core `sha256(convert_to(...))` → `bytea` (no pgcrypto). Plaintext только один раз при create/rotate. Authenticated **не** имеет SELECT на credentials/runtime.

Heartbeat принимает только `^[0-9a-f]{64}$` до hash; malformed → generic `invalid_player_credential`. Отсутствие runtime row → `player_runtime_missing` (fail-closed).

`assign_business_player_to_zone` сериализует concurrent assign через `FOR UPDATE` на `business_players`.

Health derived от `business_player_runtime.last_heartbeat_at` (server time) через `business_player_derived_health` с `statement_timestamp()` as_of:

- `never_seen` — heartbeat ещё не было
- `online` — age ≤ 90s
- `stale` — 90s < age ≤ 300s
- `offline` — age > 300s

**Player Health ≠ Playback Health.** Потеря heartbeat не означает, что музыка остановилась.

### RPC

| RPC | Кто | Назначение |
|-----|-----|------------|
| `create_business_player` | owner | создать Player + credential + empty runtime |
| `assign_business_player_to_zone` | owner | назначить Zone (Player row lock; idempotent same zone) |
| `rotate_business_player_credential` | owner | ротация credential |
| `record_business_player_heartbeat` | machine (`anon`/`authenticated` EXECUTE, credential) | обновить server heartbeat |
| `get_business_player_health` | organization member | проекция health без credential |

Heartbeat не возвращает Organization/Zone/memberships. Не принимает user-controlled `player_id` как identity — только credential.

`playback_usage_facts` / Music Passport / Business App UI в A2 **не** меняются.

## Business Playback Attribution (A3)

Миграция: `supabase/migrations/20261203120000_business_playback_attribution.sql`.

Канонический durable ledger остаётся **один**: `public.playback_usage_facts`. Второй ledger запрещён.

### Discriminator

- `usage_kind text NOT NULL DEFAULT 'consumer'` на `playback_usage_contexts` и `playback_usage_facts`
- V1: `consumer` | `business` (CHECK)
- Существующие строки = `consumer`
- B2B facts = `business`
- Не использовать presence/absence `user_id` как discriminator

### Canonical B2B snapshot columns (historical, no destructive FK)

На contexts и facts:

- `organization_id`
- `location_id`
- `zone_id`
- `player_id`

Legacy `business_account_id` / `venue_id` **не** rename, **не** backfill, **не** заполняются в A3.

CHECK:

- consumer → все четыре B2B snapshot NULL
- business → все четыре NOT NULL

### Evidence ≠ Qualified Usage ≠ Money

A3 пишет только Playback Evidence. Для business fact:

- `royalty_eligible_ms = NULL`
- `billing_period_start = NULL`

Rights / Economics — отдельные bounded contexts.

### Machine RPC

`apply_business_playback_usage_heartbeat(credential, client_event_id, playback_session_id, sample_seq, audio_item_id, position_ms, …)`

- Identity: credential → hash → `business_player_credentials` → Player (`FOR SHARE`)
- Space: active assignment → Zone → Location → Organization
- Track: `audio_item_id` → practice → `author_id` (только `product_kind='music'`)
- Listening key: `business:{player_id}:{playback_session_id}` (server-formed)
- Reuses media-time acceptance of `apply_playback_usage_heartbeat` (не копирует алгоритм)
- Reassignment boundary: при смене attribution snapshot (org/location/zone/player) первый sample нового assignment = media-time baseline (`accepted_ms = 0`); `sample_seq` остаётся монотонным; новая playback session не требуется
- Response: `{ok, accepted_ms, duplicate, server_time}`
- `anon`/`authenticated` EXECUTE; no browser SELECT on ledger tables

### Time semantics (A3 online)

- `occurred_at` — **canonical playback event time** (не универсальный синоним «server time навсегда»).
- В текущем **online** A3 `occurred_at` безопасно определяется серверным временем обработки sample (Player не передаёт authoritative client timestamp).
- `created_at` — server-side время записи evidence-строки в ledger.
- A3 поддерживает только **online evidence path**. Offline engine / raw client timestamp / фиктивный `offline=false` — вне scope.
- Будущий offline-sync сможет записывать исторический `occurred_at` только из **server-validated reconstructed Player timeline**, не из доверенного клиентского timestamp; provenance online/offline появится вместе с offline/cache foundation.

Connectivity heartbeat A2 (`record_business_player_heartbeat`) ≠ playback media-time A3.

### Consumer analytics isolation

`playback_usage_admin_facts` и `author_stats_listening_facts` читают только `usage_kind = 'consumer'`.

### Indexes (partial, business only)

- `(organization_id, occurred_at) WHERE usage_kind='business'`
- `(player_id, occurred_at) WHERE usage_kind='business'`

## music_track_code (идентичность музыкального трека)

Миграции:

- `20261129120000_music_track_identity.sql` — колонка `audio_items.music_track_code`, последовательность и триггеры. `next_music_track_code()` после неё доступна только `service_role`.
- `20261203120100_music_track_identity_definer.sql` — `ensure_music_track_identity()` и `backfill_music_track_identity_on_kind_change()` работают как `SECURITY DEFINER` с `search_path = public, pg_temp`. Restamp с `20261203120000`: этот штамп на main занят `business_playback_attribution`.

`EXECUTE` на `next_music_track_code()` роли `authenticated` не выдаётся: функция двигает общую последовательность. Авторский INSERT музыкального трека назначает код внутри триггера от имени владельца функции (на этом Supabase это `postgres`). Прямой вызов issuer автором остаётся запрещённым. Неуспешный INSERT не создаёт строку `audio_items`.

## Music Analyzer Lab (черновик, не применено к production)

Миграция `supabase/migrations/20261204120000_music_analyzer_lab_v01.sql` — изолированные таблицы `music_lab_experiments`, `music_lab_items`, `music_lab_tasks`, `music_lab_responses`, `music_lab_blind_assignments` и приватный bucket `music-analyzer-lab`.

RLS включён, политик для `anon` / `authenticated` нет: доступ только через service role после проверки роли owner/admin в приложении. Слепая карта похожести не хранится в репозитории: оператор один раз загружает её в `music_lab_blind_assignments` из локального файла. Клиенту сырые коды не отдаются. Пока статус `completed`, запись ответов блокирует триггер.

Таблицы каталога, SEO, треков и «Аудиолад Бизнес» эта миграция не изменяет. На production она не применялась в рамках чернового PR.

## Music Analyzer runs (Phase 2A)

Миграция `supabase/migrations/20261217120000_music_analyzer_runs_v01.sql` — таблица `music_analyzer_runs` и приватный bucket `music-analyzer-runs`. Это не `music_lab_*` и не Music Passport.

Очередь: `queued` → `processing` → `succeeded` | `failed`. Повтор того же `sha256` вставляет новую строку с следующим `version_number`. Успешная и неуспешная строка закрыта триггером: нет UPDATE и нет DELETE. `raw_json` и `normalized_json` появляются только при печати успешного прогона. Успех требует git-коммит с префиксом `932c4ce`, content-коммит с префиксом `3750f3b`, `device = cpu` и provenance `candidate_a=false`, `instrument_strategy=checkout_default`. Миграция `supabase/migrations/20270128120000_music_analyzer_seal_head_prefixes.sql` расширяет CHECK `music_analyzer_runs_phase_check` и `complete_music_analyzer_run`: успешный git-коммит может начинаться с `932c4ce` или `cc5b2828`, content-коммит по-прежнему с `3750f3b`. Перед заменой ограничения файл только читает строки и прерывается, если какая-то из них не проходит новую формулу. Затем ограничение добавляется как `NOT VALID` и подтверждается `VALIDATE CONSTRAINT`. Файл не переписывает и не удаляет строки. Откат лежит в `docs/music-analyzer/ROLLBACK_music_analyzer_seal_head_prefixes.sql` и миграцией не является. На production эта миграция применяется только обычным деплоем.

RLS включён. `anon` / `authenticated` не имеют прав. `service_role` только `SELECT` и RPC (`enqueue`, `claim`, `renew`, `complete`, `fail`, `release`, `recover`). Роль owner/admin проверяет приложение.

Queue scheduling migration: `20270208130000_music_analyzer_queue_guards.sql` adds nullable `last_claimed_at` to runs and replaces the claim RPC. Each call takes one job (`v_jobs_per_author_turn = 1`) from the least recently served `created_by`, using the maximum `last_claimed_at` (falling back to existing `started_at`) across that author's runs. Never-served authors come first; `created_at, id` break ties and preserve single-author FIFO. Claims, including retries, record service time; first `started_at`, lease validation, attempt limits and row locking stay intact. No in-memory scheduling state or worker deployment change is required.

The same migration adds service-role-only `enqueue_music_analyzer_run_deduplicated` with the same seven arguments and row return shape as the original enqueue RPC. It acquires the existing SHA advisory transaction lock, returns the earliest active (`queued` / `processing`) row matching `(sha256, created_by)`, or delegates insertion/versioning to the original RPC. The active row is locked during reuse so a terminal transition cannot race that decision. Terminal rows allow another enqueue. This is a distinct RPC name: no defaulted-argument overload, signature drop/replacement, unique index, duplicate cleanup, or changes to existing enqueue permissions. Applying the migration again is safe. Analyzer upload completion and admin reanalysis explicitly opt in through `enqueueMusicAnalyzerRun({ deduplicate: true, ... })` and return the actual RPC row. The frozen passport/jazz-relax direct caller retains the original RPC and always-insert behavior. Dedupe is requester/SHA scoped, not product-track scoped; uploaded/copied objects that become redundant are retained for retry safety and need a separate storage-retention policy.

На production миграция попадает вместе с обычным деплоем, не отдельной ручной командой с ноутбука. Пока деплой не выполнен, таблицы на сервере нет.

## Резервное копирование

Будет заполнено позже.


## Music Rights Foundation (A4)

Migration: `20261205120000_music_rights_foundation.sql`

Rights domain is **global/shared**. It is not Organization-scoped in A4.

### Rightsholder

Table `music_rightsholders`:

| Column | Notes |
|--------|-------|
| `display_name` | trimmed nonempty, max 200 |
| `entity_type` | `person` \| `organization` |
| `status` | `active` \| `inactive` |

No `author_id`. Creator/Author and Rightsholder are different concepts.

### Rights Grant (source of truth)

Table `music_rights_grants`:

| Column | Notes |
|--------|-------|
| `audio_item_id` | current Track root UUID; **no** destructive FK to `audio_items` |
| `rightsholder_id` | FK → `music_rightsholders` `ON DELETE RESTRICT` |
| `rights_layer` | `recording` \| `composition` |
| `use_type` | vocabulary incl. `business_background_playback`, `on_demand_playback`, `offline_storage_cache`, advertising/*, … — one does not imply others |
| `territory_scope` | `worldwide` \| `countries` |
| `valid_from` / `valid_until` | `valid_until` NULL or `> valid_from` |
| `source_type` | `platform_agreement` \| `direct_license` \| `contract` \| `distributor` \| `cmo_pro` \| `other` |
| `status` | `draft` \| `verified` \| `superseded` \| `revoked` (lifecycle ≠ eligibility) |
| `version` / `supersedes_grant_id` | versioning; self-FK `ON DELETE RESTRICT` |
| `verified_at` | required for non-draft |

Write path validates Track exists and `product_kind='music'`.

**Draft** grants: substantive fields and territory rows are editable; draft grant may be deleted.

**Non-draft** (`verified` / `superseded` / `revoked`): DELETE rejected; substantive legal fields immutable; territory rows INSERT/UPDATE/DELETE rejected (`grant_territory_immutable`). Parent `ON DELETE CASCADE` to countries therefore cannot erase historical territory of a non-draft grant.

Lifecycle state machine: INSERT only `draft`|`verified` (not terminal); transitions `draft → verified`; `verified → superseded|revoked`; `superseded` and `revoked` are terminal. `verified_at` is immutable after leaving draft. Territory rows cannot be re-parented into/out of a non-draft grant (`grant_territory_immutable` on OLD and NEW parent).

Territory must be coherent before verification: `countries` requires ≥1 include (and no exclude); `worldwide` allows 0..N exclude only. Preferred write flow: create draft → add territory rows → verify.

Version chain: when `supersedes_grant_id` is set, predecessor must exist with same `audio_item_id`, `rights_layer`, `use_type`, and `NEW.version = predecessor.version + 1`. Unique successor per predecessor (`music_rights_grants_supersedes_uidx`).

### Territory rows

`music_rights_grant_countries`: `country_code` `^[A-Z]{2}$`, `effect` `include`\|`exclude`.

- `countries` + include = allowlist
- `worldwide` + exclude = worldwide excluding X

Identity only — A4 does not seed legal coverage claims for markets. Territory becomes immutable once the parent grant leaves draft.

### Rights Passport Basic (projection)

`get_music_rights_passport_basic(p_audio_item_id, p_as_of default now())` → jsonb:

- `audio_item_id`, `track_code` (AL-T-* when present), `as_of`
- `review_status`: `REVIEW_REQUIRED` \| `HAS_VERIFIED_GRANTS`
- `active_grants[]` from **verified** grants in term at `as_of`

Errors (not review_status): nonexistent `audio_item` → `audio_item_not_found`; non-music product → `audio_item_not_music`.

`REVIEW_REQUIRED` means: an **existing music Track** currently has no verified in-term structured grants — not “Track not found”.

`HAS_VERIFIED_GRANTS` ≠ eligible. No `eligible` / `licensed` boolean. No production backfill.

### Security

RLS enabled on all three tables. PUBLIC/anon/authenticated: no access. service_role: ALL. Passport EXECUTE: service_role (and postgres) only.

### Explicit non-goals (A4)

A4 itself does not decide Location eligibility (see A5). No Studio/`music_usage_permission` auto-map. No playback/economics mutation. No Analyzer fields. No Business / License Passport UI.

## A5 — Country Rights Profile + Location Rights Context + Eligibility

Migration: `20261206120200_business_rights_eligibility.sql` (expand-only; does not rewrite A4 migration file).

### A4 additive: `music_rights_grants.ceased_at`

Server-set via `clock_timestamp()` when `verified → superseded|revoked` (client-supplied `ceased_at` is ignored). Historical grant usable at `p_as_of` only if `verified_at <= p_as_of`, validity window covers `p_as_of`, `(ceased_at IS NULL OR p_as_of < ceased_at)`, and territory covers the **Location Rights Context `country_code_snapshot`** (not mutable `business_locations.country_code`). Not `updated_at`.

### Country Rights Profile (global, versioned)

Tables: `music_country_rights_profiles`, `music_country_rights_profile_rules`.

- Lifecycle: draft → active → superseded (terminal). INSERT only draft; activate requires `reviewed_at`.
- One current `active` profile per `country_code`. One linear version chain per country: `UNIQUE(country_code, version)` plus root version=1, predecessor required for version>1, version=pred+1, and unique successor (`supersedes_profile_id`).
- Rules: `use_type` (A4 vocabulary), `service_status` supported|unsupported|unknown, `client_requirement` none|required|unknown, `requires_recording` / `requires_composition`.
- Rules editable only while parent draft; immutable after activation. No production country legal seeds.

### Location Rights Context (per Location, versioned)

Tables: `business_location_rights_contexts`, `business_location_rights_context_use_statuses`.

- Snapshots `country_code` + `business_category` from `business_locations`; profile country must match Location.
- While an `active` Location Rights Context exists, `business_locations.country_code` / `business_category` cannot change (`active_location_rights_context_must_be_superseded`). V1 write order: supersede Context (server `ceased_at`) → UPDATE Location → create+activate new Context. No auto-supersede from Location.
- Onboarding (`create_business_organization_with_location`) calls `business_ensure_location_rights_context(location_id)` in the same transaction (migration `20270122120000`): creates draft v1 and activates it only when the Location has no context history and its country has an active Country Profile whose `business_background_playback` rule is `supported` with `client_requirement = 'none'`; otherwise returns NULL and the venue stays fail-closed. Idempotent (row lock + existing active context returned), never supersedes, service_role only. The RPC returns `rights_context_id`.
- Lifecycle/versioning mirrors Country Profile. One active context per Location. One linear context chain per Location: `UNIQUE(location_id, version)` plus the same root/predecessor/successor invariants.
- `client_requirement_status`: not_required|confirmed|not_confirmed|unknown. Child rows immutable after parent leaves draft.

### Eligibility RPC

`resolve_business_track_eligibility(p_audio_item_id, p_location_id, p_zone_id default null, p_use_type default business_background_playback, p_as_of default now())` → jsonb with `decision`, ids/versions, matched grant id arrays, `reason_codes`, `engine_version=rights_eligibility_v1`.

Resolver order: validate track/location/zone → historical **Location Rights Context** at `as_of` → load **referenced** Country Profile (must be effective at `as_of`) → use rule → grants by context country snapshot. Legitimate Location country/category updates require superseding the active Context first (no stale active interval). Current active context whose snapshots diverge from mutable Location (legacy/corrupt) → `UNKNOWN` / `LOCATION_RIGHTS_CONTEXT_MISMATCH` (defense-in-depth; historical superseded contexts are not re-checked against today's Location). Country Rule `client_requirement=required` + Location `not_required` → `UNKNOWN` / `CLIENT_REQUIREMENT_STATUS_CONFLICT` (not ELIGIBLE). Profile/context `activated_at`/`ceased_at` are server `clock_timestamp()` (not `reviewed_at`, not client-supplied).

Decisions: ELIGIBLE | INELIGIBLE | CONDITIONAL | UNKNOWN. UNKNOWN never defaults to ELIGIBLE. Rights First (no BPM/genre/Sonic DNA). No Aural wiring. No persistent decision ledger table.

### Security (A5)

RLS on all new tables. PUBLIC/anon/authenticated: no raw access. service_role ALL. Eligibility RPC EXECUTE: service_role (and postgres) only.

### Explicit non-goals (A5)

No production legal country seeds. No licensed/is_licensed boolean SoT. No Studio auto-map. No Aural Candidate Pool / playlist / Business UI. No Music License Passport / QR. No Analyzer. No economics / playback_usage_facts mutation. No country-if branches.

## Music Passport Basic (P1-01, product path)

Migration: `20261214120000_music_passport_basic.sql` (expand-only). Not applied by this change.

This is the sonic passport for a future Engine. It is a different object from:

- **Rights Passport** — `get_music_rights_passport_basic` projects verified rights grants (`REVIEW_REQUIRED` | `HAS_VERIFIED_GRANTS`).
- **Music Analyzer Lab** — `music_lab_*` and `/music-analyzer`. R&D console. Not written by this migration.

Track Identity is unchanged: `audio_items.id` stays the relational root and `music_track_code` stays `AL-T-*`. The passport stores `audio_item_id` without a cascading FK. A write requires `product_kind = 'music'` and an existing code. This migration does not allocate codes and does not backfill the catalog.

### Versions

`music_passport_versions`: one sealed `active` snapshot per track. A new write supersedes the previous snapshot (`ceased_at` = the new `activated_at`). Rows are not edited in place and are not deleted.

| Column | Notes |
|--------|-------|
| `version` | monotonic snapshot number per `audio_item_id` |
| `analysis_version` | pipeline label, e.g. `stage1.v1`. Not the row version |
| `observed_at` | caller time of the measurement/interpretation; not in the future; `<= activated_at` |
| `activated_at` / `ceased_at` | server `clock_timestamp()` effective window. Readable while `activated_at <= as_of` and (`ceased_at` is null or `as_of < ceased_at`) |
| `sealed_at` | set when the attribute set is closed. Unsealed rows are invisible to the read RPC |

### Attributes (measured ≠ interpreted)

`music_passport_attributes.origin`:

- `measured` — signal or classifier fact. `confidence` is required (0..1).
- `interpreted` — a reading of the music. `confidence` may be null.

`provenance` is independent: `analyzer` or `manual`. A corrected BPM is `origin=measured`, `provenance=manual`.

Stage-1 keys (storage proposal mapped from the ROADMAP stage-4 slots; not a Track Identity canon change):

| ROADMAP slot | `attribute_key` | value | cardinality |
|--------------|-----------------|-------|-------------|
| BPM | `bpm` | numeric 20..300 | one per origin |
| key | `musical_key` | pitch class `C`…`B` | one per origin |
| mode | `mode` | `major` \| `minor` | one per origin |
| energy | `energy` | numeric 0..1 | one per origin |
| loudness | `loudness_lufs` | numeric −80..5 | one per origin |
| vocal/instrumental | `vocal_role` | `instrumental` \| `vocal` \| `mixed` \| `spoken` | one per origin |
| genre | `genre_class` | lowercase slug | many per origin |
| mood | `mood` | lowercase slug | many per origin |
| instruments | `instrument` | lowercase slug | many per origin |

Absent keys are omitted. They are not stored as zero.

### RPCs (service_role)

- `get_music_passport_basic(audio_item_id, as_of default now())` → jsonb `object=music_passport_basic`.
  - No sealed snapshot at `as_of` → `status=NO_PASSPORT`, `passport=null`.
  - Snapshot → `status=HAS_PASSPORT` with `measured` and `interpreted` objects.
  - Missing audio → `audio_item_not_found`. Non-music → `audio_item_not_music`. Music without `AL-T-*` → `music_track_code_required`.
- `upsert_music_passport_basic(audio_item_id, analysis_version, observed_at, attributes jsonb)` appends one sealed snapshot. The caller sends the full attribute set. Previous attributes are not copied.

`NO_PASSPORT` is fail-closed for a future Engine: do not rank as if BPM, energy, mood, or genre were known. `HAS_PASSPORT` is not a rights status and does not mean a track may be played.

RLS is enabled. `anon` / `authenticated` have no table or RPC access.

Typed read helper: `src/lib/music-passport/contract.ts` (`parseMusicPassportBasic`, `musicPassportUsableForEngine`, `measuredNumeric`). No product UI in this slice — a screen would look like Analyzer readiness.

### Jazz Relax pilot album versions

Migration: `20261218120000_jazz_relax_album_passport.sql` (expand-only). Not a catalog backfill.

`music_passport_versions` gains `analyzer_run_id` (unique when set, FK to `music_analyzer_runs`), `source_sha256`, `analyzer_git_commit`, `analyzer_version_text`, and `structured_fields`. Those columns stay immutable across seal and supersede. `append_music_passport_from_analyzer_run` inserts a new sealed track version for one succeeded run and returns the existing row if that run already has a version. It does not copy `raw_json`. `vocal_role` is rejected.

`music_album_passports` is insert-only. `music_album_passports_immutable` rejects UPDATE and DELETE. `insert_music_album_passport` inserts the next `version` for a practice. The same `source_fingerprint` returns the existing id and does not update the row. Each row stores `status` (`pending` | `completed` | `partial` | `failed`), `aggregation_version`, `analyzer_version`, `analyzer_git_commit`, `aggregated_at`, and `sources` (the exact `track_passport_version_id` and `music_analyzer_run_id` list that version was built from). The Jazz Relax step 2 screen reads those stored profile columns for `AlbumMusicPassport`. It does not add columns, and a later analysis still inserts a new version.

`music_passport_analysis_links` records which analyzer run was requested for which product track. Insert-only. The product API writes these rows for the Jazz Relax author UUID only. The analyzer worker does not.

`practices.description_generation_metadata.generated_from_album_passport_version_id` is set once by `bind_description_album_passport` to a `completed` album version of that practice. A different existing binding is left unchanged. The RPC does not rewrite description or SEO text.

### Explicit non-goals

No Sonic DNA, dayparts, or Engine. No fingerprints. No rights grants, country seeds, or playback-decision copy. No `music_lab_*` writes. No mass catalog analysis.

## Product video export: `product_video_render_jobs.render_recipe`

Migration `20261225120000_product_video_render_recipe.sql` adds a nullable `render_recipe text` to `public.product_video_render_jobs` (CHECK: NULL or `^[a-z0-9][a-z0-9-]{0,63}$`). The MP4 export worker writes `PRODUCT_VIDEO_RENDER_RECIPE` (`src/lib/product-video-export/contract.ts`, now `cover-audio-indicator-v1` = cover + bottom-right «это аудио» indicator) when it completes a job. A completed job with NULL or another recipe is shown to the author as «Нужно пересоздать» and is not downloadable as current; the old file stays in storage. No backfill, no re-render, no change to claim/lease/progress/recovery functions or RLS (table stays service_role only).

## Product video export: music stream source

Migration `20270410120000_product_video_music_stream_source.sql` adds required
`source_audio_bucket` to `product_video_render_jobs`. Existing jobs are
backfilled as `practice-audio`; new jobs may use only `practice-audio` or
`music-streams`. `enqueue_product_video_render_job` derives the bucket on the
server and accepts a `music-streams` path only when it is the audio item's
current active `stream` asset with `lifecycle_state = 'verified'`. This makes
MP4 export available to modern music albums whose `audio_items.audio_path` is
NULL, without copying or changing their audio assets. RLS and worker
claim/lease/progress behavior are unchanged.

## Product video export: moving backgrounds

Migration `20270410120100_product_video_backgrounds.sql` adds nullable
`landscape_background_path` and `portrait_background_path` columns to
`product_video_assets`. Their CHECK constraints accept only UUID-named MP4,
MOV, or WebM objects in the corresponding private orientation directory. The
shared `product-video-assets` bucket additionally allows `video/quicktime` and
`video/webm`; its existing WebP covers and MP4 outputs remain valid. This
migration follows the music-stream source migration and does not modify its
`source_audio_bucket`, enqueue function, RLS, or worker queue semantics.


## Business SPA pilot PR1 — programs and player event log

Migration: `20261231120000_business_spa_programs_playback_log.sql`.
Prepared in Git; application to any database is not part of this task.

- `business_programs`: organization-owned named programs; extensible `kind` slug
  (default `spa`), `draft/active/archived`, creator and timestamps. Organization
  cannot be changed after creation; `updated_at` reuses the Business Domain helper.
- `business_program_items`: references to `audio_items` only, position >= 1,
  unique `(program_id, audio_item_id)`, added_by, exclusion time/reason. No copied
  media files, metadata, passports or legal fields. Program/track identity is fixed;
  exclusion and ordering remain editable. FK deletion uses RESTRICT.
- `business_pilot_allowlist`: `(organization_id, user_id)` admission, enabled,
  note, added_by, created_at. No production users seeded. Only `service_role`
  manages admission; authenticated members can read their own enabled admission.
- `business_playback_log`: player/zone/organization/track/program references,
  client start/end time, nonnegative `played_ms`, `start/complete/skip/error`,
  UUID `client_event_id`, offline flag and server-set `received_at`. Unique
  `(player_id, client_event_id)` supports insert with `ON CONFLICT DO NOTHING`.
  Authenticated access is SELECT/INSERT only; events cannot be edited or deleted.
  No batch RPC is introduced in PR1; delivery can use conflict-ignore inserts.

RLS on all four tables requires both an enabled admission for `auth.uid()` in
that organization and existing owner/manager membership via
`is_business_organization_member`. `has_business_pilot_access` is a self-only
STABLE SECURITY DEFINER helper with fixed `search_path = public, pg_temp`.
Anonymous access is revoked; `service_role` has full table privileges.

The log trigger validates player organization, zone organization and assignment
at `started_at` (including historical assignments for delayed offline delivery),
and program organization. Optional `usage_fact_id` links only an existing
`playback_usage_facts` row with `usage_kind=business` and matching
organization/player/zone/track. Raw client times and `played_ms` are telemetry,
not trusted media-time or Proof of Play; no canonical facts are generated here.
The A3 ledger remains the source for accepted usage; do not add the two totals.

Program membership and logging never grant delivery or cache authorization.
Server delivery must still call `resolve_business_track_eligibility` separately
for `business_background_playback` and `offline_storage_cache`. No eligibility
or rights columns are added, and no existing rights/passport functions change.

Validation: `AUDIOLAD_SKIP_ISOLATED_SQL=1 npm run test:business-spa-programs`
always runs text contracts without DB discovery or connections. Smoke SQL is
prepared for a disposable isolated DB only, using the existing A3 stub and real
ledger/A1/A2/A3 migrations. Outside production, optional SQL requires both
`AUDIOLAD_BUSINESS_SPA_ISOLATED_SQL=1` and an explicit
`AUDIOLAD_BUSINESS_SPA_TEST_CONTAINER` ending in `-test-db`; no production
container discovery. The scratch database must not already exist.
Next step: run isolated smoke in an authorized test environment before applying
this migration; pilot admission data is added separately after review.

## Business SPA pilot PR2 — program composition with live rights decisions

Migration: `20261231130000_business_spa_program_composition.sql`. Prepared in Git; not applied to production by this task.

- `business_program_items.gain_db numeric(5,2)` (−30…+6 dB, nullable): player loudness offset from offline EBU R128 analysis (target −18 LUFS). Playback hint only.
- `business_spa_set_program_items(program_id, audio_item_ids[], exclusion_reason)`: atomic ordered composition for allowlisted pilot members (or service_role). Only published tracks, no duplicates, archived programs frozen. Tracks dropped from the list are soft-excluded with reason, never deleted; re-adding restores them.
- `business_spa_program_composition(program_id, location_id)`: active items in order with `resolve_business_track_eligibility` decisions for `business_background_playback` and `offline_storage_cache`. `playable` only on ELIGIBLE background; `offline_cacheable` only when both are ELIGIBLE. UNKNOWN/DENIED = no. Location must belong to the program's organization.
- No grants, rightsholders, allowlist rows or programs are seeded. Pilot candidate list (12 Aurafon tracks, loudness analysis) lives in `docs/business/spa-pilot-aurafon-v1.json` and is not a license.

## Business royalty usage + accrual ledger (task 0e05333f)

Migration: `20261231140000_business_royalty_usage_ledger.sql`. Prepared in Git; not applied to production by this task. Schema + functions, no data. Final concept approved by Сергей Петров 2026-10-12 10:20 MSK.

Per point (location) and calendar month: base = payments attributable to the point (refunds negative; shared payments split by a recorded `allocation_rule`) − approved deductions, clamped at 0; author fund = base × `author_fund_bps` (5000 = 50 %); AudioLad income = base − fund; royalty = fund × holder confirmed minutes / all confirmed minutes of admitted music on the point.

- `business_service_operators` — operator role history; not a rightsholder.
- `business_royalty_formula_versions` — versioned formula; `author_fund_bps` immutable; approval needs person + document.
- `business_royalty_periods` (calendar month), `business_royalty_payments`, `business_royalty_payment_allocations`.
- `business_royalty_deductions` — registry: `sales_tax` (preliminary, accountant TBD), `acquiring_fee`, `direct_point_service_cost`; document reference required; linked to a point or a payment. Marketing, development, salaries, catalog upkeep, ordinary infra are not categories.
- `business_royalty_track_shares` — composition / recording holders separately; shares of a track over both layers must sum to 10000 to be admitted (no fixed 50/50, no double minute).
- `business_royalty_plays` — confirmed plays, online = offline, unique `dedup_key`.
- `business_royalty_calc_runs`, `business_royalty_point_results`, `business_royalty_accruals` — versioned runs; `calculation_state` preliminary/approved/superseded/void, `payout_state` none/in_payout/paid (only approved + payable); `settlement_mode` management when operator is the same subject as the holder. Points without confirmed plays are `held_no_plays` (fund not distributed until reconciliation).
- Review fixes (@a84d92d9): largest-remainder rounding everywhere (payment allocations, payment-linked deductions, royalties) with invariant distributed = fund; forward-only accrual state machine (preliminary → approved|superseded|void; payout none → in_payout → paid), approved entries change only via `business_royalty_reverse_accrual()` (audited adjustment with reason) or adjustment deltas from a re-run after approval; `business_royalty_allocation_issues()` lists unallocated / invalid single_point / fixed sum mismatch payments and blocks the run; all inputs append-only (shares/operators may be closed once; periods forward-only, closed never reopens and accepts no inputs), TRUNCATE blocked, deduction status changes audited in `business_royalty_deduction_status_events`; shares matched per play date (`played_on`), overlapping share intervals rejected; runs serialised by a period row lock.
- `business_royalty_compute()` (pure), `business_royalty_run_preliminary()` (writes a new preliminary run). Append-only guards. RLS on; no anon/authenticated access. Smoke `supabase/tests/business_royalty_ledger_smoke.sql` runs in Database Migrations Real Compile.

## Business SPA pilot PR3 — player manifest (task 0e05333f)

Migration: `20261231150000_business_spa_program_manifest.sql`. Prepared in Git; not applied to production by this task. Functions only, no tables, no data, read-only.

- `business_spa_program_manifest(program_id, location_id) → jsonb` (`business_spa_manifest_v1`): for allowlisted pilot members (or service_role) of the program's organization and a location of the same organization. Archived programs are rejected.
- Only active, published items with an `ELIGIBLE` `business_background_playback` decision from `resolve_business_track_eligibility` are delivered (UNKNOWN / INELIGIBLE / CONDITIONAL = withheld). Withheld items are only counted (`withheld_count`); no ids or reason codes leak.
- Offline: `offline_allowed` only on an additional `ELIGIBLE` `offline_storage_cache` decision. One universal rule for all rightsholders: `offline_cache_until = least(generated_at + 7 days, earliest valid_until of cited offline grants, earliest valid_until of cited playback grants)`. The license term (term of the exclusive right) lives in grant `valid_until`; the 7-day cache cap is independent of it.
- `playable_until` = earliest `valid_until` of cited playback grants; tracks whose grant has ended are withheld. `expires_at` = least(+7 days, earliest `playable_until`) — client refreshes before starting new tracks. `content_hash` is stable across calls for the same composition.
- `business_spa_grants_valid_until(eligibility jsonb)` — service-only helper; `business_spa_offline_cache_max()` = 7 days.
- Client contract: `src/lib/business-app/spa-manifest.ts` (fail-closed parse, re-clamps cache to 7 days from download, never extends server bounds).
- Smoke `supabase/tests/business_spa_manifest_smoke.sql` runs in the real disposable replay (engine stubbed per transaction, real grant rows). No grants, rights activation, allowlist rows or programs are created.

### c02fe282 real-1b — подготовлено, не применено

`supabase/migrations/20261231160000_business_player_live_state.sql` добавляет
`business_player_live_state` (PK/FK player_id, organization_id, last_seen_at,
playback_state, playback_confirmed_at, audio_item_id, track_started_at, error_code,
updated_at). Все FK — ON DELETE RESTRICT. RLS включён, прямых grants клиентам нет.
Запись через `report_business_spa_player_live_state(uuid,text,uuid,boolean,text)`:
пилотный доступ, активное назначение, проверка доступного трека, серверное время,
один upsert. Чтение через `get_business_owner_player_live_state(uuid)` по location:
точный predicate членства из health RPC, название только разрешённого трека, без URL.
Старые таблицы и данные не меняются. Решение о применении отдельно принимает Сергей.
Подробности и откат: [11-real-1-migration.md](business/ux-c02fe282/11-real-1-migration.md).

Follow-up `supabase/migrations/20270119120000_business_player_live_claim_atomic.sql`
replaces `business_player_live_claim` so the first device claim is one atomic write.
Signature, security settings, grants and later claims stay the same. Prepared only;
not applied by this change.

### Business rightsholder onboarding — 8d9cd0af / PR-1

Forward-only migration `20270101120000_business_rightsholder_onboarding.sql` adds
owner-account verification, private evidence, versioned program documents,
append-only legal consents/moderation, product opt-in snapshots and scoped suspensions.
Owner identity uses `author_members.role = 'owner'`; moderators bind the rightsholder.
An unconditional UNIQUE on verification `owner_user_id` permits exactly one initial
case per account. Authors can edit rejected/needs_info → draft and resubmit without
limit; rejected never permanently blocks the account. Each submission appends an immutable
`business_rightsholder_verification_attempts` snapshot (fields, evidence, tracks, versioned
consent IDs); moderation audit links decisions/reasons to that attempt. Owner RLS exposes
their reason and history only. Account locks serialize submissions; verified remains
moderator-only and shared across spaces, restricted/revoked cannot be self-reopened. Product validation locks the parent FOR UPDATE
before checking/aggregating tracks, blocking concurrent audio_items FK inserts/moves.
No legal versions are seeded: submit/opt-in fail with
`business_program_documents_not_published` until both approved documents are published.
Verification and opt-in do not create Rights Grants or change track eligibility.
Full schema/RPC lifecycle, RLS, backup and manual rollback:
[business/rightsholder-onboarding-8d9cd0af.md](business/rightsholder-onboarding-8d9cd0af.md).

## Подготовлено в задаче 09d393ce: история признаков анализатора

Миграция `20270123120000_music_analyzer_feature_overrides.sql` добавляет только `music_analyzer_feature_overrides`. На production в этой сессии не применялась; перед deploy требуется отдельное OK владельца. Проверена в PostgreSQL 17.11 single-user на временной схеме с минимальными FK-заглушками; это не проверка всей истории миграций.

Поля: identity `id`, FK `run_id` на неизменяемый прогон, FK `created_by` на пользователя, `created_at`, `schema_version`, `reason`, JSON `patch` ≤16 KiB. Индекс `(run_id,id)` задаёт порядок истории. RLS включён; anon/authenticated не имеют прав; service_role имеет SELECT/INSERT и доступ к sequence, без UPDATE/DELETE. Owner/admin проверяет API. Политики, таблицы и данные существующих паспортов не меняются. null в patch возвращает автоматическое значение выбранного признака; история сохраняется.

Автоматические признаки версии `audiolad-features:1` добавляются в существующий `music_analyzer_runs.normalized_json.analysis_features_v1` при новых прогонах. Ранее сохранённые raw/normalized не пересчитываются. Старые поля и масштаб энергии 0–1 сохранены. Расширенный блок не дублируется в `structured_fields` с лимитом 20 000 байт; доступен через существующий `analyzer_run_id`. Поправки не меняют sealed паспорт, альбом и описание. Подробности: `docs/music-analyzer/INVENTORY-09d393ce.md`, `EVAL-09d393ce.md`.

## Подготовлено в задаче d60213c5: письмо о допуске каталога в Бизнес

Миграция `20270124130000_business_catalog_approved_email.sql` подготовлена, к рабочей БД не применялась. Аддитивное изменение – новая SECURITY DEFINER trigger-функция `enqueue_business_catalog_approved_email()` с закрытым прямым доступом и новый AFTER UPDATE OF status trigger `business_catalog_approved_email`. Колонки, таблицы, данные, RLS и существующий RPC модерации не изменяются; backfill ранее одобренных заявок отсутствует.

Только переход `business_rightsholder_verifications.status: submitted → verified` добавляет запись в существующую `email_outbox` в той же транзакции. Получатель – нормализованный `auth.users.email` по `owner_user_id` заявки, не email из доказательств или произвольного автора. Отсутствие email аккаунта блокирует сохранение с диагностикой `business_catalog_approved_account_email_missing`. Письмо недоступно отправщику до commit; rollback решения откатывает и очередь.

Поля очереди: `message_type = author_operational`, `template_key = business_catalog_approved`, `template_version = business-catalog-approved-v1`, `payload = {senderIdentity: authors, verificationId}`, `deduplication_key = business-catalog-approved:<verification UUID>`. Используется постоянный уникальный индекс `email_outbox_deduplication_key_uidx` из миграции `20261219120000`, включая уже отправленные письма; конфликт не создаёт повторную запись.

Доставку выполняет существующий application email outbox worker через Authors SMTP и фирменный HTML-макет. Он фиксирует `sent_at`, ошибки и попытки; временная ошибка возвращает запись в `pending` с задержкой, максимум 5 попыток. Исключение транспорта также фиксируется без вывода его содержимого. Ошибки почты не меняют решение модератора. После исчерпания попыток запись остаётся `failed`; ручной повтор требует отдельно согласованного возврата той же записи в очередь, без нового ключа и без сброса `sent`. Существующие правила suppressions сохраняются.

Проверка: `npm run test:business-catalog-approved-email` – реальный PostgreSQL single-user в `/tmp` с минимальными заглушками связанных таблиц и неизменённым RPC модерации, затем существующий memory runtime и настоящий processor/renderer с тестовым транспортом. Это не применение всей истории миграций и не проверка рабочего SMTP. Бинарные файлы PostgreSQL определяются через `AUDIOLAD_PG_BINDIR` (совместимость: `AUDIOLAD_TEST_PG_BIN`), `PATH` или `pg_config --bindir`. При их отсутствии локально выводится явный пропуск; в CI проверка обязательна и завершается ошибкой. Тест включён в `business-pr-validation.yml`; временный кластер удаляется после SQL-проверки.

Предел существующего SMTP-протокола: очередь исключает повторы сохранения и штатных обработчиков, но авария между принятием письма SMTP-сервером и записью `sent` может привести к повторной доставке после истечения lease. Стабильный Message-ID сохраняется; SMTP не предоставляет строгой гарантии exactly-once.

## Выпускники Школы аудиопрактик

Миграция `20270130120000_school_graduates.sql` добавляет только новую таблицу
`school_graduates`, две функции, trigger, представление `school_graduate_showcase` и RLS. Миграция к рабочей БД не применялась. Деплой этой аддитивной миграции требует отдельного OK Сергея.

- `author_id` – PK/FK на существующего автора; никаких автоматических выпускников и сидов.
- `cohort` – ручная метка потока (до 100 символов), `enabled` – ручная галочка «Выпускник Школы аудиопрактик» и допуск к витрине (по умолчанию false), `position` – порядок выпускников.
- `product_1_id`, `product_2_id` – два упорядоченных FK на `practices`, без дубликатов. При физическом удалении продукта ссылка обнуляется; при удалении автора строка подборки удаляется.
- Trigger проверяет принадлежность автору, публикацию, listed, отсутствие soft delete и наступление срока публикации при выборе продуктов. Выключение показа и очистка слотов допустимы после снятия продукта с публикации.
- У anon и authenticated нет прав на таблицу. RLS включён и публичной политики нет, поэтому даже случайный GRANT не отдаёт строку. `REVOKE ALL` снят с PUBLIC, anon и authenticated до нужных GRANT; `REVOKE EXECUTE` закрывает обе функции от PUBLIC. Запись – service_role из Server Actions после `requireAdminPermission("authors.manage")`.
- Публичное чтение – только `school_graduate_showcase`: включённые выпускники и id продуктов, которые сейчас опубликованы и listed. `cohort` и id выключенных, снятых или ещё не наступивших продуктов в представление не попадают.
- Витрина заново читает эти id через существующий guest catalog loader, включая его фильтры видимости, публикации и тестовых фикстур. Статусы, имена, тексты, обложки и длительности в таблицу не копируются. Выбранные продукты дополнительно фильтруются по `deleted_at IS NULL` и текущему `authorId`.

## Ручные допуски Business – ожидают отдельного применения

Аддитивная миграция `20270131120000_business_manual_admissions.sql` создаёт
`business_content_directions`, `business_content_categories`,
`business_content_admissions`, `business_content_admission_audit`,
`business_runtime_flags`, RPC управления, резолвер наследования и выборку
кандидатов. Флаг `manual_content_gate` записан как `false`: пока он выключен,
`resolve_business_track_eligibility` оставляет нынешний правовой результат и
запреты `business_track_eligibility_reviews`. После включения функция дополнительно
требует положительного ручного итога альбома по категории заведения (явный альбом
важнее артиста, непроверенное исключено), а следующая миграция
`20270201120000_business_track_sound_reviews.sql` добавляет в ту же функцию
требование звука «Допущен». Анализатор и паспорт допуск не открывают.
Ни одного допуска для существующего контента миграция не создаёт. Поля, связи,
права доступа, правила наследования и проверка описаны в
`docs/business/manual-content-admissions.md`. Обе миграции к рабочим базам
не применяются.

## Освобождение тем «Осень звучит» (2a3f80bf, подготовлено, не применено)

Миграция `20270203120000_seo_sprint_general_release.sql` добавляет nullable
`seo_sprint_queries.released_to_general_at`. Версия стоит после
`20270202120000_business_artist_sound_auto.sql`, чтобы не делить timestamp.
NULL сохраняет прежнее поведение.
Отметка снимает операционные ограничения спринта, сохраняя строку членства,
название, группу, пул и дату включения. Архив показывает отметку общей базы;
последующие брони и продукты такой темы не считаются результатами спринта.
Брони, права авторов, продукты и строки `seo_queries` не изменяются.

Данные не переносятся миграцией. Read-only аудит и отдельный транзакционный
apply: `scripts/audio-sprint-general-release.mjs`. Скрипт применяет только
категорию `free`, повторно классифицируя данные под блокировками таблиц.
Истёкшие и исторически снятые брони, авторские предложения, любые продуктовые
связи и темы без завершённого анализа остаются для решения владельца. Автоматического одобрения
анализа нет. Единственный каталог остаётся `seo_queries` с уникальным
`normalized_query`. До публикации нового кода требуется отдельно согласованное
применение схемы. Инструкции и ограничения: `docs/ai-company/task-2a3f80bf.md`.

### Ogg source uploads (owner request 29.10.2026)

Forward migration: `20270209120000_ogg_audio_upload.sql`, after the latest
existing migration `20270208130000_music_analyzer_queue_guards.sql`.
It has been prepared in the repository, not applied to a database.

- Idempotently append canonical `audio/ogg` to non-NULL bucket MIME arrays for
  `practice-audio`, `studio-draft-assets`, `music-masters`, `music-analyzer-runs`.
  Existing MIME values, privacy and size limits remain intact (product, Studio
  and music master source limits are 300 MiB).
- Replace normalize job format/path CHECKs with the existing M4A/AAC/WAV values
  plus `ogg`. Replace the same-signature enqueue function with its existing
  locking/supersession/cleanup implementation plus the Ogg format gate.
  Execution remains service_role-only.
- Extend `music_analyzer_runs_mime_check` with `audio/ogg`, preserving all four
  existing values. Verified music masters reach the analyzer's existing
  ffmpeg-to-PCM decoding path. Studio asset/source and music asset tables do
  not have a MIME enumeration or WAV-only storage path CHECK to widen.

Filename aliases `.oga` and `.opus` become `.ogg` in source storage. Browser
MIME aliases, including `video/ogg`, become `audio/ogg`. Actual Ogg media must
have a positive duration, no video streams, and only Opus/Vorbis audio streams;
FLAC-in-Ogg is rejected. Ordinary products are delivered through their existing
normalize worker as MP3 at `audio_items.audio_path`. Music uses its existing
master/transcode/stream activation pipeline and MP3 delivery.

The migration plan expectation lists and normalize SQL contract checks cover
this forward migration. Application requires the migration and updated workers
before accepting these uploads. No production operation was performed.

## Business player listening history retention (f381f92b)

New forward-only migration `20270215120000_business_player_history_retention.sql`
builds `business_player_listening_history_retention_idx (last_confirmed_at, id)`
with `CREATE INDEX CONCURRENTLY IF NOT EXISTS` before its function transaction.
The official runner uses psql stdin without an outer transaction
(`deploy/scripts/lib/self-hosted-db.sh:138`); the migration file set is unchanged.
Before retrying a failed concurrent build, manually verify `pg_index.indisvalid`,
`indisready` and the index definition; invalid/mismatched indexes need separately
approved repair (see the policy document). The migration uses CREATE OR REPLACE
FUNCTION and repeats REVOKE/GRANT on reapply for the service-role-only RPC `cleanup_business_player_listening_history(boolean,
boolean, integer, integer, integer)`. The final parameter `p_retention_days` defaults
to 400 and is validated in SQL as non-NULL, 30–3650. The runner uses named
`BUSINESS_PLAYER_RETENTION_DEFAULT_DAYS = 400`, optionally overridden by validated
integer `BUSINESS_PLAYER_RETENTION_DAYS` (30–3650; invalid values fail before RPC).
Defaults disable execution and deletion. An enabled
dry-run counts candidates; explicitly enabled deletion is limited to 500 rows
per batch and 20 batches per call, strictly older than the configured period
(exact days × 24 hours) by last confirmation. Both flags must explicitly be true.
No heartbeat or playback-state writes, scheduling or deletion on migration apply.
**Owner decision 2026-11-03: 400 days, only `last_confirmed_at < cutoff`, batched,
no archive, heartbeats/playback state untouched. Deletion stays disabled; enabling
it, applying the migration and scheduling need Sergey's separate OK.**
Rollback (manual, not a migration):
`supabase/rollbacks/20270215120000_business_player_history_retention.rollback.sql`.
Read-only dry-run count: `docs/business/player-retention-dry-run.sql`.
See [policy, controls and local EXPLAIN evidence](business/player-retention.md).
Applied only to isolated synthetic test clusters (local/CI), never to a real database.

### Business offer editions (Stage 1C)

NEEDS MIGRATION/RLS: `20270218120000_business_offer_editions.sql` is prepared, not
applied by this task (Sergey's Human Gate, rollback SQL in the file header). Additive:
`business_offer_editions` (published editions of the договор-оферта, seed
`offer-v1-2026-11-04`) and `business_offer_edition_acceptances` (one row per owner
account and edition, source `guest_start` or `cabinet`), both RLS on and service_role
only. Functions: `record_business_offer_edition_acceptance` (service_role only, used by
the gift start), `accept_business_offer_edition` (authenticated owner, support mode
forbidden) and `business_offer_edition_acceptances_for_caller`. Accepting also inserts
the annex 1 (`b2b-terms`) row into `business_offer_acceptances` when missing, so
`create_business_subscription_order` is unchanged. Smoke:
`supabase/tests/business_offer_editions_smoke.sql`.

### Author application revision («Отправить на доработку»)

NEEDS MIGRATION/RLS: `20270219120000_author_application_revision.sql` is prepared, not
applied by this task (Sergey's Human Gate). Additive, no data changes:
`author_applications.revision_fields text[] NULL` (fields the reviewer asks to fix,
CHECK on the seven known keys: `display_name` (project name), `direction`, `about`,
`contact_email`, `contact_details`, `readiness`, `school`), BEFORE UPDATE trigger
`author_applications_guard_revision_fields` (only platform staff or a no-JWT caller may
change the column) and AFTER UPDATE OF status trigger
`author_applications_log_resubmission` (SECURITY DEFINER, no client EXECUTE) that writes
a `needs_changes → submitted` row to `author_application_status_events` with the
applicant as `changed_by`. The button itself reuses the existing
`take_author_application_in_review` and `request_author_application_changes` RPCs, so
it works before the migration is applied: until then the field list is not saved and
the resubmission is not written to history (the admin list still marks it
«После доработки» from the kept team comment). Smoke:
`supabase/tests/author_application_revision_smoke.sql`. Rollback (manual, not a
migration): `supabase/rollbacks/20270219120000_author_application_revision.rollback.sql`.

### Business profile personalization (biz-profile-edit)

NEEDS MIGRATION/RLS: `20270216120000_business_profile_organization.sql` is prepared,
not applied by this task. It adds only `rename_business_organization(uuid, text)`:
SECURITY DEFINER with fixed search_path, auth.uid(), existing
`is_business_organization_owner`, support-mode guard, explicit authenticated EXECUTE.
Existing SELECT policy `Business members can read own organizations` and absence of
an authenticated table UPDATE grant remain unchanged. Managers cannot rename an org.
No new tables or columns, no change to auth policies.

`src/app/business-app/profile/actions.ts:saveBusinessProfile` uses the existing
Supabase Auth updateUser API for `auth.users.raw_user_meta_data.first_name` and the
new RPC for `public.business_organizations.name`. Both client and server trim and
validate: owner name up to 80 Unicode code points, organization up to 120; angle
brackets and Unicode control/format characters are rejected. Empty owner name is
stored as an explicit empty string, suppressing full-name/email fallback in greetings.
Empty organization is stored as `Моя кофейня` to preserve the NOT NULL/nonempty
contract; that default is only a placeholder in the profile input. No display changes
elsewhere. Organization and Auth writes are separate transactions: organization is
saved first; an Auth failure reports the possible partial save and allows retry.
The client calls router.refresh() to update the layout domain provider and greetings
without remounting the persistent player. Venue name editing stays at `/preferences`.

The profile subscription block reuses useBusinessHomePay, businessGiftPriceNote and
existing checkout/return URL. Its counter compares calendar dates in the venue zone
(ceil, with Moscow fallback for invalid legacy zones), never elapsed 24-hour periods.
An expired instant is ended, even on the same calendar date. Future end dates on today's
calendar date show the last-day copy. Existing activation in
`20270205130000_business_subscription_payment.sql`, lines 670–688, uses the latest
of payment confirmation, gift end and paid_until, then adds 30 days. No payment,
price, gift duration or webhook behavior is changed.

Continuation: review/apply the new migration separately, then verify saving, greetings,
terms gating and uninterrupted audio with an authorized test account in a browser.

### Coffee test-account reset («Тестовый аккаунт кофейни»)

NEEDS MIGRATION/RLS: `20270221120000_business_test_account_reset.sql` is prepared, not
applied (hand-apply after backup is Sergey's gate). Adds
`business_test_account_allowlist` (sha256 email hash only, no clear-text address,
inserted on prod by hand) and `business_test_account_resets` (archive: counts and JSON
copies of every removed row). Functions, service_role only:
`business_test_accounts_for_owner(actor)` (masked address + live counts) and
`reset_business_test_account(actor, target, device_hashes, meter_network_hash,
start_network_hash)`. The reset requires `is_platform_owner(actor)`, an allowlisted,
non-anonymous, non-staff target and no shared venue. It closes the venue (status
`closed`/`retired`, revokes tablet sessions), archives and removes memberships, guest
starts, trial activity days, the gift (`access_grants`, identities, events), the
`access_paid_periods` summary, offer acceptances and workspace playback, clears the
30-minute guest meter of the pressing device and its current network, and marks the
account's business analytics events `is_test`. Orders, payments and
`business_subscription_periods` are never touched. Audit: `admin_operation_log`
operation `coffee_test_account_reset` (email hash + counts only). Smoke:
`supabase/tests/business_test_account_reset_smoke.sql`. Rollback SQL is in the
migration header.

### P1-7: venue command acknowledgement after apply

Prepared, not applied: `20270224120000_business_point_commands_ack_after_apply.sql`.
Adds nullable `claimed_at timestamptz`, `claimed_by uuid` (FK to point sessions,
ON DELETE RESTRICT), and `claim_id uuid` to `business_point_commands`.
Claim acquires the oldest pending command with a 30-second lease and a fresh UUID;
location transaction advisory lock + row lock serialize claimers. Active leases
are hidden from list/claim, including tabs sharing a session. Unacknowledged
expired leases are reclaimable until the command expires (two minutes).
Only the four-argument ack RPC checks the owning session + current claim UUID and
sets `acked_at`/`applied` after the device applied it. Legacy three-argument ack is
removed. RPC grants stay explicit for anon/authenticated/service_role; PUBLIC is
revoked. Direct authenticated INSERT is revoked to prevent forged acknowledgement
fields; the owner uses the existing checked SECURITY DEFINER enqueue RPC. Owner
SELECT and RLS stay in place; no owner UPDATE permission is introduced.
Rollback SQL in the migration comments restores the previous functions/grants and
removes the added columns, preserving command rows. Stop polling/roll back the
client first; rollback also restores the known early-ack bug. Old incorrectly
acknowledged rows are not replayed. See `business-point-commands.md` for client
failure handling, at-least-once delivery and the independent atmosphere poll.

## Пилот трёх физических точек (84e4bc65, подготовлено, не применено)

`20270226120000_business_pilot_three_locations.sql` добавляет nullable
`business_organizations.pilot_location_limit` (пилотное значение только 3).
Слоты – существующие `business_locations` в порядке `created_at, id`; незанятый
слот виртуальный, без Zone, Player, триала и оплаты. Активация owner-only через
`activate_business_pilot_location`, блокировку строки организации и существующий
инициализатор контекста прав. Повтор идемпотентен; закрытые точки тоже занимают
слот. Триггер ограничивает новые вставки в пилотную организацию тремя Location.
Автоматического включения организаций нет.

`business_location_subscription_bindings` связывает существующий
`business_subscription_periods.order_id` ровно с одной Location. RLS включён,
клиентские SELECT/запись закрыты, привязка service-only; проверяются владелец,
`opens_access` и сумма 79900. Перенос привязки UPDATE запрещён. Эта таблица сохранена как история подготовки и не участвует в живом checkout
или расчёте доступа после `20270226140000`.

`20270226130000_business_point_playback_attribution.sql` выделяет существующий
алгоритм A3 в приватную `apply_business_player_usage_sample`; старый credential RPC
и новый `apply_business_point_usage_sample` используют один алгоритм и прежние
`playback_usage_contexts/facts`. Сеанс точки определяет Player, assignment и Location,
права проверяются resolver-ом. Медиавремя и seq приходят от audio, атрибуция и время
сервера – из БД. Отчёт heartbeat/live-state отклоняет изменённый assignment.
Списание, royalties и новый ledger не добавлены.

`20270226140000_business_shared_venue_renewal.sql` добавляет service-only
`business_subscription_order_scopes`: один заказ, организация, неизменяемый список
активных Location. Checkout вычисляет 79900 × количество (1–3); допустимы только
79900/159800/239700. Fulfilment сверяет платёж со снимком, один раз создаёт период
на 30 дней, учитывая существующий общий конец периода и подарка. Повторный webhook
возвращает существующий период. Test-платежи не открывают доступ. Доступ Location
требует включения в оплаченный снимок; новая точка после оплаты не наследует срок.
Если есть действующий период и неоплаченная новая точка, новый checkout закрыт до
продления: пропорциональная доплата не реализована. Общий подарок владельца не
перезапускается при активации дополнительных Location.
Opt-in требует отдельного Human Gate после независимого ревью и staging-проверок.
Single-user PG fixture не доказывает HTTP/RLS или конкурентную активацию.
Факт применения на сервере этой документацией не подтверждается.
Приложение читает pilot_location_limit отдельно от основных данных; отсутствие
колонки, NULL или ошибка чтения оставляют прежний single-venue путь.
Проверка включения не допускает организацию с более чем тремя существующими
Location. Триггер `business_pilot_order_guard` также закрывает выдачу старого
account-level pending business_subscription через прямой RPC/другие серверные пути;
старые оплаченные заказы не переписываются.

## Места под точки для всех организаций (подготовлено, не применено)

`20270227120000_business_venue_slots_systemic.sql` убирает пилотный opt-in: правило
одинаково для каждой организации. Сначала одна Location; владелец сам нажимает
«Добавить» и подключает следующую по порядку, до общего лимита. Лимит хранится в одной
строке `business_venue_slot_settings.default_limit` (сейчас 3, допустимо 1–10). Поднять
до 5 или 10 для всех – один `UPDATE` этой строки, без пересборки кода и без настройки
клиентов. Необязательный `business_organizations.venue_slot_limit_override` может только
поднять лимит одной организации; у обычных клиентов он NULL. `pilot_location_limit`
больше не читается. Эффективный лимит – `business_venue_slot_limit_internal`
(service-only) и `business_venue_slot_limit` (authenticated, только член организации).
Триггер вставки Location применяет тот же лимит ко всем путям; понижение лимита
не удаляет существующие точки. Деньги без изменений: 79900 × активные Location,
пустые и закрытые места не оплачиваются, общий 30-дневный период, подарок один на
владельца, доплаты в текущем периоде нет. Checkout делает снимок для любой организации
с активной Location. `business_venue_paid_until` (service-only) даёт оплаченный конец
для одной Location: снимки, где она есть, плюс заказ 79900 без снимка (оплачен до этой
миграции) – только для первой Location организации. Fulfilment считает общий конец
периода как максимум из прежних периодов владельца и снимков организации.
Приложение читает лимит через RPC; ошибка или старая схема оставляют прежний
кабинет с одной точкой. Организация с одной Location сохраняет прежний путь доступа.

### PR-C: ручные паспорта закрытого каталога Бизнеса (39a7ef48)

Миграция `20270311120000_business_track_passports.sql` добавляет
`business_track_passports`: один паспорт на `audio_items.id`, с родительским
`practice_id`. Черновик допускает незаполненные доказательства. Допуск требует
кода AL-T-, инструмента, тарифа, даты и ссылки генерации, сохранённых условий,
явного вклада человека (с описанием для `human`), SHA-256 исходника, мастера,
аудиоотпечатка и описи доказательств, дат проверок Shazam/AcoustID и отсутствия
публикаций. Оба сервиса поиска совпадений должны дать `not_found`.
Доказательства не заполняются автоматически.

Отдельные `stored_master_asset_id`, `stored_master_sha256` и
`stored_master_sha256_verified_at` фиксирует только service-only RPC
`record_business_master_hash` после серверного потокового чтения приватного
мастера администратором. `music_audio_assets.content_sha256` хранит
транспортную контрольную сумму для provider-copy/cutover, но не заменяет
паспортную фиксацию: здесь переиспользуются ID, `audio_item_id`, роль и
проверенное состояние файла.
Пользовательский `master_sha256` обязан совпасть с вычисленным хешем текущего
`desired_music_master_asset_id`. Замена пути/мастера/delivery сбрасывает допуск
и серверную проверку. Отозванный паспорт не редактируется до новой версии аудио.

RLS включён; клиентских политик и прямых клиентских прав нет. Чтение списка
проходит через серверную проверку `admin_panel.access` и service role. RPC
`admin_upsert_business_track_passport`, `admin_approve_business_track_passport`,
`admin_revoke_business_track_passport` проверяют ту же административную
привилегию; сохранение разрешено только для черновика. Поля серверной проверки
и одобрения не принимаются из формы. `admin_create_business_album` дополнительно
проверяет членство владельца/редактора выбранного автора, как существующая
загрузка музыки; создаёт `music/release`, `draft`, `business_only=true`,
`selected_users`, `is_catalog_listed=false` атомарно.

Страница `/admin/business-catalog` использует существующий музыкальный редактор
для загрузки мастеров. Создание, публикация, паспорт, подтверждение прав,
направления для заведений и проверка качества звука остаются отдельными ручными
действиями. API генерации, мастеринг и внешняя дистрибуция не добавлены.

В четырёх последних SQL-функциях кандидатов/звуковой очереди изменён только
предикат видимости: закрытые альбомы/треки с действующим approved-паспортом
могут пройти прежние проверки направления, публикации и качества. Обычный пул
сравнивается до/после миграции в изолированном тесте. `publish_audio_product`
явно сохраняет закрытую видимость. Письмо о публикации и scheduled publish outbox
для закрытых строк пропускаются; аудит модерации сохраняется. Поисковые
уведомления используют уже существующий helper PR-B с переданным флагом.

Общая функция допуска `resolve_business_track_eligibility` переопределена: для
трека закрытого альбома (`practice_is_business_only`) без действующего
approved-паспорта она сразу возвращает `INELIGIBLE` с кодом
`BUSINESS_TRACK_PASSPORT_REQUIRED`. Для обычных треков результат не меняется
(сравнение до/после в изолированном тесте). Через этот resolver проходят
подписание аудио в зале, явные допуски и программы, поэтому старые допуски и уже
загруженный manifest не обходят паспорт. `sign.server.ts`, очередь и логика
игрока не изменены.

Обложки и изображения закрытых альбомов временно запрещены. Бакет обложек
`practice-covers` публичный, приватного хранилища обложек пока нет. Поэтому:
- маршруты загрузки обложки альбома, обложки трека, нового слайда галереи и
  замены слайда (`/api/author/products/[id]/cover`, `.../audio/[audioId]/cover`,
  `.../gallery`, `.../gallery/[slideId]`) отвечают 409
  `business_only_cover_upload_blocked` до любой записи в storage;
- триггеры `guard_business_only_practice_cover`, `guard_business_only_track_cover`,
  `guard_business_only_gallery_image` (функция
  `guard_business_only_public_images`) запрещают для закрытых альбомов
  непустые `cover_url`/`cover_image` у `practices` и `audio_items` и новые или
  заменённые изображения в `publication_gallery_slides` – для всех ролей,
  включая service role. Очистка обложки и удаление слайда разрешены;
- триггер на `storage.objects` не добавлен: схема принадлежит Supabase, а
  загрузка идёт service role. Защита storage – проверка в маршрутах до загрузки.
Форма автора для закрытого альбома не показывает загрузку обложки альбома,
обложки трека и галереи, если изображения ещё нет; существующие изображения
остаются видимыми, чтобы их можно было удалить. Миграция PR-C выполняется с
`SET LOCAL lock_timeout = '5s'`, как PR-A.
Снять запрет можно только вместе с приватным хранилищем обложек и подписанными
ссылками для зала (отдельная задача и миграция).

Откат: `supabase/rollback/20270311120000_business_track_passports.down.sql`.
Он восстанавливает восемь прежних функций (`resolve_business_track_eligibility`,
`business_content_candidate_albums`, `business_sound_track_allowed`,
`admin_business_sound_queue`, `admin_review_business_track_sound`,
`log_practice_moderation_event`, `claim_due_scheduled_practice_publications`,
`publish_audio_product`), удаляет триггеры запрета обложек и таблицу/RPC паспорта.
Порядок отката стека: 1) код (UI и маршруты PR-C, затем PR-B); 2) откат PR-C;
3) откат PR-A. Перед откатом PR-C обязателен экспорт `business_track_passports`
(например, `COPY (SELECT * FROM public.business_track_passports) TO STDOUT
WITH CSV HEADER` под админской ролью) – данные паспортов при откате удаляются.
Изолированный тест выполняет up/down, production не затрагивается. Место
неизменяемого архива доказательств пока не определено; эта миграция хранит
только ссылки на условия и хеш описи.

### PR-D: закрытые обложки альбомов «только Бизнес» (39a7ef48)

Миграция `20270312120000_business_only_private_covers.sql` (с `SET LOCAL
lock_timeout = '5s'`) снимает запрет PR-C на обложки закрытых альбомов: у каждого
закрытого альбома своя обложка, но только в закрытом хранилище.

- Бакет `business-private-covers`: `public = false`, лимит 10 МБ, WebP/JPEG/PNG.
  Разрешающих политик нет; RESTRICTIVE-ограждения
  `business_private_covers_{read,insert,update,delete}_fence` запрещают anon и
  authenticated любые операции с бакетом даже при старых широких политиках
  `storage.objects`. Читает и пишет только сервер (service role).
- В `practices.cover_url` и `audio_items.cover_url` хранится ссылка, а не URL:
  `business-private-cover:practices/<альбом>/variants/<версия>/<файл>` и
  `business-private-cover:practices/<альбом>/track-covers/<трек>/variants/<версия>/<файл>`.
  `cover_image` (манифест публичных вариантов) у закрытых альбомов всегда NULL.
- `guard_business_only_public_images` переопределена: для закрытого альбома и
  его треков допустима только ссылка этого же альбома/трека
  (`business_private_cover_ref_ok`, только service_role), иначе
  `business_only_cover_must_be_private`. Ссылка на обычном альбоме –
  `private_cover_requires_business_only`. Проверка срабатывает и при
  назначении режима «только Бизнес» черновику с публичной обложкой. Галерея
  закрытых альбомов по-прежнему запрещена (`business_only_cover_upload_blocked`).
- `assert_practice_moderation_ready` v9 = v8 плюс одно правило: закрытому
  альбому нужна закрытая ссылка (`business_only_cover_not_private`), обычному
  она запрещена (`private_cover_on_public_product`). Поэтому
  `publish_audio_product` публикует закрытый альбом с закрытой обложкой;
  без обложки публикации нет. Обычные альбомы проверяются как раньше.

Приложение. Маршруты загрузки обложки альбома и трека для закрытого альбома
пишут файлы только в закрытый бакет, ссылку – в колонку, без пинга IndexNow.
Все публичные рендеры (`buildCoverDisplayUrl`, `resolveProductCoverUrl`,
`buildCoverDisplayUrlFromManifest`, `cabinetAlbumCoverUrl`) превращают ссылку в
«нет обложки», поэтому ссылка не попадает на страницы, в OG, sitemap и каталог
(сами закрытые альбомы там и так скрыты PR-A/PR-B). Плеер зала и владельца
получает для трека закрытого альбома адрес без токена
`/api/business/workspace/cover?space=…&track=…`. Маршрут повторяет проверки
подписи аудио (`loadWorkspaceActor`, открытый плеер, трек в разрешённом
каталоге этой сессии) и отвечает 302 на подписанную ссылку на 120 секунд
(`Cache-Control: private, max-age=60`); иначе 404. Поведение плеера, дневные
части и кнопка энергии не менялись – меняется только источник обложки.
Редакторы альбома видят превью через
`/api/author/products/[id]/cover/private-preview` (тот же доступ, что и к
редактированию, подписанная ссылка на 120 секунд, `no-store`).

Откат: `supabase/rollback/20270312120000_business_only_private_covers.down.sql`.
Порядок: 1) код PR-D; 2) экспорт ссылок (`SELECT id, cover_url … LIKE
'business-private-cover:%'` для `practices` и `audio_items`) и файлов бакета через
Storage API; 3) откат PR-D – возвращает v8 проверки готовности и guard PR-C,
очищает ссылки, удаляет `business_private_cover_ref_ok`; бакет и ограждения
удаляются, только если бакет пуст, иначе остаются (файлы остаются закрытыми);
4) затем, при необходимости, откаты PR-C и PR-A. После отката закрытые альбомы
снова без обложек и не публикуются.

### Автоматическая проверка Shazam для паспортов закрытых альбомов (t1485u)

Миграция `20270313120000_business_passport_shazam_checks.sql` (с `SET LOCAL
lock_timeout = '5s'`) только добавляет объекты, существующие таблицы не меняются.
Из RPC паспортов заменён только `admin_approve_business_track_passport` – то же тело
плюс проверка очереди Shazam (откат возвращает исходное тело).

- Таблица `business_passport_shazam_checks` – очередь и журнал проверок:
  трек, мастер, причина (`master_verified` | `autofill`), статус (`pending`,
  `running`, `no_match`, `match`, `error`, `skipped`), попытки, `segments`
  (смещения, время, совпадение, название, исполнитель, перекос), версия
  библиотеки, ошибка, `passport_written`, `passport_checked_at` (точное значение
  `shazam_checked_at`, записанное задачей: метка автоматического «совпадений нет»;
  ручное значение такой метки не имеет). RLS включён, клиентских прав нет,
  service role только читает; пишут только RPC ниже.
- `enqueue_business_shazam_check(трек, причина)` ставит задачу для текущего
  проверенного мастера трека закрытого альбома (одна активная на трек).
  Вызывается триггерами при проверке мастера (`music_audio_assets.lifecycle_state`
  → `verified`, смена `audio_items.desired_music_master_asset_id`; ошибки
  глушатся с WARNING, загрузку мастера очередь не ломает) и кнопкой «Заполнить
  автоматически». Повторное нажатие не перепроверяет мастер, у которого уже есть
  итог (`match` или `no_match`, отражённый в паспорте).
- `claim_business_shazam_check(worker)` – одна задача, `SKIP LOCKED`, задачи
  упавшего воркера возвращаются, если аренду не продлевали 30 минут.
- `heartbeat_business_shazam_check(задача, worker)` – воркер продлевает аренду
  (`locked_at`) перед скачиванием и перед каждым запросом в Shazam (самый долгий
  шаг – около 13 минут, вдвое меньше окна). `false` – задачу забрал другой воркер,
  старый её бросает без записи итога.
- `complete_business_shazam_check(...)` записывает итог. Только при `no_match`
  ровно с тремя чистыми отрывками, том же мастере и черновике паспорта пишет
  `shazam_result = 'not_found'` и `shazam_checked_at`. Ручной `match` в паспорте
  не перезаписывается. Совпадение ничего не пишет в паспорт, а в той же транзакции снимает из черновика
  любое «совпадений нет» (ручное или автоматическое) вместе с датой. Совпадение по
  мастеру, который уже заменён, не записывается (`skipped`, `master_replaced`, новая
  задача для текущего мастера). Допуск
  (`status = 'approved'`) воркер не выполняет никогда.
- Смена мастера (`desired_music_master_asset_id`): триггер
  `reset_business_passport_shazam_on_master_change` (срабатывает после
  `reset_business_passport_on_audio_change`) очищает автоматическое «совпадений
  нет» прежнего мастера. Ручное значение не трогается.
- `admin_approve_business_track_passport` («Допустить» и «Допустить все готовые»)
  дополнительно отказывает: `passport_shazam_pending` – по треку есть задача в
  очереди или в работе; `passport_shazam_match` – последняя итоговая проверка
  (`match` или `no_match`) текущего мастера нашла совпадение, а в паспорте нет
  ручного «совпадений нет» (автоматическое значение решением не считается; более
  поздняя проверка с `error` или `skipped` совпадение не скрывает). Даты, введённые
  вручную, не сравниваются: совпадение при записи само снимает любое «совпадений
  нет», поэтому ручное значение после этого могло появиться только после совпадения.
  Админка показывает то же самое по тем же данным (запросы по каждому треку); `passport_shazam_stale` –
  автоматическое «совпадений нет» записано для другого мастера. Сообщения в
  админке на русском.
- Форма паспорта сохраняет только изменённые поля, поэтому результат Shazam,
  записанный воркером после открытия формы, не стирается.

Воркер: PM2 `audiolad-business-shazam-worker`
(`scripts/run-business-shazam-worker.mts`), shazamio в отдельном venv
`/var/lib/audiolad/business-shazam/.venv` (`deploy/scripts/setup-business-shazam-venv.sh`).
Три отрывка по 15 секунд (0:30, середина, конец − 30 с), не меньше 5 секунд между
запросами, экспоненциальная пауза при 429, `max_skew = 1e-3`; аудио удаляется
после задачи. Откат: `supabase/rollback/20270313120000_business_passport_shazam_checks.down.sql`
(сначала `pm2 delete audiolad-business-shazam-worker`, затем код, затем файл).
Уже записанные поля Shazam в паспортах остаются.

## Персональные подборки Кофейни (73b4869d)

Миграция `20270402120000_business_personal_collections.sql` подготовлена, в production в этой задаче не применялась.

- `business_personal_collections`: название, SHA-256 случайного секрета ссылки, создатель, даты создания и отзыва.
- `business_personal_collection_items`: ссылки на существующие `audio_items`, уникальный порядковый номер внутри подборки. Аудиофайлы и delivery assets не копируются.
- `business_personal_collection_accounts`: проверенный Auth user id и выбранная подборка; сохраняется при повышении anonymous account.
- `business_personal_collection_locations`: одно назначение подборки на `business_locations.id`. Триггер аккаунта заполняет пустые назначения принадлежащих владельцу заведений cafe; триггер нового заведения наследует последнюю активную подборку. Другое назначение не перезаписывается.
- `business_personal_collection_location_tracks(uuid)`: service-only RPC проверяет текущее владение заведением, направление cafe, привязку аккаунта, отзыв и живые допуски записей. Загрузчик каталога пересекает результат с обычным eligibility-пулом. Пустой/отозванный выбор возвращает обычный каталог, ошибка чтения закрывает выдачу.
- RLS включён, прямой доступ `anon`/`authenticated` запрещён. Доступ выдаёт только сервер после проверки секрета или сохранённой привязки аккаунта.
- `business_personal_collection_tracks(uuid)`: service-only выборка допущенных записей, с повторной проверкой паспорта, качества/направления и блокировок прав. `NULL` используется только административным загрузчиком кандидатов.
- `create_business_personal_collection(...)`: service-only атомарное создание со снимком выбранных идентификаторов, от 1 до 500 треков; права администратора проверяет server action.
- Коммерческие grants, тарифы, оплата и периоды доступа не изменяются. Права для воспроизведения в заведении по-прежнему проверяет существующий кабинет.
- Откат: `supabase/rollbacks/20270402120000_business_personal_collections.rollback.sql`. Сначала вернуть прежний код, затем отключить два новых триггера и запретить service-role доступ к новым объектам. Данные сохраняются, `DROP`/`DELETE` не используются. Для применения миграции требуется отдельное согласие Сергея; timestamp не пересекается с #1306.

## Перенос музыкальных альбомов между проектами

Миграция `20270408120000_author_transfer_music_album.sql` добавляет
`transfer_author_music_album(practice_id, source_author_id, target_author_id)`.
Владелец обоих проектов может перенести черновик, опубликованный или снятый
с публикации музыкальный альбом. Операция проверяет статус проектов и
коммерческий доступ назначения, когда он требуется. Закрытые альбомы Бизнеса
и альбомы на модерации исключены. Прямое изменение проекта музыкального
альбома от имени клиента блокирует триггер.

В одной транзакции меняется `practices.author_id`, переносятся связанные
бронирования поисковых запросов и сохраняется прежний публичный адрес, если
альбом уже публиковался. Идентификаторы альбома и треков, состояние публикации
и даты сохраняются. Таблица `practice_project_redirects` разрешает чтение
только при доступе к текущему альбому по RLS. Страницы альбома и прослушивания
используют текущий адрес, поэтому обратный перенос не создаёт цепочку.

Миграция `20270409120000_support_transfer_music_album.sql` добавляет
`transfer_author_music_album_with_support_proof`. Она проверяет действующую
сессию поддержки для исходного проекта и применяет те же требования к
владению проектами от лица автора. Перенос, запись в журнале поддержки и
переключение сессии на проект назначения происходят в одной транзакции.
