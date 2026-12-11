# NERLOQ voice and video calls

NERLOQ now includes separate voice-call and video-call screens backed by LiveKit. Call tokens are minted by the API; the LiveKit API secret is never sent to the browser.

## Server environment

Add these variables to the API runtime environment (the root `.env` for local development, or the backend service's environment settings in production):

```dotenv
LIVEKIT_URL=wss://YOUR-PROJECT.livekit.cloud
LIVEKIT_API_KEY=YOUR_LIVEKIT_API_KEY
LIVEKIT_API_SECRET=YOUR_LIVEKIT_API_SECRET
```

Use the WebSocket URL from your LiveKit project. Keep `LIVEKIT_API_SECRET` server-side only. Do not prefix it with `VITE_` and do not put it in frontend environment variables.

## Install the browser SDK

The build environment used to prepare this source archive could not reach the npm registry. The web workspace dependency is declared in `apps/web/package.json`; refresh the lockfile and install it from the project root with:

```bash
npm install
```

Then build normally:

```bash
npm run build
```

## Call behavior

- Calls are available from an accepted one-to-one conversation.
- Voice and video calls use separate full-screen routes.
- The receiver gets an incoming-call screen while connected to NERLOQ realtime events.
- Microphone and camera permissions are requested only when the user starts or accepts a call.
- Calls require HTTPS in production (or localhost for local development), a reachable LiveKit WSS endpoint, and valid credentials.
- A browser may require the user to tap the audio prompt before remote audio can play.
