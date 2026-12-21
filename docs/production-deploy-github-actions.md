# Ручной production-деплой через GitHub Actions

Этот документ описывает **однократный** серверный bootstrap и ручной
workflow `Production Deploy`. Слияние этого файла в `main` **не деплоит**
production и **не устанавливает** wrapper на сервер.

Канонический путь деплоя не меняется. Actions только запускает уже
существующий launcher.

Узкий вызов `deploy(commit_sha)` для AI Company — отдельный workflow
`Deployment Bridge` (`.github/workflows/deployment-bridge.yml`,
`docs/deployment-bridge.md`). Он не добавляет режимы в этот workflow и
не заменяет ручной `confirm=DEPLOY`.

## Архитектура

```text
GitHub Actions (workflow_dispatch, environment: production)
  -> системный ssh (github-hosted runner)
  -> пользователь deploy (SSH, без root-shell)
  -> sudo -n /usr/local/sbin/audiolad-deploy <40-char-sha>
  -> root-owned wrapper (копия deploy/scripts/github-actions-deploy-wrapper.sh)
  -> git show <sha>:deploy/scripts/run-from-target-sha.sh | bash -s -- <sha>
  -> pinned deploy.sh этого SHA
       fetch origin/main, ancestry, flock /run/audiolad-deploy.lock,
       git archive + npm ci + lint + build,
       DB preflight/apply,
       standby readiness + smoke-test.sh,
       cutover current/previous + nginx,
       public smoke + health-watch
```

Пользователь `deploy` **не запускает** `deploy.sh` сам: release-каталоги,
PM2 и lock сегодня работают от запускающего пользователя (staff one-liner
идёт через `sudo` и фактически от root). Поэтому SSH-пользователь вызывает
только root-owned wrapper.

`GIT_WORKDIR` в wrapper жёстко `/var/www/audiolad-clean`.
`DEPLOY_ROOT` жёстко `/var/www/audiolad-deploy`.
`AUDIOLAD_DEPLOY_OVERRIDE` wrapper снимает (`unset`); Actions его не
выставляет и не делает `SendEnv`. SSH-переменные сессии (`SSH_CLIENT` и
др.) wrapper тоже снимает — в `deploy.sh` они не пробрасываются.
До `git show` целевого `run-from-target-sha.sh` wrapper проверяет, что
SHA — commit и предок свежего `origin/main`. Иначе выход без чтения
скриптов из orphan/PR commit. Override-флаг не используется.
Workflow резолвит SHA через fetch только объектов origin/main, без
working-tree checkout, поэтому legacy gitlink `audiolad` не может сломать launcher.

Файл `deploy/scripts/github-actions-deploy-wrapper.sh` в репозитории —
только **шаблон**. Пока bootstrap его не скопировал в
`/usr/local/sbin/audiolad-deploy`, workflow упадёт на `sudo`.
Wrapper ставит `set -euo pipefail`, как staff one-liner в
`docs/production-deployment.md`.
Прецедент root-owned wrapper на этом сервере:
`/usr/local/sbin/audiolad-maintenance.sh` (`deploy/docs/MAINTENANCE.md`).
Тот же стиль установки: `install` в `/usr/local/sbin`, owner root, mode 0755.

Smoke деплоя (не менять и не расширять в этом PR):

```text
deploy/scripts/smoke-test.sh  ->  scripts/production-smoke-http.mjs
```

Файла `deploy/scripts/production-smoke-http.mjs` нет. Playwright smoke
не добавлять. `topics_catalog_counts` **нет** в текущем smoke на `main`;
не добавлять и не чинить последний неуспешный деплой. Падение текущего
HTTP-smoke до cutover по-прежнему оставляет production на предыдущем
релизе (`cleanup_failed_candidate`). Workflow этот предохранитель не обходит.

## GitHub Environment `production`

Environment с именем **`production`** нужно создать вручную в GitHub UI
(Settings → Environments → New environment). Workflow ссылается на него,
чтобы секреты жили как environment secrets, а не как обычные repository
secrets.

Секреты environment `production`:

| Секрет | Назначение |
|--------|------------|
| `PRODUCTION_SSH_HOST` | Хост SSH. В репозитории уже задокументирован Timeweb VPS `72.56.232.160` (`docs/RUNBOOK.md`, `docs/operations/production-process-policy.md`, `AGENTS.md`). |
| `PRODUCTION_SSH_PORT` | Порт SSH. Обычно `22`; в workflow секрета обязателен, без скрытого fallback. |
| `PRODUCTION_SSH_USER` | Пользователь `deploy` после bootstrap. |
| `PRODUCTION_SSH_PRIVATE_KEY` | Полный OpenSSH private key dedicated-пары (включая строки `BEGIN`/`END`). Не ключ root. Не коммитить. Как получить — раздел B. |
| `PRODUCTION_SSH_KNOWN_HOSTS` | Строка known_hosts для `72.56.232.160`, сверенная с `/etc/ssh/ssh_host_ed25519_key.pub` на production. Раздел B. |

Права workflow: только `contents: read`. Третьих SSH marketplace-action нет:
используется системный `ssh` на `ubuntu-latest`.

## Как запустить

### Production deploy (`confirm=DEPLOY`)

1. Actions → **Production Deploy** → **Run workflow**.
2. Branch: **`main`** (обязательно — environment `production` не отдаёт секреты PR-веткам).
3. `commit_sha` — пусто (тогда tip свежего `origin/main`) либо
   полный 40-символьный lowercase hex SHA, который есть среди объектов origin/main.
4. `confirm` = **DEPLOY**.
5. Run workflow.

### Read-only diagnostics (`confirm=DO_NOT_DEPLOY`)

Тот же workflow, но `confirm=DO_NOT_DEPLOY` запускает job **Production read-only
diagnostics**: SSH read-only `systemctl` / `journalctl` / хвост reconcile-log,
затем фиксированный блок Studio render-worker env (current release,
`current/.env.*` + `shared/.env.production` metadata/`namei`/`test -r`,
PM2 status/describe/logs без env dump, `loadEnvConfig` presence-only probe,
`sudo -n -l`). Содержимое env-файлов и значения секретов не печатаются.
Произвольных remote-command inputs нет. **Не вызывает** `audiolad-deploy`
и не меняет production.

Локальный/operator эквивалент того же блока (не вызывается с сервера этим
workflow — diagnose job не делает checkout и не exec-ит `/current`):

```bash
DEPLOY_ROOT=/var/www/audiolad-deploy \
  bash deploy/scripts/audiolad-studio-render-worker-env-diagnose.sh
```

**Ограничение GitHub Environment:** секреты `production` доступны только с ref,
разрешённого в настройках environment (обычно только `main`). Dispatch с PR-ветки
может завершиться до любых steps (`steps=[]`) — это ожидаемо; ослаблять protection
нельзя. После merge workflow в `main` повторите dispatch с branch **`main`**.

### Ops-only Studio worker recover (`confirm=OPS_STUDIO_WORKER_RECOVER`)

Тот же workflow, но `confirm=OPS_STUDIO_WORKER_RECOVER` запускает job
**Ops Studio worker recover**: SSH как `deploy`, фиксированная remote-последовательность
(metadata `shared/.env.production`, count `studio_render_jobs` queued/processing,
`pm2 delete audiolad-studio-render-worker || true` + stock
`pm2 start deploy/studio-render-worker.ecosystem.config.cjs` из
`/var/www/audiolad-deploy/current`. Перед restart сохраняются byte-offset
текущих PM2 out/error логов (без `pm2 flush` и без truncate истории).
После start читаются только байты после этих offset; poll до ~30s ждёт
свежий `studio_render_env_ready` с обоими env boolean `true`. Исторический
`render_worker_environment_missing` до offset игнорируется; тот же event
после offset — FAIL. Затем `status=online`, фиксируются PID и restart
count, ожидание >165s без изменения PID/status/restart count, safe render
smoke PASS, `pm2 save` только если
`#353 PRODUCTION ACCEPTANCE = SUCCESS`). **Не вызывает**
`audiolad-deploy`, не запускает `deploy.sh`, не делает nginx / symlink cutover.
Произвольных remote-command inputs нет. Содержимое env-файлов и значения
секретов не печатаются. Worker сам читает env через `#353` `loadEnvConfig`.

Локальный/operator эквивалент (workflow его не exec-ит с `/current` — job не
делает checkout):

```bash
DEPLOY_ROOT=/var/www/audiolad-deploy \
  bash deploy/scripts/audiolad-studio-render-worker-recover.sh
```

**Ограничение GitHub Environment:** как у `DO_NOT_DEPLOY` — dispatch только с
branch **`main`**. Ослаблять protection нельзя.

### Read-only disk/Storage audit (`confirm=OPS_DISK_STORAGE_AUDIT`)

Тот же workflow, но `confirm=OPS_DISK_STORAGE_AUDIT` запускает job
**Ops disk/Storage audit**: после `resolve` job загружает с GitHub API
ровно `deploy/scripts/audiolad-disk-storage-audit.sh` с `origin_main_sha`
(`bash -n`, маркер `OPS_DISK_STORAGE_AUDIT`), затем SSH как `deploy` и
pipe скрипта на stdin (как `OPS_COURSE_UPGRADE_DIAG`). Job падает, если в
логе нет `OPS_DISK_STORAGE_AUDIT_END=ok`. Read-only (без deletes, без
cutover, без `audiolad-deploy`).
Печатает размеры/пути: `df` (DISK BEFORE), `du` по `/var` `/usr` `/home`
`/opt` `/tmp` `/var/www`, largest dirs deploy-каталогов, privileged-блок
плюс chained maintenance dry-run (root snapshot, DRY-RUN REMOVE кандидаты); old
`/var/www/audiolad-deploy/releases/*` (CURRENT / PREVIOUS / CANDIDATE),
PM2 / nginx / docker log sizes if readable, search for acceptance
fixtures (`6aa9fd82`, `synth_3h`, `synth_3h_le10800`, ~10802s / 343MiB /
75-min names). DB+Storage probes follow the recover pattern
(`docker exec supabase-db` or `loadEnvConfig` + supabase-js). Secret
values are never printed. Studio objects are `SAFE TO DELETE` only when
proven acceptance/test **or** the DB row is deleted/released with no
active reference; anything uncertain goes to `NEEDS REVIEW`. Real user
Studio projects/assets are never marked `SAFE TO DELETE`. Old releases
older than current + previous rollback may be listed as
`SAFE TO DELETE` for the release kind only.

Exact flags:

```text
DISK BEFORE =
LARGEST DIRECTORIES =
TEST/ORPHAN FILES FOUND =
OLD RELEASES FOUND =
SAFE TO DELETE =
ESTIMATED SPACE RECOVERY =
CUTOVER = NO
audiolad_deploy = NOT_INVOKED
MODE = read_only_audit
OPS_DISK_STORAGE_AUDIT_END=ok
```

**Privileged host snapshot (Docker, `/var`, releases, Storage buckets):** job
`OPS_DISK_STORAGE_AUDIT` после deploy-отчёта автоматически вызывает
`sudo -n /usr/local/sbin/audiolad-maintenance.sh --dry-run` (тот же путь, что
`OPS_DEPLOY_MAINTENANCE_DRY_RUN`). Root-only секции печатаются, если на хосте
установлен актуальный `audiolad-maintenance.sh` с
`lib/audiolad-host-disk-readonly.sh` (обычно после обычного **Production
DEPLOY**; миграцию S3 не запускает).

**Не использовать** `OPS_MUSIC_STORAGE_BULK_INSTALL` для диска: после
`OPS_TRUSTED_BUNDLE_END=ok` падает
`sudo -n …/audiolad-music-storage-bulk-sudo-bootstrap` (на хосте нет NOPASSWD
для bootstrap, пока deploy.sh не выполнил bootstrap при cutover).

**Очистка:** `OPS_DEPLOY_MAINTENANCE_DRY_RUN` → согласование →
`OPS_DEPLOY_MAINTENANCE_APPLY`.

Локальный/operator эквивалент (workflow его не exec-ит с `/current` — job не
делает checkout):

```bash
DEPLOY_ROOT=/var/www/audiolad-deploy \
  bash deploy/scripts/audiolad-disk-storage-audit.sh
```

**Ограничение GitHub Environment:** как у `DO_NOT_DEPLOY` — dispatch только с
branch **`main`**. Ослаблять protection нельзя.

### One-shot allowlist cleanup (`confirm=OPS_DISK_STORAGE_CLEANUP`)

Тот же workflow, но `confirm=OPS_DISK_STORAGE_CLEANUP` запускает job
**Ops disk/Storage cleanup**: SSH как `deploy`, фиксированная one-shot
последовательность. Удаляет **только** 13 пунктов `SAFE TO DELETE` из
audit run `34113627251` (2 old releases + 11 test assets проекта
`6aa9fd82-7bb6-4df6-8761-6c2f8a1337b4`). Нет cutover, нет
`audiolad-deploy`, нет произвольного remote shell. Перед каждым delete
повторно проверяется hardcoded allowlist. CURRENT / PREVIOUS, пути
`NEEDS REVIEW`, реальные user-проекты, `shared/.env.production`, nginx,
Docker volumes и PM2 restart не трогаются. Worker status читается
только. Secret values не печатаются.

Exact flags:

```text
DISK AFTER =
SPACE FREED =
CURRENT RELEASE INTACT = YES/NO
PREVIOUS RELEASE INTACT = YES/NO
REAL USER PROJECTS UNTOUCHED = YES/NO
TEST STORAGE OBJECTS REMOVED =
TEST DB ROWS CLEANED =
WORKER STATUS =
PUBLIC HEALTH =
RELEASES_CLEANUP = OK/DEFERRED/FAILED
ASSETS_CLEANUP = OK/FAILED/UNAVAILABLE
CLEANUP = SUCCESS/PARTIAL/FAILED
CUTOVER = NO
MODE = allowlist_cleanup
```

Allowlisted release dirs under `/var/www/audiolad-deploy/releases/` may be
root-owned. The deploy SSH user then gets `Permission denied` on `rm -rf`.
The job must **not** abort: it records
`NEEDS_REVIEW kind=release reason=permission_denied_root_owned`, prints
`rm_denied_count=N` instead of thousands of `rm: cannot remove` lines, sets
`RELEASES_CLEANUP=DEFERRED`, and **continues** the Storage/DB asset allowlist.
`CLEANUP=PARTIAL` means assets succeeded and releases still need root.
`CLEANUP=SUCCESS` requires both releases and assets cleaned. No cutover.

Локальный/operator эквивалент (workflow его не exec-ит с `/current` — job не
делает checkout):

```bash
DEPLOY_ROOT=/var/www/audiolad-deploy \
  bash deploy/scripts/audiolad-disk-storage-cleanup.sh
```

**Ограничение GitHub Environment:** как у `DO_NOT_DEPLOY` — dispatch только с
branch **`main`**. Ослаблять protection нельзя.

### One-shot disk space recover (`confirm=OPS_DISK_SPACE_RECOVER`)

Тот же workflow, но `confirm=OPS_DISK_SPACE_RECOVER` запускает job
**Ops disk space recover**: SSH как `deploy`, фиксированная one-shot
последовательность. Удаляет **только** три пункта `SAFE TO DELETE` из
audit run `36043301016`:

- `/var/www/audiolad-deploy/releases/20260924-161850-35872951`
- `/tmp/cursor-sandbox-cache`
- `/tmp/node-compile-cache`

Нет cutover, нет `audiolad-deploy`, нет `deploy.sh`, нет nginx/PM2/DB/Storage
мутаций, нет произвольного remote shell. CURRENT / PREVIOUS обязаны быть
разрезолвлены до delete релиза. Кандидат должен быть реальным каталогом
(не symlink) под `releases/` и не совпадать с current/previous.
`/tmp` cache: exact path, не symlink, не follow symlink; если живой процесс
держит cwd/fd внутри каталога — SKIP, процессы не убиваются.
`/tmp/audiolad-render-stage` и `/tmp/audiolad-timeline-ruler` не трогать.
После cleanup требуется ≥ 3500 MB free; иначе `RESULT=NEEDS_MORE_SPACE`
без дополнительных delete.

Exact flags:

```text
FREE_MB_BEFORE=
FREE_MB_AFTER=
FREED_MB=
CURRENT_RELEASE_INTACT = YES/NO
PREVIOUS_RELEASE_INTACT = YES/NO
RESULT = OK/NEEDS_MORE_SPACE
CUTOVER = NO
MODE = disk_space_recover
```

Локальный/operator эквивалент:

```bash
bash deploy/scripts/audiolad-disk-space-recover.sh
```

**Ограничение GitHub Environment:** dispatch только с branch **`main`**.

### Read-only Studio duplicate-asset diagnostic (`confirm=OPS_STUDIO_DUPLICATE_ASSET_DIAG`)

Тот же workflow, но `confirm=OPS_STUDIO_DUPLICATE_ASSET_DIAG` запускает job
**Ops Studio duplicate asset diagnostic**: SSH как `deploy`, фиксированная
read-only последовательность. **Не вызывает** `audiolad-deploy`, не делает
nginx / symlink cutover, не пишет в БД и Storage, не создаёт signed URL,
не печатает URL, ключи и значения секретов. Загружает
`shared/.env.production` только через `loadEnvConfig` текущего релиза
(service role). Сначала диагностирует один hardcoded project id
`3832ded1-4100-4478-a8d4-7fc6a635f72e` (реальный id; не опечатка `447e`),
переопределяется env `AUDIOLAD_DUP_ASSET_PROJECT_ID` (включая
soft-deleted asset rows, `studio_asset_sources`, Storage list/info без
signed URL, original/source через `duplicated_from` / `parent*` или name
heuristic ` — копия`). Asset rows печатаются **при любом**
`upload_state`, не только `reserved`.
Если строки `studio_projects` нет или запрос вернул ошибку — **не
завершается**: всё равно читает assets по `project_id`, печатает
`project_query_error` (redacted), host Supabase (без ключа и без полного
URL), prefix-кандидаты `id ilike 3832ded1%`, затем глобальный read-only
scan live `studio_project_assets` (`upload_state=reserved`,
`deleted_at IS NULL`, `source_id IS NOT NULL`, `source_id <> id`),
аудит `author_support_audit_events.action=studio_project_duplicated`
(плюс name search «Молитва от уныния…») и проверку source project
(`project_data.tracks` asset ids, refs, Storage existence).

Секция **VERIFY LIVE ASSETS** читает live (`deleted_at IS NULL`) assets
для `AUDIOLAD_DUP_VERIFY_PROJECT_ID` (default
`d8b6ad31-d5e1-4c0f-9f3c-ccd7067cf120`, «Молитва от уныния и депрессии
— копия 2»). Для каждого live asset: `id`, `source_id`, `upload_state`,
`source_id_equals_id` YES/NO, `source_id_on_source_project` YES/NO
против `AUDIOLAD_DUP_VERIFY_SOURCE_PROJECT_ID` (default
`6780c421-4411-4114-9c27-5f433dca1c2a`), плюс `SOURCE_OBJECTS_INTACT`.
Acceptance B после #377: `VERIFY_ALL_READY`, `VERIFY_SHARED_REF_COUNT`,
`VERIFY_SOURCE_ID_REUSE`, `SOURCE_OBJECTS_INTACT`.

Exact flags:

```text
BROKEN_PROJECT_ID=
ASSET_ROW_COUNT=
UPLOAD_STATE_COUNTS=
SOURCE_ID_NE_ID_COUNT=
ALL_RESERVED=
SOURCE_OBJECTS_INTACT=
ORIGINAL_PROJECT_ID=
ORIGINAL_REFS_READY=
VERIFY_PROJECT_ID=
VERIFY_ASSET_COUNT=
VERIFY_ALL_READY=
VERIFY_SHARED_REF_COUNT=
VERIFY_OWN_UPLOAD_COUNT=
VERIFY_SOURCE_PROJECT_ID=
VERIFY_SOURCE_ID_REUSE=
BROKEN_SHARED_REFS_COUNT=
BROKEN_PROJECT_IDS=
3832DED1_FOUND=
DUPLICATION_AUDIT_PROJECT_ID=
DUPLICATION_AUDIT_SOURCE_PROJECT_ID=
CUTOVER = NO
audiolad_deploy = NOT_INVOKED
MODE = read_only_duplicate_asset_diag
```

DEPLOY NOT IN SCOPE.

Локальный/operator эквивалент (workflow его не exec-ит с `/current` — job не
делает checkout):

```bash
DEPLOY_ROOT=/var/www/audiolad-deploy \
  bash deploy/scripts/audiolad-studio-duplicate-asset-diag.sh

# Optional: probe another copy, or verify a newly created duplicate
AUDIOLAD_DUP_ASSET_PROJECT_ID=<probe-id> \
AUDIOLAD_DUP_VERIFY_PROJECT_ID=<new-copy-id> \
AUDIOLAD_DUP_VERIFY_SOURCE_PROJECT_ID=6780c421-4411-4114-9c27-5f433dca1c2a \
  DEPLOY_ROOT=/var/www/audiolad-deploy \
  bash deploy/scripts/audiolad-studio-duplicate-asset-diag.sh
```

**Ограничение GitHub Environment:** как у `DO_NOT_DEPLOY` — dispatch только с
branch **`main`**. Ослаблять protection нельзя.

### Read-only course-upgrade / L2 diagnostic (`confirm=OPS_COURSE_UPGRADE_DIAG`)

Тот же workflow, но `confirm=OPS_COURSE_UPGRADE_DIAG` запускает job
**Ops course upgrade diagnostic**: SSH как `deploy`, фиксированная
read-only последовательность. **Единственная реализация** —
`deploy/scripts/audiolad-course-upgrade-diag.sh`. После trusted resolve
job **не** делает `actions/checkout` / clone / worktree. Он забирает
только этот файл через GitHub Contents API на **точном** immutable
`origin_main_sha` (`^[0-9a-f]{40}$`), `Accept: application/vnd.github.raw+json`,
`contents: read` / `GITHUB_TOKEN`, пишет во временный файл, проверяет
`test -s`, `bash -n` и маркер `OPS_COURSE_UPGRADE_DIAG`, затем:

```text
ssh ... "bash -s --" "${TARGET_SHA}" "${ORIGIN_MAIN_SHA}" \
  < "${COURSE_UPGRADE_HELPER}"
```

Не exec-ит helper из production current-release tree. Не выполняет
код PR-ветки: helper всегда с trusted `origin_main_sha`, не с
`github.ref` / PR head. **Не вызывает**
`audiolad-deploy`, не делает nginx / symlink cutover, не пишет в БД,
не делает POST `/api/checkout/course-upgrade`, не вызывает Tochka, не
меняет `user_practices` / orders / payments, не печатает JWT, tokens
(`access_token` / `refresh_token` / `checkout_token` / `*_token`),
`payment_url`, Authorization, cookies, email, `user_id`, service-role
и значения env. Сырой `MATCH_LINE` не печатается — только allowlisted
`SAFE_SUMMARY`.

Зачем: `#383` пишет `course_upgrade_failed` + `FAILED_STAGE` /
`ACTUAL_API_ERROR` / `ACTUAL_HTTP_STATUS` в app-логи PM2
(`audiolad-p30xx`). Существующий `DO_NOT_DEPLOY` смотрит GetCourse
reconcile и Studio render-worker, **не** эти app-логи. После blue/green
cutover активен часто `audiolad-p3001`, а orphaned-логи `audiolad-p3000`
могут остаться на диске, включая `.gz` rotations. Job сам находит
текущий PM2 layout и оба слота. Скан логов streaming / memory-bounded
(`priority` max 40 + `recent` max 20); `.gz` читается через
`gzip.open(..., "rt")`. Multiline `console.error("course_upgrade_failed", { … })`
снимает только allowlisted поля (lookahead ≤ 16 строк до `}`).

Что читает:

- public `/api/health/build` JSON field `pid` only (positive integer;
  otherwise `WEB_PID_STATUS=REJECTED`). For that PID and a parent chain
  of at most 6 ancestors: `pid`, `ppid`, effective user, `uid`,
  comm/exe basename, start time. Environ and full command line are
  never read or printed. Live web PM2 home is
  `pwd.getpwuid(euid).pw_dir` + `/.pm2` — never guessed as
  `/root/.pm2` or `/home/<euser>/.pm2`. Passwd failure →
  `LIVE_WEB_PM2_HOME=UNKNOWN`. Goal: Unix owner of the live web
  process, without assuming root/deploy;
- `pm2 jlist` of the **SSH-user** namespace (safe fields), `PM2_HOME`,
  typical log dirs (`$HOME/.pm2/logs`, `/home/deploy/.pm2/logs`,
  `/root/.pm2/logs`) plus the PM2 home derived from the live process
  owner. `ACTIVE_P30_COUNT` is SSH-user `pm2 jlist` only: `=0` may be
  true for that namespace and false globally if the web process is
  owned by another user's PM2;
- log dir / PM2 home states are **not** `exists=YES|NO`. States:
  `PRESENT_READABLE`, `PRESENT_NOT_READABLE`, `ABSENT_PROVEN`,
  `UNKNOWN_PERMISSION_DENIED`. `exists=NO` is **not** proof that
  `/root/.pm2/logs` is absent when the SSH user cannot traverse
  `/root`;
- `PM2_HOME=/root/.pm2 pm2 …` is never run unless that home is
  `PRESENT_READABLE`;
- active `audiolad-p30xx` out/error;
- `audiolad-p3000*` / `audiolad-p3001*` out/error, rotated `.log.*`,
  `.gz`, orphaned logs удалённых PM2 app;
- optional `journalctl` только по тем же payment/checkout маркерам
  (через тот же streaming scanner);
- окно приоритета `2026-09-10T04:25:00Z`–`2026-09-10T04:50:00Z` плюс
  недавние совпадения. Hypothesis to **check**, not force:
  `FAILED_STAGE=create_course_upgrade_order` and
  `ACTUAL_API_ERROR=not_entitled`;
- optional read-only DB correlation через current-release
  `loadEnvConfig` + service role: hardcoded QA listener
  (email и `user_id` не печатаются) + курс
  `sergey-and-zoya/kody-zhenskoy-prityagatelnosti`
  (`practice_id`, `access_level`, recent `course_upgrade` orders/payments
  как safe fields + boolean
  `has_provider_metadata` / `has_payment_url` / `has_checkout_token`;
  metadata — только proven-safe key names).
  Historical correlation uses only real schema and does **not**
  treat paid orders or access-link redemptions as proof of a
  canonical L1 grant. Flags:
  `BASE_PURCHASE_EVIDENCE=YES|NO` (paid `product_purchase` only);
  `ACCESS_LINK_REDEMPTION_EVIDENCE=YES|NO` (redeemed
  `practice_access_links` only; no token_hash / user ids printed);
  `HISTORICAL_CANONICAL_L1_GRANT_EVIDENCE=UNPROVEN` unless a real
  grant-audit/history row exists or the exact QA-era SQL/RPC is
  proven to have atomically written `user_practices` — neither is
  available in this schema (`finance_audit_log` is payment-only and
  is not queried). Current fulfill/redeem SQL may call `grant_*`;
  that does not prove the mechanism version that issued QA L1.
  `ENTITLEMENT_STATE_MISMATCH=NO` when the canonical
  `user_practices` row is present; `UNPROVEN` when it is missing.
  Paid/redemption evidence never auto-sets mismatch `YES`.
  Если env/release/probe недоступны — `DB_CORRELATION=DEFERRED`.

Privilege discovery: **no existing** narrow read-only sudo contract
can safely read Audiolad web PM2 logs. `/usr/local/sbin/audiolad-deploy`
is deploy-only. `/usr/local/sbin/audiolad-maintenance.sh` is disk
cleanup. `audiolad-reconcile-diagnose` is GetCourse. The job does
**not** invent `sudo bash`, arbitrary sudo, arbitrary paths, or
`NOPASSWD: ALL`.

If `/usr/local/sbin/audiolad-course-upgrade-logdiag` is already
installed and the deploy user may `sudo -n` that exact path with
**no arguments**, the job invokes it read-only and prints its
`SAFE_SUMMARY`. Otherwise it reports `PRIVILEGED_LOGDIAG=MISSING`
or `NEED_INSTALL` and continues (other sections may still succeed).
This PR prepares the wrapper + sudoers Draft only. It does **not**
install them on production.

Exact flags / маркеры:

```text
confirm=OPS_COURSE_UPGRADE_DIAG
CUTOVER = NO
audiolad_deploy = NOT_INVOKED
checkout_post = NOT_INVOKED
tochka_calls = NOT_INVOKED
entitlement_writes = NOT_INVOKED
MODE = read_only_course_upgrade_diag
WEB_PID_STATUS=OK|REJECTED
LIVE_WEB_OWNER=
LIVE_WEB_PM2_HOME=  # from pwd.getpwuid(euid).pw_dir + /.pm2; UNKNOWN if passwd missing
LIVE_WEB_PM2_HOME_STATE=PRESENT_READABLE|PRESENT_NOT_READABLE|ABSENT_PROVEN|UNKNOWN_PERMISSION_DENIED
ACTIVE_P30_COUNT=
ACTIVE_P30_NAMES=
PRIVILEGED_LOGDIAG=MISSING|NEED_INSTALL|OK
NEED_INSTALL=YES
SAFE_SUMMARY window= event= FAILED_STAGE= ACTUAL_API_ERROR= ACTUAL_HTTP_STATUS=
BASE_PURCHASE_EVIDENCE=YES|NO
ACCESS_LINK_REDEMPTION_EVIDENCE=YES|NO
HISTORICAL_CANONICAL_L1_GRANT_EVIDENCE=YES|NO|UNPROVEN
ENTITLEMENT_STATE_MISMATCH=YES|NO|UNPROVEN
DB_CORRELATION=OK|DEFERRED
```

**Evidence cannot be pulled until this confirm is merged to `main` and
dispatched from `main`.** Environment `production` обычно блокирует
production jobs с PR-ветки (`steps=[]`). Ослаблять protection нельзя.

DEPLOY NOT IN SCOPE.

Локальный/operator эквивалент (тот же файл, что пайпит workflow;
не exec из production current-release tree):

```bash
DEPLOY_ROOT=/var/www/audiolad-deploy \
  bash deploy/scripts/audiolad-course-upgrade-diag.sh
```

**Ограничение GitHub Environment:** как у `DO_NOT_DEPLOY` — dispatch только с
branch **`main`**. Ослаблять protection нельзя.

### Music storage bulk orchestrator (OPS_MUSIC_STORAGE_BULK_*)

Trusted helpers с `origin/main` (Contents API): INSTALL →
`deploy/scripts/audiolad-music-storage-bulk-install-remote.sh`;
остальные действия → `audiolad-music-storage-bulk-ops-remote.sh`.
На VPS deploy-пользователь вызывает **только** узкий `sudo -n` на
`/usr/local/sbin/audiolad-music-storage-bulk-*` (без `audiolad-deploy`, без
произвольного shell). INSTALL идемпотентен: не меняет mode существующих
`/etc/audiolad` и `/usr/local/lib/audiolad`.

| confirm | sudo wrapper (argv фиксирован) |
|---------|--------------------------------|
| `OPS_MUSIC_STORAGE_BULK_INSTALL` | bootstrap при необходимости, затем `…-install` |
| `OPS_MUSIC_STORAGE_BULK_STATUS` | `…-ops-status` |
| `OPS_MUSIC_STORAGE_BULK_DIAG` | trusted `audiolad-music-storage-bulk-diag-remote.sh` (disk, **sudo privileged** env/systemd/releases, report, S3 preflight, dry-run 25; job fails without `OPS_MUSIC_STORAGE_BULK_DIAG_END=ok`) |
| `OPS_DEPLOY_MAINTENANCE_DRY_RUN` | `audiolad-maintenance.sh --dry-run` via sudo (releases/tmp; no new release) |
| `OPS_DEPLOY_MAINTENANCE_APPLY` | safe cleanup: keep current/previous/+1 release, cursor cache, tmp (emergency at ≥85% disk) |
| `OPS_MUSIC_STORAGE_BULK_START_COPY` | `…-ops-start-copy` |
| `OPS_MUSIC_STORAGE_BULK_PAUSE` | `…-ops-pause` |
| `OPS_MUSIC_STORAGE_BULK_RESUME` | `…-ops-resume` |
| `OPS_MUSIC_STORAGE_BULK_STOP` | `…-ops-stop` |

sudoers: `deploy/sudoers/audiolad-music-storage-bulk` →
`/etc/sudoers.d/audiolad-music-storage-bulk` (`visudo -cf`). **Первичная**
установка sudoers + `/usr/local/sbin` + pinned `/usr/local/lib/audiolad`
выполняется **только как root** в конце успешного Production `deploy.sh`
(циклической зависимости от ещё не установленного sudoers нет). `/usr/local/sbin/*`
исполняет **только** pinned root-owned копии в `/usr/local/lib/audiolad`,
не `exec` через symlink `current` от имени root.

Не включает timers, не выставляет `AUDIOLAD_MUSIC_STORAGE_BULK=1`, не запускает
cutover / release-local / глобальный upload provider.

**Проверка sbin:** trusted helper проверяет наличие wrapper **без**
`sudo test` (в sudoers разрешены только фиксированные sbin). Ошибки:
`privileged_ops_sbin_missing` (файл) vs `privileged_ops_sudo_denied`
(отказ sudo).

### Privileged web PM2 logdiag wrapper (Draft only — do not install)

In-repo discovery found **no** existing narrow read-only privilege
contract for Audiolad web PM2 logs. Do not reuse `audiolad-deploy` or
maintenance sudo for log reading.

This PR adds Draft assets only. **Do not install on production from
this PR, from CI, or from `OPS_COURSE_UPGRADE_DIAG`.** The wrapper
and sudoers are still not installed. After a later explicit
owner/architect approval, a human may install:

| Asset | Repo path | Intended server path |
|-------|-----------|----------------------|
| Wrapper | `deploy/scripts/audiolad-course-upgrade-logdiag.sh` | `/usr/local/sbin/audiolad-course-upgrade-logdiag` |
| sudoers | `deploy/sudoers/audiolad-course-upgrade-logdiag` | `/etc/sudoers.d/audiolad-course-upgrade-logdiag` |

Proven production layout (OPS run `34489344776`): live web owner is
`root`, parent is root PM2 God, `LIVE_WEB_PM2_HOME=/root/.pm2` is not
readable by the SSH deploy user, and `/home/<deploy>/.pm2/logs` is
already `PRESENT_READABLE` without sudo. Ordinary
`OPS_COURSE_UPGRADE_DIAG` keeps reading that deploy-user namespace
without sudo. The privileged wrapper reads ONLY `/root/.pm2/logs`.

Wrapper contract:

- shebang is exact `#!/bin/bash` (not `#!/usr/bin/env bash`);
- sets `PATH=/usr/sbin:/usr/bin:/bin` and unsets `BASH_ENV`, `ENV`,
  `PYTHONPATH`, `PYTHONHOME`, `PYTHONSTARTUP`, `PYTHONUSERBASE`,
  `CDPATH` when present;
- every embedded Python helper/scanner runs as `python3 -I`;
- root-owned, mode 0755;
- **no arguments**; no arbitrary command, path, or remote shell;
- privileged log root is fixed `PRIVILEGED_LOG_ROOT=/root/.pm2/logs`
  only — `/home/deploy/.pm2/logs` and other non-root homes are absent;
- reads only `audiolad-p3000*`, `audiolad-p3001*`, `audiolad-p30xx*`
  under that root, including rotations and `.gz`;
- does not follow caller/user-controlled symlinks: symlink candidates
  are skipped; only real regular files are opened; canonical path must
  remain inside `/root/.pm2/logs`; open uses `O_NOFOLLOW` and `fstat`
  of a regular file before read; `.gz` is decompressed from that fd
  (`gzip.GzipFile(fileobj=…)`, never unrestricted `gzip.open(path)`);
  if `O_NOFOLLOW` is unavailable the privileged scan fails closed;
- never prints raw log; `SAFE_SUMMARY` only
  (`FAILED_STAGE`, `ACTUAL_API_ERROR`, `ACTUAL_HTTP_STATUS`,
  `order_id`, `practice_id`, `target_access_level`, safe provider
  status/code);
- never `pm2 restart|start|delete|save`; never writes app/DB;
  never checkout / Tochka / deploy / cutover.

sudoers contract (production `deploy` user only). Standard sudoers
empty-argument list (`""`) allows the exact command with **zero**
arguments only. A command name with no argument list would allow any
argv; that form is not used. The shell wrapper also rejects `argc!=0`.
No wildcards, no arbitrary args, no `sudo bash`, no shell, no
`NOPASSWD: ALL`, no `SETENV`. `visudo -cf` remains mandatory in the
installation plan below. The sudoers command is unchanged.

```text
deploy ALL=(root) NOPASSWD: /usr/local/sbin/audiolad-course-upgrade-logdiag ""
```

No unrestricted ALL sudo. No argument wildcard. No `sudo bash`.

Installation plan (**do not execute from this PR**):

```bash
# MANUAL, later authorized install only. Not CI. Not OPS_COURSE_UPGRADE_DIAG.
install -o root -g root -m 0755 \
  deploy/scripts/audiolad-course-upgrade-logdiag.sh \
  /usr/local/sbin/audiolad-course-upgrade-logdiag
install -o root -g root -m 0440 \
  deploy/sudoers/audiolad-course-upgrade-logdiag \
  /etc/sudoers.d/audiolad-course-upgrade-logdiag
visudo -cf /etc/sudoers.d/audiolad-course-upgrade-logdiag
[[ "$(stat -c '%U:%G %a' /usr/local/sbin/audiolad-course-upgrade-logdiag)" == "root:root 755" ]]
```

Until that install happens, `OPS_COURSE_UPGRADE_DIAG` reports
`PRIVILEGED_LOGDIAG=MISSING` / `NEED_INSTALL` and continues. This
hardening PR still does **not** install the wrapper or sudoers on
production.

Concurrency: группа `production-deploy`, `cancel-in-progress: false`.
Параллельный второй запуск ждёт, а не отменяет первый.

## Семантика ошибок

- Невалидный SHA, нет секретов, нет wrapper на сервере —
  красный workflow, production не трогается.
- `confirm=DO_NOT_DEPLOY` с PR-ветки при environment protection — diagnose job
  не стартует (нет доступа к secrets); deploy job пропускается.
- `confirm=OPS_STUDIO_WORKER_RECOVER` с PR-ветки при environment protection —
  recover job не стартует; deploy job пропускается.
- `confirm=OPS_STUDIO_WORKER_RECOVER` с `main` — только clean-restart Studio
  render worker, без cutover.
- `confirm=OPS_DISK_STORAGE_AUDIT` с PR-ветки при environment protection —
  audit job не стартует; deploy job пропускается.
- `confirm=OPS_DISK_STORAGE_AUDIT` с `main` — только read-only disk/Storage
  audit, без deletes и без cutover.
- `confirm=OPS_DISK_STORAGE_CLEANUP` с PR-ветки при environment protection —
  cleanup job не стартует; deploy job пропускается.
- `confirm=OPS_DISK_STORAGE_CLEANUP` с `main` — только hardcoded allowlist
  cleanup 13 пунктов audit run 34113627251, без cutover и без
  `audiolad-deploy`.
- `confirm=OPS_DISK_SPACE_RECOVER` с PR-ветки при environment protection —
  recover job не стартует; deploy job пропускается.
- `confirm=OPS_DISK_SPACE_RECOVER` с `main` — только три пути из audit
  run 36043301016, без cutover и без `audiolad-deploy`.
- `confirm=OPS_STUDIO_DUPLICATE_ASSET_DIAG` с PR-ветки при environment
  protection — diagnostic job не стартует; deploy job пропускается.
- `confirm=OPS_STUDIO_DUPLICATE_ASSET_DIAG` с `main` — только read-only
  Studio duplicate-asset diagnostic: single-project probe для
  `3832ded1-4100-4478-a8d4-7fc6a635f72e` (override
  `AUDIOLAD_DUP_ASSET_PROJECT_ID`) плюс VERIFY LIVE ASSETS default
  `d8b6ad31-d5e1-4c0f-9f3c-ccd7067cf120` vs source
  `6780c421-4411-4114-9c27-5f433dca1c2a`, global broken shared refs
  и duplication audit, без writes, signed URL, cutover и
  `audiolad-deploy`.
- `confirm=OPS_COURSE_UPGRADE_DIAG` с PR-ветки при environment
  protection — diagnostic job не стартует; deploy job пропускается.
- `confirm=OPS_COURSE_UPGRADE_DIAG` с `main` — только read-only
  course-upgrade / L2 app-log + optional redacted DB correlation.
  Не пишет, не деплоит, не вызывает Tochka, не делает checkout POST.
- `confirm=DEPLOY` — канонический deploy path без изменений.
- Падение `deploy.sh` до cutover (включая candidate smoke) — красный workflow,
  тот же exit code. Production остаётся на предыдущем релизе; это уже делает
  `deploy.sh` (`cleanup_failed_candidate`).
- Падение после cutover — существующий `rollback.sh`, этот workflow его
  не дублирует.
- Успешный SSH-деплой, но `.deploy-commit` ≠ target SHA — красный post-check.
- Отдельный огромный smoke suite в Actions **не** добавляется. После успеха
  job только сверяет `.deploy-commit` и опционально
  `curl -fsS https://audiolad.ru/api/health/build` (`status=ok`).

Проверка wrapper локально (без деплоя):

```bash
npm run test:production-deploy-gha
```

## Факты сервера (уже в репозитории)

| Факт | Значение | Где |
|------|----------|-----|
| Production host | Timeweb VPS `72.56.232.160` | `docs/RUNBOOK.md`, `docs/operations/production-process-policy.md`, `AGENTS.md` |
| Git remote на сервере | `git@github-audiolad:Audiolad/audiolad.git` | `GIT_REPO` в `deploy/scripts/lib/common.sh` |
| Что это за alias | Запись в **серверном** `~/.ssh/config`, не в Actions | не копировать на github-hosted runner |
| Прецедент root-owned wrapper | `/usr/local/sbin/audiolad-maintenance.sh` | `deploy/docs/MAINTENANCE.md` |

Actions ходит на VPS своим отдельным SSH-ключом. Alias `github-audiolad`
нужен только серверу, чтобы `git fetch origin` в `GIT_WORKDIR` доставал
объекты с GitHub. Runner этот alias не использует.

Это **не** полностью автоматический процесс. Ключевую пару создаёт
человек; секреты в GitHub Environment копирует человек. CI bootstrap
не выполняет.

## Ключевая пара (создать до шага A)

Нужна **новая dedicated** пара `ed25519` только для
`GitHub Actions → пользователь deploy`. Не брать ключ root. Не коммитить.
Не оставлять приватный ключ в репозитории и по возможности не оставлять
его на сервере.

Предпочтительно сгенерировать на доверенной admin-машине (не на
production и не в runner):

```bash
ssh-keygen -t ed25519 -f ./audiolad-gha-deploy -C audiolad-gha-deploy -N ""
```

Появятся два файла (не в git):

| Файл | Куда |
|------|------|
| `audiolad-gha-deploy` | полный OpenSSH private key (`-----BEGIN OPENSSH PRIVATE KEY-----` … `-----END OPENSSH PRIVATE KEY-----`) → секрет `PRODUCTION_SSH_PRIVATE_KEY` (шаг B) |
| `audiolad-gha-deploy.pub` | одна строка `ssh-ed25519 AAAA... audiolad-gha-deploy` → переменная `DEPLOY_GHA_PUBKEY` для шага A и файл `/home/deploy/.ssh/authorized_keys` |

Если генерировать на production неизбежно: писать private key только в
root-only temp (`umask 077`, например `/root/audiolad-gha-deploy`),
один раз скопировать в GitHub secret, затем `shred -u` этот private file
с сервера. Public line оставить для `DEPLOY_GHA_PUBKEY`. Предпочтительнее
генерация вне сервера.

## A. Server bootstrap (вставить на production)

Выполнять **вручную на production** (`72.56.232.160`), не из CI.
Реальный деплой не запускать. Сначала на этой shell-сессии задать
непустой `DEPLOY_GHA_PUBKEY` (публичная строка из `.pub`). Если
переменная пустая, блок падает **до** `chown` — не существует
закомментированного create + живого chown отсутствующего файла.

```bash
set -euo pipefail

: "${DEPLOY_GHA_PUBKEY:?Set DEPLOY_GHA_PUBKEY to the ssh-ed25519 public line before bootstrap}"
case "$DEPLOY_GHA_PUBKEY" in
  ssh-ed25519\ *) ;;
  *)
    echo "ERROR: DEPLOY_GHA_PUBKEY must be one ssh-ed25519 public key line" >&2
    exit 1
    ;;
esac

# 1) Пользователь deploy + SSH-каталог + authorized_keys
if ! id -u deploy >/dev/null 2>&1; then
  useradd --create-home --home-dir /home/deploy --shell /bin/bash deploy
fi
install -d -o deploy -g deploy -m 0700 /home/deploy/.ssh
printf '%s\n' "$DEPLOY_GHA_PUBKEY" > /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 0600 /home/deploy/.ssh/authorized_keys

# 2) Wrapper из origin/main (не из отстающего worktree, не из /current).
# Тот же стиль, что /usr/local/sbin/audiolad-maintenance.sh:
# install в /usr/local/sbin, root:root, mode 0755
# (см. deploy/docs/MAINTENANCE.md).
GIT_WORKDIR=/var/www/audiolad-clean
git -C "$GIT_WORKDIR" fetch origin main
git -C "$GIT_WORKDIR" show origin/main:deploy/scripts/github-actions-deploy-wrapper.sh \
  > /tmp/audiolad-deploy.new
install -o root -g root -m 0755 /tmp/audiolad-deploy.new /usr/local/sbin/audiolad-deploy
rm -f /tmp/audiolad-deploy.new

# 3) sudoers без ALL=(ALL) NOPASSWD: ALL и без wildcard аргументов
cat > /etc/sudoers.d/audiolad-deploy <<'EOF'
deploy ALL=(root) NOPASSWD: /usr/local/sbin/audiolad-deploy
EOF
chmod 440 /etc/sudoers.d/audiolad-deploy
visudo -c -f /etc/sudoers.d/audiolad-deploy

# 4) Fail-closed проверки (без деплоя)
id -u deploy >/dev/null
test -f /home/deploy/.ssh/authorized_keys
[[ "$(stat -c '%U:%G %a' /home/deploy/.ssh/authorized_keys)" == "deploy:deploy 600" ]]
[[ "$(stat -c '%U:%G %a' /usr/local/sbin/audiolad-deploy)" == "root:root 755" ]]
visudo -c -f /etc/sudoers.d/audiolad-deploy >/dev/null

set +e
DRY_OUT="$(sudo -n -u deploy sudo -n /usr/local/sbin/audiolad-deploy 2>&1)"
DRY_STATUS=$?
set -e
if [[ "$DRY_STATUS" -eq 0 ]]; then
  echo "ERROR: wrapper accepted a missing SHA" >&2
  exit 1
fi
if printf '%s\n' "$DRY_OUT" | grep -Eiq 'fetch origin|run-from-target-sha|deploy\.sh'; then
  echo "ERROR: reject must happen before git fetch / deploy.sh" >&2
  printf '%s\n' "$DRY_OUT" >&2
  exit 1
fi
echo "dry-run rejected missing SHA as expected"
```

Ожидание dry-run: ненулевой код и сообщение, что нужен ровно один
40-символьный SHA. Если команда стартовала `git fetch` или `deploy.sh` —
остановить и проверить wrapper.

`sudoers` без аргументного wildcard всё равно пропускает любые argv к
этому бинарю. Настоящая защита от инъекции — отказ wrapper принять всё,
кроме `^[0-9a-f]{40}$` (ветки, короткие SHA, флаги, метасимволы).

## B. Один раз скопировать в GitHub Environment secrets

Environment `production` создаётся вручную в GitHub UI. Значения ниже
человек вставляет в secrets. Workflow их сам не создаёт.

| Секрет | Что вставить |
|--------|----------------|
| `PRODUCTION_SSH_HOST` | `72.56.232.160` |
| `PRODUCTION_SSH_PORT` | `22` (если так слушает sshd) |
| `PRODUCTION_SSH_USER` | `deploy` |
| `PRODUCTION_SSH_PRIVATE_KEY` | полный текст private key dedicated-пары, включая `BEGIN`/`END` |
| `PRODUCTION_SSH_KNOWN_HOSTS` | строка known_hosts, построенная и сверенная ниже |

`authorized_keys` на сервере — **публичная** строка той же пары, не private key.

### `PRODUCTION_SSH_KNOWN_HOSTS`: пин с самого сервера

`ssh-keyscan` с чужой машины **недостаточен** сам по себе. Bootstrap идёт
на доверенном production, поэтому эталон — локальный host key:

```bash
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
printf '72.56.232.160 %s\n' "$(awk '{print $1, $2}' /etc/ssh/ssh_host_ed25519_key.pub)"
```

Первая команда печатает fingerprint (`SHA256:...`). Вторая — строку
known_hosts для секрета. При необходимости тот же pubkey можно
экспортировать через `ssh-keygen -f /etc/ssh/ssh_host_ed25519_key.pub -e`.

Если `ssh-keyscan` всё же делают снаружи:

```bash
ssh-keyscan -t ed25519,ecdsa -p 22 72.56.232.160
ssh-keyscan -t ed25519 -p 22 72.56.232.160 | ssh-keygen -lf -
```

Этот fingerprint **обязан** совпасть с
`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` на production
**до** вставки в GitHub secret. Не совпало — не вставлять.

Workflow пишет known_hosts во временный файл `0600` и вызывает ssh с
`UserKnownHostsFile` + `IdentitiesOnly=yes`.
`StrictHostKeyChecking=yes`. `StrictHostKeyChecking=no` запрещён.
Не использовать alias `github-audiolad` — он только для git-remote на
сервере, не для SSH из Actions.

## Что этот PR не делает

- не деплоит и не меняет production;
- не добавляет реальные SSH-ключи или GitHub secrets;
- не ставит `AUDIOLAD_DEPLOY_OVERRIDE=1` и не пробрасывает SSH env в `deploy.sh`;
- не добавляет Playwright smoke и не добавляет `topics_catalog_counts`;
- не чинит последний неуспешный деплой;
- не меняет RLS/БД;
- не запускает `git reset --hard` и не exec-ит `/current`.
