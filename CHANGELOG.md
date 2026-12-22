# Changelog

All notable changes to Fotoxi are documented here.

## [0.6.2] - 2026-12-23

### Fixed
- **Keep/reject decisions survive a file going missing and coming back** (#65) — the scan overwrote `kept`/`rejected` with `missing`, so after a OneDrive or Google Drive hiccup a rejected photo returned to Search and a kept one lost its keep. The decision is now remembered in the new `decision_before_missing` column and restored with the file. (`orchestrator.py`, `models.py`)
- **AI analysis no longer overwrites a decision** — it set every analysed photo to `indexed`, also a kept one or one rejected while the analysis was running. Metadata processing had the same gap. (`orchestrator.py`)
- **A failed AI analysis no longer hides the photo** — it was marked `error`, which removed it from Search, although only the description was missing. Now it stays visible, is not re-analysed on every run, and is still listed on the Indexing page, where it can be retried. (`orchestrator.py`, `queries.py`)
- **Starting the app with another database no longer migrates the default one** — migrations always ran against `data/fotoxi.db`, so running the test suite altered the real library. (`main.py`, `migrations/env.py`)
- The database migration repairs existing rows: lost decisions are restored from their timestamps, photos hidden by an AI failure return to Search, and those whose metadata was never read are queued for the next indexing run.

## [0.6.1] - 2026-12-03

### Fixed
- **New photos from OneDrive got no date, size or thumbnail, so they never showed up at the top of Search** — a process started by launchd has macOS's "materialize dataless files" I/O policy turned off, so every read of a cloud-only (dataless) File Provider file failed with `EDEADLK`. The metadata extractors swallowed that error and the image was still marked `indexed`, with an empty date that sorts last. The server now turns the policy on at startup (`setiopolicy_np`), so reading a cloud-only photo downloads it, as it does from a terminal. Verified under launchd: OFF → `EDEADLK`, ON → the file downloads and reads. (`eviction.py`, `main.py`)
- **An unreadable file is now an error, not an empty `indexed` row** — the metadata phase reads the first byte before extracting, so a failed read lands in the Indexing page's error list with its reason and can be retried. (`orchestrator.py`)
- The full-size view now downloads a cloud-only photo instead of refusing it; `409 cloud_only` remains only for a read the File Provider still refuses. (`routes.py`)
- Production data: 473 rows that 0.6.0 and earlier had marked `indexed` without any metadata were put back to `pending` so the next indexing run processes them (rows with a keep/reject decision were not touched).

## [0.6.0] - 2026-12-03

UI/UX proposals from the 0.5.0 review, implemented.

### Fixed
- **"Clean up copies" now finds byte-identical copies** (#67) — two copies of one file share camera and EXIF time, so grouping also linked them as a burst, and the cleanup skips every burst group. Copies are no longer counted as burst frames. On a copy of the production DB, re-running "Find duplicates" raised the groups the cleanup can resolve from 213 to 1,223 and the reclaimable space from 5.3 GB to 7.2 GB. Existing groups keep their old type until "Find duplicates" is run again (decided groups are preserved). (`grouping/duplicates.py`)
- **Map tiles work again** (#68) — CARTO's keyless basemaps now return only an "API key required" image. The map uses OpenStreetMap tiles, darkened in CSS. (`Map.tsx`, `index.css`)
- **Lightbox EXIF values are formatted** (#69) — `1/98 s`, `2.7 mm`, `f/1.9` instead of raw floats; impossible apertures (0, corrupt EXIF) are hidden. (`format.ts`, `Search.tsx`)
- **A full-size photo that is only in the cloud no longer shows as a blank image** (#73) — the server checks the file before streaming: a dataless File Provider file returns 409 `cloud_only`, another read error 503, instead of an empty 200. The lightbox keeps the thumbnail and says why. (`routes.py`, `Search.tsx`)
- **A source folder listed twice is de-duplicated** on load and save; production had `~/Documents` twice, which scanned it twice and broke the list's React keys. (`routes.py`, `main.py`)
- Map page: the empty black band above the map is gone, the place search no longer shrinks to two letters on a phone, and the map stacks above the photo list on narrow screens instead of a 50/50 split. (`App.tsx`, `Map.tsx`)
- Indexing page no longer overflows a 390 px screen. (`Indexing.tsx`)
- Untranslated Finnish strings in English mode (Stats "kuvaa", duplicate "Kopio" badge and best-pick reasons, lightbox "nearby"). The `Näytä::` double colon is fixed.

### Changed
- **Duplicates: one data-driven primary action** (#70) — the screen offered 8 ways to resolve a group. It now shows the photos first, then one action picked from the group: identical/visual copies → "Keep best, reject N"; a burst that contains identical copies → "Reject the N identical copies, keep every frame"; a pure burst → "Keep all". The alternative sits next to Previous/Skip, rarer actions (keep a folder, reject all) are under "More". Tapping a photo marks it for rejection; the keep/reject click mode toggle is removed. The group number, type and pHash distance share one muted line. Duplicate member images now include `file_hash` in the API. (`Duplicates.tsx`, `routes.py`)
- **Same numbers everywhere, formatted for the UI language** (#71) — "Active" means not rejected, missing or failed on both Indexing and Stats (they showed 36,610 and 38,017); the Indexing card shows the active total with photos · videos under it. Counts use `fi-FI`/`en-US` grouping (`64 811`). Stats year labels show every 5th year on a phone. (`format.ts`, `Indexing.tsx`, `Stats.tsx`, others)
- **Search: one search action, filters behind a toggle on phones** (#33) — the separate "Filter" button is gone: dates and quality apply on change, the camera on Enter/leaving the field, and "Search" runs everything. Below `md` the filters fold behind "Filters (n)" with the result count beside it, so the first photo starts at 201 px instead of about 550 px. (`Search.tsx`, `FilterBar.tsx`)
- **Lightbox on phones** (#43) — full screen, the photo takes the space the info does not need, swipe or ‹ › for previous/next, larger touch targets, the AI description clamps to 3 lines (tap to expand), and the keyboard hint is shown only with a mouse. It is now a `role="dialog"` and focus moves to its close button. (`Search.tsx`)
- One `<Routes>` block instead of two, which removes the "No routes matched location" warning on every page (#72). Two lint errors and two warnings fixed along the way (#72).
- Dev server: `FOTOXI_API=http://127.0.0.1:8011 npm run dev` points the Vite proxy (now including the WebSocket) at another backend. (`vite.config.ts`)

## [0.5.1] - 2026-12-03

### Security
- **Host allowlist narrowed** — 0.5.0 trusted every single-label and `*.local` Host name. A LAN attacker can answer for those via mDNS or a DHCP search domain, and once the server binds to localhost, DNS rebinding is that attacker's remaining route in. Trusted now: IP literals, `localhost`/`*.localhost`, `*.ts.net`, this machine's own hostname (short and `.local`), and names in `FOTOXI_TRUSTED_HOSTS` (add a MagicDNS short name there if you use one). (`backend/api/security.py`)

### Changed
- API tests use `http://localhost` as the client host, since `http://test` is no longer a trusted Host. (`tests/test_api.py`)
- 0.5.0 changelog: corrected the wording of the transitive-dependency note.

## [0.5.0] - 2026-12-03

### Security
- **`fotoxi serve` now binds to `127.0.0.1` by default** (#66) — it used to listen on `0.0.0.0`, exposing the unauthenticated UI (browse, reject, settings) to every network the machine joined. Binding all interfaces now needs an explicit `--host 0.0.0.0` and prints a warning. For phone/remote access use `tailscale serve --bg 8001` (see `docs/mobile-pwa-tailscale.md`). (`fotoxi.py`, READMEs)
- **Web pages can no longer drive the local API** — a new `LocalRequestGuard` middleware blocks two browser-based attacks on an app without login. *DNS rebinding:* requests are served only when the `Host` header is an IP literal, a single-label name, `*.localhost`, `*.local`, `*.ts.net`, or a name in the new `FOTOXI_TRUSTED_HOSTS` environment variable (narrowed in 0.5.1). *CSRF / cross-site WebSocket:* POST/PUT/PATCH/DELETE and the `/api/ws` handshake are refused when the browser's `Origin` is another site; requests without `Origin` (curl, the CLI) are unaffected. Before this, any visited web page could trigger body-less actions such as start/stop indexing or bulk-reject missing files. Responses also carry `X-Content-Type-Options: nosniff` and anti-framing headers. (`backend/api/security.py`, `main.py`)
- **Dependencies** — FastAPI 0.165 / Starlette 1.10 (floor `starlette>=1.3.1` for PYSEC-2026-161/248/249/2280/2281), uvicorn 0.55, Pillow 13.0 (floor `Pillow>=13.0` for CVE-2026-96778/128066/128067 and GHSA-78g4-xqwv-q3g8 — Pillow parses every image in the library; pHashes and thumbnails were spot-checked identical on real HEIC and JPEG files) with pillow-heif 1.9. The transitive anyio, certifi, idna and Mako were upgraded in the venv; they get no floors because a fresh install already resolves to fixed versions. `pip-audit` now reports no known vulnerabilities. pytest ≥ 9.0.3. `python-multipart` is removed: nothing uses form uploads, so it was pure attack surface. Frontend: Vite 8.4, Tailwind 4.3, react-router 7.18.7 and a refreshed lockfile take `npm audit` from 28 findings (1 critical, 12 high) to 4 moderate, all in the build-time-only `workbox-build → glob` chain of `vite-plugin-pwa`. (`pyproject.toml`, `frontend/package*.json`)

### Fixed
- **Excluding a folder no longer rejects sibling folders, or the whole library** — `POST /folders/exclude` matched with a bare string prefix, so excluding `/photos/2020` also rejected `/photos/2020-old`, `_`/`%` in folder names acted as LIKE wildcards, and an empty or `/` path added `""` to `exclude_patterns` and rejected every image. Matching is now by path component with escaped wildcards, and empty, root and relative paths return 400. The Search folder filter had the same prefix bug and uses the same helper. (`queries.py`, `routes.py`)
- **`version.json` was stuck at 0.4.12**, so the in-app "update available" check compared against a stale version. It is bumped with every release again.

## [0.4.18] - 2026-07-26

### Fixed
- **Undo is now offered by every duplicate action that rejects images, not only the burst quick action** (#59) — "Reject all" and the other resolve paths called `resolveAndNext` without ever showing an undo affordance, so discarding a whole group left no way back. `resolveAndNext` now captures each member's pre-resolution status and offers the same toast-with-undo the burst quick action already had, for any resolution that rejects at least one image. (`Duplicates.tsx`)
- **Resolving a duplicate group that no longer exists now 404s instead of reporting a silent success** (#52) — `resolve_duplicate_group` always returned success even when no group members matched the requested id. That happens because grouping deletes and re-creates every unresolved group on each index run, giving them new ids, so a user triaging duplicates while an index finishes could get success toasts for choices that were never saved. It now returns `False` when nothing matched, and the route raises a 404 instead of the previous `{"status": "resolved"}`. A partially-valid request still resolves its real members and returns 200. (`routes.py`, `queries.py`)
- **Saving settings now takes effect immediately instead of up to 30s later** (#60) — the settings-save mutation never invalidated the `['settings']` query, so a saved change only surfaced once TanStack Query's background refetch happened to fire. `onSuccess` now invalidates the query directly. (`Settings.tsx`)
- **Stale hashes no longer survive a changed file, and a reappearing `missing` file is recognized again** (#54, #58) — when a file's size or mtime changed, its old `file_hash`/`phash` were left in place even though the content behind them was gone, letting a stale hash form a false "exact duplicate" match; a `missing` row whose file reappeared byte-identical was never revisited at all, since only a size/mtime change triggered re-indexing. `file_hash` is now cleared on any content change, and `phash` is cleared only when the row is actually reset to `pending` — clearing it for a `kept`/`rejected` row would lose it permanently, since `process_metadata()` only recomputes `phash` for pending rows. (`orchestrator.py`)
- **Duplicate grouping now honours a Stop request, and no longer finishes at 12%** (#55) — grouping ignored the stop signal entirely, including mid-write, so a Stop partway through a run could leave the `duplicate_groups` table half-rewritten. It now checks the stop flag before loading images, before the CPU-bound grouping pass, and again before the write phase begins, so a stopped run makes no database changes. Progress previously counted images in the total but groups in the processed count, so the bar ended at roughly 12%; the write phase now counts groups on both sides and reaches 100%. The load and comparison passes still report 0% while they run — that half is tracked separately. (`orchestrator.py`)
- **Finnish strings regained their ä/ö, and burst groups consistently say "kuvasarja" instead of "sarjakuva"** (#56) — a first pass restored diacritics dropped from roughly 60 values in `fi.json`, and a further sweep caught the remainder; "sarjakuva" ("comic strip") is replaced with "kuvasarja" for photo bursts. Separately, `search.rejected` was defined twice in both `fi.json` and `en.json` — the JSON parser silently kept only the second (singular) definition, so the status-filter chip rendered the singular "Hylätty" where the plural "Hylätyt" belonged. The duplicate is removed and a dedicated `search.rejected_filter` key added for the chip; the reject toast's `search.rejected` is unchanged. (`fi.json`, `en.json`, `Search.tsx`)

## [0.4.17] - 2026-07-26

### Fixed
- **Burst quick-action undo no longer disappears if you navigate away mid-request** — `handleBurstReduce` fired its toast (and Undo action) from a `mutate`-scoped `onSuccess` callback, which TanStack Query v5 does not invoke once the owning component unmounts. The reject still landed on the server, but a user who tapped "Keep recommended" and immediately switched pages got no toast and no way to undo. It now uses `mutateAsync`, tying the toast to the resolve's own promise instead of to whether `Duplicates` is still mounted, while still only showing the toast once the resolve is confirmed. The shared post-resolve cleanup (clearing local rejection state, advancing past the resolved group, refreshing the list) is factored into one `afterResolve()` helper used by both this path and the existing `resolveAndNext`. (`Duplicates.tsx`)
- **A failed undo no longer strands the user with nothing to retry** — `Toast.tsx`'s action button dismisses the toast synchronously on click, before the async undo call resolves, so the error toast that followed a failed unresolve told the user to "try again" with the Undo button already gone. The undo body is now a named, re-armable function passed as the `action` on the error toast itself, so a failed undo can be retried directly from the failure toast. (`Duplicates.tsx`)
- **Reject/undo-failure toasts now last long enough to act on** — both toasts above previously relied on `Toast.tsx`'s 5s default, too short for a "review, then tap Undo" decision. They now pass `duration: 12000` at the call site; the shared default and every other toast are unchanged. (`Duplicates.tsx`)
- **`/duplicates/{id}/unresolve` rejects unrecognized status values** — `UnresolveBody.statuses` accepted any string, and `unresolve_duplicate_group` wrote it straight to `Image.status`; a stale or garbled client could plant a value none of the pipeline's `status.notin_([...])` predicates account for. The field is now typed `Literal["pending", "indexed", "kept", "rejected", "missing", "error"]`, so a bad value is a 422 instead of silent data corruption. (`routes.py`)

## [0.4.16] - 2026-07-26

### Added
- **"Keep recommended" quick action for bursts** — burst groups used to offer only a big "Keep all" button, with the reduce-to-best action buried in a small underlined link. Bursts now show two side-by-side primary buttons: "Keep all (N)" and "Keep recommended (reject N−1)". (`Duplicates.tsx`)
- **Undo for burst quick actions** — rejecting frames shows a toast with an **Undo** action. Undo calls the new `POST /api/duplicates/{group_id}/unresolve`, which clears the members' `user_choice` and restores the images' prior statuses. The client sends those statuses back, since the database does not keep them — the same approach the Search page already uses. (`queries.py`, `routes.py`, `api.ts`)
- **`dup_confirm_quick_actions` setting** — off by default. When enabled, a burst quick action asks for confirmation before rejecting frames. (`config.py`, `Settings.tsx`)

### Fixed
- **Reject toast no longer claims success ahead of a confirmed save** — the success toast (and its Undo action) now fires only once `resolveAndNext`'s resolve call actually succeeds, closing a race where tapping Undo before the in-flight resolve landed let the later response overwrite the undo. A failed resolve now surfaces its own error toast instead of silently claiming the frames were rejected, and a failed undo shows an error toast instead of dismissing as if it had worked. (`Duplicates.tsx`)

## [0.4.15] - 2026-07-26

### Fixed
- **Duplicate grouping no longer freezes the app for 30+ seconds** — 0.4.14 folded `group_duplicates()` into the automatic `run_full()` pipeline, but its call to the synchronous, CPU-bound `find_duplicate_groups()` ran directly on the asyncio event loop instead of in a thread pool like every other heavy phase. On the real library (37,984 rows) this blocked the whole FastAPI process for 32.4 seconds on every index run — no search, no thumbnails, no WebSocket progress, not even the Stop button. It now runs via `loop.run_in_executor()`, the same pattern `process_metadata()`/`process_file_hashes()` already use. The grouping algorithm and its memory profile are unchanged and out of scope. (`orchestrator.py`)
- **Grouping now skips itself when nothing could have changed** — also a 0.4.14 regression: every `run_full()` call re-ran duplicate grouping even when the run touched nothing relevant. It's now skipped unless `scan()` created/updated a row, the metadata phase ran (computes `phash`), `process_file_hashes()` computed a new hash, or the `duplicate_groups` table is still empty (so a never-grouped library still gets grouped once). `scan()` and `process_file_hashes()` now return the count of rows they changed instead of `None`. (`orchestrator.py`)

## [0.4.14] - 2026-07-26

### Changed
- **One indexing button instead of three** — "Process missing" and "Compute hashes" are gone from the Indexing view. `run_full()` now covers the whole pipeline: scan → file hashes → metadata + AI → geocoding → GPS inheritance → duplicate grouping → cloud eviction. Hashing runs before eviction (it reads each file in full, and an evicted cloud file would be re-downloaded) and grouping runs after metadata (it needs both `phash` and `file_hash`). Previously neither hashing nor duplicate grouping belonged to any automatic pipeline — they were reachable only from their own buttons. (`orchestrator.py`, `Indexing.tsx`)

### Removed
- Unused `computeHashes()` helper in `api.ts`. The backend `/indexer/compute-hashes` route stays for manual runs, as does `/indexer/process`, which the error-retry flow still calls.

## [0.4.13] - 2026-07-10

### Fixed
- **Mobile navigation no longer overflows** — on phones the top nav row (six section links + language/help) ran off the right edge, leaving Indexing, Stats and Settings unreachable. On narrow screens the section links now collapse into a hamburger (☰) menu; the desktop layout is unchanged. (`App.tsx`, new `nav.menu` translation.)
- **Indexing action buttons wrap on mobile** — the "Process missing / Compute hashes / Scan" row didn't fit on a phone and the green scan button was clipped off-screen. The status and buttons now stack and wrap on narrow screens. (`Indexing.tsx`)

## [0.4.12] - 2026-07-07

### Fixed
- **AI language in the prompt is normalised** — the analyzer prompt used the raw setting value (e.g. "description in fi"). It now maps codes/words to a clear language name ("Finnish"/"English") via `display_language()`, so the model gets an unambiguous instruction regardless of whether the setting is stored as `fi`/`finnish`/`en`/`english`.
- **Quality filter now has a UI control** — the min-quality filter was wired end-to-end (state → API → query) but `FilterBar` never rendered a control for it. Added a "Quality ≥ …" dropdown, so it's usable instead of dead.

### Removed
- **Dead code** — the broken, unused `resolveDuplicate()` API helper (wrong payload shape), the orphaned `ImageCompare.tsx` component, and an unused `get_duplicate_groups` import in the routes module.

## [0.4.11] - 2026-07-07

### Added
- **Undo + toast notifications; in-app dialogs** (#36) — rejecting an image now shows a toast with an **Undo** action that restores its previous status. Native `alert()`/`confirm()` are replaced by a themed in-app toast/confirm dialog (with danger styling for destructive actions), used for "reject all missing" and "hide folder". New `UIProvider`/`useToast` (`frontend/src/components/Toast.tsx`).

## [0.4.10] - 2026-07-07

### Fixed
- **i18n leaks** (#32) — user-facing strings that were hardcoded (and so ignored the language toggle) now go through the translation system: Stats status labels (were always English), the Search status badges (kept/rejected/pending/error), error messages ("Error"/"Virhe haettaessa kuvia."), the Search "loading more"/"back to top" labels, the Duplicates folder/keeping/rejecting/pHash-distance labels, the Indexing "rejected"/"loading" labels, and the FolderBrowser dialog. Combined with the already-fixed `gps_inherit` phase (0.4.9), switching FI/EN now translates these consistently. (`ImageCompare.tsx` is dead/unused code and was left as-is.)

## [0.4.9] - 2026-07-07

### Changed
- **Indexing progress is clearer** (#39) — the main phase bar is now labelled with the current phase (Scan / Metadata / …) and is hidden during AI analysis, so the clearly-labelled AI progress bar no longer sits next to a second, stale-looking bar. The `gps_inherit` phase is now translated instead of showing a raw string.
- **Settings layout balanced** (#40) — the settings cards are centered and laid out in a responsive two-column grid instead of a single narrow left column.
- **Map cluster legend** (#37) — a legend explains the cluster colour buckets (1–4 / 5–19 / 20–99 / 100+) and that circle size reflects count.
- **Dark map tiles** (#38) — the map now uses a dark basemap (CARTO Dark Matter) that matches the app theme instead of bright OSM tiles.

## [0.4.8] - 2026-07-07

### Added
- **Errors & missing visibility + retry** (#30) — the Indexing page now shows an "Errors & missing" panel: errored files grouped by cause (e.g. "AI analysis returned no result", "Timeout — file too large") with per-cause and "Retry all" buttons, plus the missing-file count with an explanation of what `missing` means. Retry resets the errored images to `pending` (clearing the error) and kicks off reprocessing. New endpoints `GET /api/errors/summary` and `POST /api/errors/retry` (`backend/db/queries.py: errors_summary`, `retry_errored`).

## [0.4.7] - 2026-07-07

### Fixed
- **Full-text search now covers all AI languages** (#31) — the FTS5 index and its sync triggers were expanded from the 3 generic columns to also index the per-language columns (`ai_description_en/fi`, `ai_tags_en/fi`), so search matches AI descriptions/tags regardless of the language the analysis ran in. Existing databases self-heal on startup: `init_db` detects the old narrower FTS schema, recreates it with the full column set, and rebuilds the index from existing data (no manual migration needed).

### Notes
- To get Finnish search hits on your library, set the AI language to Finnish in Settings and re-run AI (or keep English and search in English) — the index now handles whichever language(s) are present.

## [0.4.6] - 2026-07-05

### Fixed
- **Version single source of truth** (#44) — the app version now comes from one place, `pyproject.toml`, read at runtime (`backend/version.py`) and exposed at `GET /api/version`. The frontend fetches its running version from the backend instead of a hardcoded constant, and the OpenAPI `version` is derived too. This removes the drift where the nav could show a stale version. (`version.json` remains the published-latest marker for the update check.)

## [0.4.5] - 2026-07-05

### Added
- **Installable PWA (mobile)** — Fotoxi can be installed to a phone home screen and runs standalone (app-like). Uses `vite-plugin-pwa` (Workbox): web manifest, service worker precaching the app shell, generated icons (`frontend/scripts/generate_icons.py`), and iOS meta tags (`apple-touch-icon`, standalone status bar, `theme-color`). App-shell is cached; photos/data load live from the home server (no offline photo cache by design). Safe-area insets respected in standalone mode.
- **Setup guide** `docs/mobile-pwa-tailscale.md` — install on iPhone over a private HTTPS connection via Tailscale Serve (required for the service worker). Design spec at `docs/superpowers/specs/2026-07-04-fotoxi-pwa-mobile-design.md`.

## [0.4.4] - 2026-07-04

### Changed
- **Duplicates: "Select recommended" is now a prominent action** — promoted from a tucked-away link next to the click-mode toggle to a highlighted button at the front of the primary action row. It preselects the recommended keeper for review (green ✓) without auto-confirming, so you can adjust before hitting Confirm.

## [0.4.3] - 2026-07-04

### Added
- **Bulk "Clean up copies"** (#27) — one action resolves all exact/visual duplicate copy groups at once (keeps the best per group via the same scoring the UI recommends, rejects the rest). A dry-run preview first shows how many images and groups are affected and **how much space is reclaimed** before anything is applied. New endpoint `POST /api/duplicates/bulk-resolve` (`match_types`, `exclude_burst`, `dry_run`) backed by `backend/grouping/scoring.py` and `bulk_resolve_duplicates()`.
- **Duplicate selection modes** — a "Click selects: Keeper / Rejects" toggle on the Duplicates page (persisted). In keeper mode a click marks the single image to keep (green ✓) and rejects the rest; a proper **"Select recommended"** button preselects the recommended keeper for review instead of auto-confirming.

### Changed
- **Bursts are no longer treated as duplicates to prune** (#28) — for burst groups the default action is now **"Keep all"** (never auto-rejects frames); reducing to the single best is an explicit secondary action. Bursts are excluded from bulk copy cleanup.

### Fixed
- **Version display drift** — `pyproject.toml`, `frontend` `CURRENT_VERSION` and `version.json` were out of sync (0.4.2 vs 0.4.1); realigned to 0.4.3. The systemic single-source-of-truth fix is tracked in #44.

## [0.4.2] - 2026-06-01

### Fixed
- **Cloud eviction log spam** — `brctl evict` only manages iCloud Drive (Apple CloudDocs); it was being run against every third-party cloud file (OneDrive/Google Drive/Dropbox) and failing every time, emitting one warning per file (20k+ warnings per index run). Eviction now runs `brctl` only for iCloud Drive paths and skips other providers with a single summary log line.
- **Misleading eviction count** — `_evict_cloud_files` counted every attempt as evicted; it now counts only files actually evicted via brctl.

## [0.4.1] - 2026-03-24

### Security
- **Path traversal fix** in SPA route — resolved path is now checked to stay within frontend dist
- **FTS5 query injection fix** — user search input is quoted to prevent FTS5 operator abuse
- **pip upgraded** to 26.0.1 (fixes CVE-2025-8869, CVE-2026-1703)
- **flatted** npm dependency upgraded (fixes prototype pollution GHSA-rf6f-7fwh-wjgh)

### Updated
- fastapi 0.135.1 → 0.135.2
- uvicorn 0.41.0 → 0.42.0
- anyio 4.12.1 → 4.13.0

### Fixed
- SQLite in-memory pool_size error in tests
- Updated stale test assertions (analyzer, API duplicates, search filters)
- 75/75 tests passing

## [0.4.0] - 2026-03-22

### Added
- **Custom tag system** — yellow ★ button to label and set aside special photos (e.g. sentimental)
- **Three-state ★ toggle** in search: off → "+ personal" (show tagged alongside normal) → "only personal" (show only tagged) → off
  - Tagged photos are hidden from default view (status → rejected) but stored separately from regular rejects
  - New ★ filter button in search bar shows only tagged photos
  - Tag label is configurable in Settings (default: "sentimental")
  - Yellow badge on tagged photos distinguishes them from regular rejected ones
  - Works in both grid view and preview modal
- `custom_tag` column with Alembic migration
- `PATCH /api/images/{id}/tag` endpoint
- `custom_tag` search filter parameter

## [0.3.4] - 2026-03-20

### Added
- "Show in Finder" button (📂) in preview modal — opens Finder with the file selected for drag & drop

## [0.3.3] - 2026-03-19

### Fixed
- Keep/reject no longer changes `updated_at` — sort by "Updated" now reflects only metadata/AI changes
- Added `status_changed_at` column for tracking when keep/reject happened
- Removed `onupdate=func.now()` from `updated_at` to prevent status changes from polluting sort order

## [0.3.2] - 2026-03-19

### Added
- "Updated" sort option in search — sort by last indexed/modified time (`updated_at`)

## [0.3.1] - 2026-03-19

### Added
- Timestamp on indexing log entries (`[HH:MM:SS]` prefix)
- Clickable camera name in preview modal filters by camera model

### Fixed
- AI progress bar now shows correct current file (was stuck on first file)
- Preview modal "Clear kept" button now updates UI immediately

## [0.3.0] - 2026-03-18

### Added
- **GitHub Pages site** with bilingual (EN/FI) documentation and flag-based language switcher
- **Help button** in navbar with links to docs, GitHub, keyboard shortcuts reference
- **Version check** against GitHub — notifies in Help popup when a newer version is available
- **AI concurrency setting** in Settings UI (slider 1-4) for parallel image analysis
- **Metadata refresh** — single image refresh button in preview modal + bulk video refresh API
- **Video date extraction** from MP4/MOV container atoms (mvhd creation_time) and filename parsing
- **Fotoxi logo** on GitHub Pages site and as favicon

### Fixed
- **FTS5 full-text search was empty** — added INSERT/UPDATE/DELETE triggers and rebuild on startup
- **Video timestamps** were using file modification time instead of actual recording date
- **Language toggle** on docs site — Finnish content was bleeding through due to CSS specificity

### Changed
- Infinite scroll preloads earlier (800px rootMargin) for smoother browsing
- Search auto-refreshes every 10s when AI filter is active
- Default AI concurrency remains 1; configurable up to 4

## [0.2.0] - 2026-03-15

### Added
- **Full i18n support** — English and Finnish with toggle in navbar
- **AI image analysis** — Ollama vision model integration (descriptions, tags, colors, scene type, quality score)
- **Multilingual AI descriptions** — separate EN/FI columns with Alembic migration
- **GPS proximity search** — find photos taken near a location with adjustable radius
- **Time proximity search** — find photos taken around the same time (±1min to ±7days)
- **Keyboard shortcuts** — Enter (keep), Backspace (reject), arrows (navigate), Esc (close)
- **Stats page** — timeline, camera breakdown, status distribution, clickable drill-down
- **Video support** — playback in preview, thumbnail extraction, separate video/photo counts
- **Folder browser** — expandable folder tree filter, breadcrumb navigation, exclude folders
- **Live indexing log** — real-time progress with AI results, speed metrics, remaining time
- **Duplicate UI improvements** — pHash distance display, smart recommendations, paginated API

### Fixed
- Cloud file eviction after metadata extraction
- EXIF orientation in thumbnails
- SQLite connection pool timeout under load
- Stale running flag preventing indexer restart
- Pending images stuck in wrong state

### Changed
- Duplicate API paginated (10000x faster for large collections)
- Parallel AI + metadata processing with semaphore concurrency
- Producer-consumer pipeline with 15 workers for metadata

## [0.1.0] - 2026-03-08

### Added
- Initial release
- **FastAPI backend** with async SQLAlchemy 2.0 + SQLite
- **React SPA frontend** with Tailwind CSS
- **Image scanning** — recursive folder scanning with EXIF extraction
- **Thumbnail generation** — 300px JPEG thumbnails
- **Perceptual hashing** — pHash + dHash for similarity detection
- **Duplicate detection** — union-find algorithm with pHash + burst detection
- **Full-text search** — SQLite FTS5 on file names
- **Cloud integration** — macOS iCloud/OneDrive file eviction after processing
- **Settings persistence** — stored in SQLite settings table
- **CLI tools** — scan, index, add folders, backup, status
- **WebSocket** — live indexing progress updates
