# NERLOQ — Feed Cycle Refresh and Creator Publish Repair

## Feed refresh behaviour

- A video becomes consumed for the current feed cycle when playback actually starts (`playing` event). An active YouTube embed or image post is recorded when its active media loads.
- Consumed video IDs are stored per signed-in viewer and feed type in local storage, so the list survives page refreshes and returning to the app on the same browser/device.
- Loading a page of videos does not mark those videos consumed.
- Pressing Refresh asks the API for a newly shuffled page while excluding consumed IDs. Videos that were loaded but never started remain eligible and can appear in the new order.
- Infinite-scroll pagination excludes both consumed IDs and videos already loaded in the current page, preventing duplicates without consuming those videos.
- When no eligible videos remain, the API starts a new cycle for either feed and tells the client to clear its consumed-ID list.
- The feed query uses POST so a large consumed-ID list can be sent in the request body rather than a long URL. GET remains supported for existing callers.
- For You pages retain the existing creator-priority/discovery cohort selection and shuffle the selected page before returning it.

## Creator publishing

- Successful publishing clears the selected media, YouTube URL, cover, caption, privacy, comments option, and success/error state.
- The creator is redirected to `/home` after successful publication.
- The file input is remounted after publishing so selecting the same file again works normally.

## Files changed

- `apps/web/src/features/platform/VideoFeed.tsx`
- `apps/web/src/features/platform/PlatformScreen.tsx`
- `apps/web/src/lib/api.ts`
- `apps/web/src/index.css`
- `apps/api/src/features/videos/routes.ts`
- `apps/api/src/features/videos/recommendation-ranking.ts`
- `apps/api/src/features/videos/recommendation-ranking.test.ts`
- `apps/api/src/features/videos/routes.test.ts`
- `packages/shared/src/index.ts`

## Verification performed in this environment

- TypeScript/TSX transpilation syntax checks passed for all changed TypeScript files.
- The creator cohort 60/40 selection and shuffle permutation smoke tests passed.
- Full workspace typecheck and production build were not run: dependency installation could not complete because the npm registry DNS lookup failed (`EAI_AGAIN`). Run `npm run typecheck` and `npm run build` after applying this update in the existing Termux workspace.

## Refresh-pattern replay correction (V3)

- The first complete cycle now learns the actual number of started videos between manual refreshes. For the example in the request, the learned sequence is `5 → 2 → 3`.
- At the end of that cycle, the API starts the next cycle using the first learned batch size. Subsequent manual refreshes request the next learned batch size; after the last batch, the next cycle starts again at the first size.
- The API accepts `cycleResetLimit` and applies it only when it actually resets an exhausted feed. This lets the reset response begin with the correct first batch rather than the default ten.
- Historical playback telemetry remains available to ranking but is no longer a hard exclusion. Only IDs consumed in the current client-side cycle are excluded, so a completed cycle can replay its videos.
- The learned pattern and current batch position are stored separately for each viewer and feed type and survive browser reloads.

### Manual acceptance scenario

With exactly ten eligible videos:

1. Start five videos, then refresh: the remaining five should be returned; the first five should not return.
2. Start two of those five, then refresh: the remaining three should be returned.
3. Start the remaining three, then refresh: the cycle is exhausted and the next cycle should start with five videos.
4. Start those five, refresh: the next batch should contain two.
5. Start those two, refresh: the next batch should contain three.
6. Start those three, refresh: the next cycle should again start with five.
7. Repeat the test after reloading the browser; the consumed IDs, pattern and current pattern position should persist.
8. Separately, scroll through all ten without pressing refresh; pagination must remain available and the app must not artificially stop at the learned batch boundary.
