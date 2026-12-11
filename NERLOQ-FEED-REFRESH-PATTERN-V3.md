# NERLOQ Feed Refresh Pattern — V3

This update corrects the exhausted-cycle replay behaviour.

For a ten-video example where the viewer starts five videos, refreshes, starts two, refreshes, then starts the final three and refreshes, NERLOQ learns the sequence `5 → 2 → 3`. Once the ten-video pool is exhausted, the next cycle begins with five; the next refresh advances to two; the next refresh advances to three; and the next exhausted refresh returns to five again.

The learned pattern, current position, consumed IDs, and IDs started since the last refresh are stored per viewer and feed type in local storage. Existing v2 consumed-ID arrays are migrated automatically.

The API receives a `cycleResetLimit`, which is applied only when the feed is genuinely exhausted. Historical watch telemetry remains a ranking signal and no longer permanently excludes videos, allowing videos to return in later cycles.

Pagination remains available so a viewer can continue scrolling through the full feed without pressing Refresh. Merely loaded videos are not marked consumed; playback start is the consumption event.

## Changed files

- `apps/web/src/features/platform/VideoFeed.tsx`
- `apps/web/src/lib/api.ts`
- `apps/api/src/features/videos/routes.ts`
- `apps/api/src/features/videos/routes.test.ts`
- `NERLOQ-FEED-CYCLE-REFRESH-UPDATE.md`

## Verification

- TypeScript/TSX transpilation syntax checks passed for all four changed TypeScript files.
- The full workspace typecheck and production build still need to be run in the existing Termux workspace, where the project's dependencies are installed.
