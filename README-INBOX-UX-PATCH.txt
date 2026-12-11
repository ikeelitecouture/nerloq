NERLOQ INBOX UX PATCH

This patch changes only:
- apps/web/src/features/platform/InboxScreen.tsx
- apps/web/src/index.css

Changes:
- Inbox no longer auto-opens the first conversation.
- Conversation list is the initial inbox view.
- Mobile view switches between conversation list and selected conversation.
- A Back to chats control returns to the list.
- A Home link returns to /home.

Apply from the NERLOQ project root:
  unzip -o NERLOQ-INBOX-WHATSAPP-UX-PATCH-20261107.zip

Then build:
  npm run build --workspace=@nerloq/web

No .env files, credentials, databases, user media, or existing account data are included or changed.
