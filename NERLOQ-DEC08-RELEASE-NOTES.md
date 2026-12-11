# NERLOQ — December 8 release update

## Included changes

- YouTube link embeds request HD playback (`vq=hd1080`, `hd=1`) and enable the YouTube IFrame player API. The feed now exposes a sound toggle for YouTube embeds; sound can require a tap because browsers restrict audible autoplay.
- The one-to-one chat now inherits the app theme instead of forcing a white surface.
- Settings now includes Dark, Light, and System themes. The selected preference is stored locally and System follows the device color scheme.
- Inbox includes a Blocked filter with blocked-account listing and Unblock actions. The existing Settings blocked-account list is retained.
- Inbox data uses short-lived request caching with socket invalidation. Message sends appear optimistically, then reconcile with the server response. Message read receipts are batched into one realtime event instead of one event per unread message.
- Conversation/message indexes and the conversation list sort index were updated to better match the query patterns.
- Socket.IO async event handlers and connection setup now catch their own promise failures so a transient database error in a realtime handler does not become an unhandled process rejection.
- One-to-one chat has working voice/video call actions that open dedicated call screens. Incoming calls are routed to a dedicated incoming-call screen; LiveKit handles media transport and short-lived tokens are signed by the API.

## Install and configure

From the project root, run `npm install` to install the newly declared `livekit-client` workspace dependency and synchronize `package-lock.json`. Then run `npm run build`.

For calls, add `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` to the API environment. See `CALLS-SETUP.md`.

The archive deliberately excludes `.env` files, credentials, `node_modules`, build output, and Git metadata. Keep your current `.env` files; do not replace them with this archive.

## Validation performed while preparing this archive

- All 80 TypeScript/TSX source files passed a TypeScript syntax/transpile check.
- Package JSON and package-lock JSON parsed successfully.
- YouTube embed helper was exercised to confirm HD, IFrame API, autoplay, and muted-start parameters.
- A full project typecheck/build could not be run in the preparation environment because dependencies were not installed and npm registry DNS resolution was unavailable. Run `npm install` and `npm run build` in the target environment before production deployment.
