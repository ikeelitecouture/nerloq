# NERLOQ HLS playback patch

This patch contains two modified source files from the supplied NERLOQ-LATEST.zip snapshot.

## Files

- `apps/api/src/features/videos/routes.ts`
  - Returns the HLS manifest URL only after processing is marked ready and a master manifest key exists.
  - Adds an authenticated/visibility-checked HLS playlist and segment route.
  - Restricts HLS paths to safe playlist/segment filenames under the video's own HLS prefix.
  - Avoids an extra storage HEAD request for every HLS segment.
  - Uses immutable one-day caching for public HLS assets and no-store for restricted assets.

- `apps/web/src/features/platform/VideoFeed.tsx`
  - Uses hls.js for browsers that need Media Source Extensions.
  - Uses native HLS where supported.
  - Enables credentialed requests so existing private/follower access checks continue to work.
  - Limits buffering and only starts segment loading for the active video.
  - Falls back to the original MP4 path when HLS is unavailable or fails.

## Important deployment notes

1. This patch does not alter the worker, storage credentials, upload format, database schema, or existing MP4 route.
2. HLS playback will only be used for videos whose worker has already generated HLS and set `processingStatus: "ready"` with `playbackManifestKey`.
3. Videos without a ready HLS manifest continue using MP4.
4. The uploaded snapshot already includes the `hls.js` dependency, so no dependency installation should be needed.
5. Run the complete root build before deploying. Then test a known HLS-ready public video, a restricted video, an older MP4-only video, and a browser/device where native HLS is supported.
6. This patch was syntax-transpiled for the two modified TypeScript files in the audit environment. A full TypeScript workspace build and live playback test were not possible here because the archive did not include installed `node_modules` or deployment credentials.

## YouTube links

The project already contains `apps/web/src/lib/external-video.ts`, which safely recognizes YouTube and Vimeo URLs and produces official privacy-enhanced embed URLs. However, it is not connected to the create/publish workflow or the persisted video model. This patch does not pretend that YouTube publishing is complete. Proper support needs an external-video post type/API path and a player card that uses the official YouTube embed, while retaining normal NERLOQ captions, privacy and moderation controls. It must embed the original YouTube player rather than download/rehost YouTube media.
