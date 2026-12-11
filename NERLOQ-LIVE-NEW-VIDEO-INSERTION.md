# NERLOQ live new-video insertion

## Behavior
- When a video is published, the API broadcasts a generic `video:feed:changed` realtime event. The web client immediately checks for newly published eligible videos.
- A 5-second polling fallback and visibility-resume check cover missed realtime events or temporary socket disconnections.
- The API returns only published videos created after a timestamp watermark, applying the same privacy, follow, block, and mute visibility rules as the normal feed.
- New videos are sorted newest-first and inserted immediately after the currently active video. The current video is not interrupted.
- Already loaded or consumed IDs are excluded, so overlap between polling windows cannot duplicate cards.
- New uploads are not marked consumed until playback starts.
- A live-upload check never triggers a cycle reset. Normal feed refresh starts a complete new cycle only after all eligible current-cycle videos have been consumed; it does not replay old 5/2/3 batch sizes.

## Notes
Live discovery uses Socket.IO invalidation plus polling fallback. With a connected socket, the feed checks immediately after a publish event; if the socket is unavailable, the fallback checks every 5 seconds. The new eligible video is inserted immediately after the currently active card, without interrupting playback. Background tabs pause polling and check immediately when visible again.
