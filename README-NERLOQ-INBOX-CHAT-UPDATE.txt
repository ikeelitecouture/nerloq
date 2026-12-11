NERLOQ — INBOX / FULL-SCREEN CHAT UPDATE
========================================

Apply this update to the existing NERLOQ workspace. It preserves the existing
React Router, Fastify, MongoDB, Socket.IO and media-storage architecture.

WHAT CHANGED
------------

1. Inbox conversation rows now navigate to /inbox/:conversationId, which renders
   a dedicated full-screen one-to-one page directly. It no longer renders the
   chat inside PlatformScreen's split Inbox pane. The Inbox list hides the
   unused right-hand pane and now includes conversation search and All / Unread
   filters.

2. The chat page:
   - Opens at the latest message when there is no unread message.
   - Finds the earliest unread message, loads older pages if needed, and shows
     a thin Unread messages divider at that point.
   - Marks inbound messages read on opening the conversation. The read state is
     stored by the API, so leaving and reopening does not recreate the old
     unread divider.
   - Provides a floating jump-to-latest arrow when the user scrolls upward.
   - Keeps the composer at the bottom and returns to the bottom after sending.
   - Supports Shift+Enter for a new line and Enter to send.
   - Supports long-press / context-menu actions, double-tap heart reaction,
     persistent reactions, replies with a stored replyToMessageId, copy,
     forwarding to another existing conversation, and deleting your own
     messages.
   - Supports message requests with Accept / Decline.
   - Supports image, video, audio, PDF, text and Office document attachments
     up to 25 MB through the existing configured local or cloud media storage.
     Attachment reads require conversation membership.

3. Messaging backend:
   - Returns the earliest unread message ID before marking unread messages read.
   - Persists message reactions.
   - Persists reply references.
   - Adds authenticated attachment upload and read endpoints.
   - Registers multipart only once across the video and messaging route plugins.

4. External video playback:
   - YouTube, Vimeo and Dailymotion links use their provider embed players.
   - Direct MP4, WebM, OGV and OGG links use the native video player.
   - The active feed video requests autoplay in muted mode, with provider/native
     controls available. Actual autoplay still depends on browser/provider
     policy and the video being the active feed item.
   - Arbitrary websites are not embedded as iframes.

5. Reduced overbranding in video labels and chat status copy.

IMPORTANT SCOPE NOTES
---------------------

- LiveKit has intentionally NOT been added in this update, as requested.
  Voice/video call controls remain disabled until the user's LiveKit settings
  are integrated and the server token endpoint/client room flow are built.
- Inbox-level persistent pin/archive/mute/clear-chat controls and user reporting
  are not included in this update. No fake buttons were added for those actions.
- The forward action sends a clearly labelled forwarded text copy; it does not
  yet preserve a rich original-message provenance object.
- Search currently searches messages already loaded into the open conversation.
- Attachments use the current project's configured media storage. A previously
  observed upstream S3 InternalError can still prevent cloud attachment reads;
  this update does not repair the cloud provider/account itself.

INSTALL
-------

Extract the ZIP into the existing ~/NERLOQ/nerloq directory and allow file
replacement. Then run:

  cd ~/NERLOQ/nerloq
  npm run build

Do not replace your .env files. This update does not require new environment
variables or new npm packages.

VALIDATION
----------

All changed TypeScript/TSX files passed a TypeScript syntax-transpile check.
A full workspace typecheck/build could not be completed in the packaging
environment because npm dependency installation timed out while contacting the
package registry; the uploaded archive also omitted package dist artifacts.
Run `npm run build` in the Termux workspace after applying the patch and send
the complete error output if any error remains.
