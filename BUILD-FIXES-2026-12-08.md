# NERLOQ build fixes — 8 December 2026

This archive corrects the build failures reported when compiling the production-complete source on Termux.

## Changes

- Removed stale TypeScript incremental build caches from the release archive.
- Changed the root `npm run build` sequence to run the workspace clean scripts first, ensuring package declaration files are regenerated before the API is compiled.
- Moved the dated `routes.before-feed-shuffle-20261107-115603.ts` snapshot out of `apps/api/src` and retained it under `.backups/api-source/`, so the TypeScript compiler does not compile an old route snapshot as active API code.
- Updated the LiveKit JWT name claim to be included in the `SignJWT` payload, compatible with the installed `jose` API and TypeScript definitions.
- Made Socket.IO room-leave promise handling safe for the `void | Promise<void>` return type and for rejected asynchronous operations.

## Install and build

Run `npm install` if dependencies are not installed, then run:

```bash
npm run build
```

The root build now clears stale workspace output and caches before building shared, validation, config, API, and web in order.

## Important verification note

The archive contents and package JSON were checked. A complete TypeScript production build could not be run in the archive-preparation environment because dependency installation from the npm registry timed out. Run `npm run build` on the Termux installation before deployment.

Keep your existing `.env` files outside this archive. Do not share secrets when asking for support.
