# NERLOQ video-processing worker

The API and video worker are separate long-running services. The API enqueues published cloud-backed videos in the `nerloq-video-processing` BullMQ queue. The worker consumes that queue, downloads the original media from the configured S3/R2-compatible bucket, runs FFmpeg, and writes HLS renditions back to the same bucket.

## Playback readiness

The worker encodes the lowest available rendition first (normally 360p). It uploads that rendition's segments, then its variant playlist, and only then publishes the master playlist and marks the video `ready`. Higher renditions are encoded and added afterward. A failure while creating an optional higher rendition does not delete the already-published baseline or make the video unavailable. HLS playlists are served with revalidation headers so clients do not retain an outdated master playlist; immutable segment files can be cached.

## Run locally

1. Configure the root `.env` with the same MongoDB, Redis and media-storage values used by the API.
2. Ensure FFmpeg is installed and `FFMPEG_BINARY` points to it (default: `ffmpeg`).
3. Build the workspaces with `npm run build`.
4. Start the worker with `npm run start:video-worker`.

Run the API separately with `npm start` or `npm run dev:api`.

## Container deployment

Build the worker image from the repository root:

```bash
docker build -f Dockerfile.worker -t nerloq-video-worker .
```

Run it as a persistent worker/container process, not as a request/response serverless function. Set the following environment values in the hosting platform's secret/environment manager; do not put production secrets in Git:

- `NODE_ENV=production`
- `NERLOQ_SERVICE_ROLE=video-worker` (already set by `Dockerfile.worker`)
- `MONGODB_URI` and `MONGODB_DATABASE`
- `REDIS_URL` and `REDIS_REQUIRED=true`
- `COOKIE_SECURE=true` (shared production config validation requires it even though the worker exposes no cookie-based HTTP routes)
- `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (independent secrets, at least 32 characters each; required by shared config validation)
- `MEDIA_STORAGE_PROVIDER=s3` or `r2`
- `MEDIA_STORAGE_BUCKET`, `MEDIA_STORAGE_REGION`, `MEDIA_STORAGE_ACCESS_KEY`, and `MEDIA_STORAGE_SECRET_KEY`
- `MEDIA_STORAGE_ENDPOINT` when using R2 or a non-AWS S3-compatible endpoint
- `FFMPEG_BINARY=ffmpeg` unless FFmpeg is installed elsewhere in the image

The worker must use the same MongoDB database, Redis instance, and media bucket as the API. It does not need a public HTTP URL or an inbound port. Keep at least one worker instance running. Queue concurrency is deliberately set to one per worker process to limit CPU and memory pressure; scale only after measuring the host's FFmpeg capacity.

## Operational checks

A healthy worker logs `NERLOQ video processing worker started.` at startup and logs completed/failed job IDs. Confirm Redis connectivity, MongoDB connectivity, object-storage read/write permissions, and FFmpeg availability from the worker logs. The API root route is not a health endpoint; use the API's configured health route for API checks.
