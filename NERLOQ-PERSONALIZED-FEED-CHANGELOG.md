# NERLOQ Personalized Video Feed Update

## Included changes

- For You now samples a larger pool of eligible published videos before ranking, rather than scoring only the first small random batch.
- The page targets a 60/40 split: followed or high-affinity creators first, with relevant discovery videos filling the remainder. When a cohort has too few available videos, the other cohort fills the page.
- Priority and discovery cohorts are spread across creators to reduce single-creator dominance.
- Ranking uses real watch duration/completion/skip signals, likes, saves, reposts, comments, creator follows, creator-profile visits, video hashtags, recency and engagement.
- Creator-profile visits are stored privately per viewer/creator pair. Visit records expire after 180 days without a new visit; ranking considers visits from the last 90 days.
- The client remembers served video IDs in session storage and sends exclusions on refresh and pagination. The API also excludes recent watch-history videos. When no eligible unseen videos remain, the For You feed starts another cycle.
- Playback now defaults to sound enabled. If a browser rejects autoplay with sound, the local video player retries muted. The user can enable **Start videos muted** in Settings.
- A one-time MongoDB migration is included for existing settings records: `npm run migrate:unmuted-default`.

## API additions

- `POST /api/v1/profiles/:username/visit` records an authenticated creator-profile visit, subject to profile privacy and block rules.
- Existing `GET /api/v1/feed` accepts the existing `excludeVideoIds` query parameter and now uses it for refresh as well as pagination.

## Verification performed in this environment

- The standalone recommendation selector compiled with the globally available TypeScript compiler.
- A Node smoke test verified a 10-item page returns six priority videos, four discovery videos, and two priority videos from each of three followed creators.
- The migration script passed `node --check`; `package.json` parsed successfully.
- Full workspace typecheck/build and database integration tests could not be run here because this uploaded source archive intentionally excludes `node_modules`, and `npm ci` did not complete in this environment. Run the project typecheck, tests and build after installing dependencies in the NERLOQ workspace before deployment.
