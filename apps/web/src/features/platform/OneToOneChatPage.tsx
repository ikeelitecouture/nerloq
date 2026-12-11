import React from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowDown, ArrowLeft, Check, CheckCheck, Copy, Forward, MoreVertical,
  Paperclip, Phone, Reply, Search, Send, Smile, Trash2, Video, X,
  FileText, LoaderCircle, UserRound
} from "lucide-react";
import { format } from "date-fns";
import type { Message } from "@nerloq/shared";
import { api, resolveMediaUrl, type MessagePage } from "../../lib/api";
import { useAuth } from "../auth/AuthContext";
import { useRealtime } from "./RealtimeContext";

type ChatAction = "reply" | "react" | "copy" | "forward" | "delete";
const REACTIONS = ["❤️", "😂", "😮", "😢", "👍", "🔥"];

export function OneToOneChatPage(): React.JSX.Element {
  const { conversationId = "" } = useParams<{ conversationId: string }>();
  const navigate = useNavigate();
  const realtime = useRealtime();
  const { state } = useAuth();
  const currentUserId = state.status === "signed-in" ? state.user.id : "";
  const [thread, setThread] = React.useState<MessagePage | null>(null);
  const [draft, setDraft] = React.useState("");
  const [replyTo, setReplyTo] = React.useState<Message | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [loadingOlder, setLoadingOlder] = React.useState(false);
  const [hasMore, setHasMore] = React.useState(false);
  const [error, setError] = React.useState("");
  const [typing, setTyping] = React.useState(false);
  const [online, setOnline] = React.useState(false);
  const [menuMessage, setMenuMessage] = React.useState<string | null>(null);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [headerMenu, setHeaderMenu] = React.useState(false);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchTerm, setSearchTerm] = React.useState("");
  const [reactionTarget, setReactionTarget] = React.useState<string | null>(null);
  const [forwardTarget, setForwardTarget] = React.useState<string | null>(null);
  const [conversations, setConversations] = React.useState<readonly import("../../lib/api").ConversationSummary[]>([]);
  const [notice, setNotice] = React.useState("");
  const [showDown, setShowDown] = React.useState(false);
  const [unreadBoundaryId, setUnreadBoundaryId] = React.useState<string | null>(null);
  const [attachmentBusy, setAttachmentBusy] = React.useState(false);
  const [attachmentProgress, setAttachmentProgress] = React.useState(0);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const bottomRef = React.useRef<HTMLDivElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const cursorRef = React.useRef<string | null>(null);
  const typingTimer = React.useRef<number | null>(null);
  const longPressTimer = React.useRef<number | null>(null);
  const initialPositioned = React.useRef(false);
  const peerIdRef = React.useRef("");

  const load = React.useCallback(async (silent = false) => {
    if (!conversationId) return;
    if (!silent) setLoading(true);
    setError("");
    try {
      let result = await api.messages(conversationId);
      const boundary = result.unreadBoundaryId ?? null;
      let items = [...result.items];
      let cursor = result.pagination.cursor;
      let more = result.pagination.hasMore;
      let safetyPages = 0;
      while (boundary && !items.some(item => item.id === boundary) && more && cursor && safetyPages < 20) {
        const older = await api.messages(conversationId, cursor);
        items = [...older.items, ...items];
        cursor = older.pagination.cursor;
        more = older.pagination.hasMore;
        safetyPages += 1;
      }
      result = { ...result, items, pagination: { ...result.pagination, cursor, hasMore: more } };
      setThread(result);
      cursorRef.current = cursor;
      setHasMore(more);
      setUnreadBoundaryId(current => current ?? boundary);
      peerIdRef.current = result.conversation.peer?.id ?? "";
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "This conversation could not be opened.");
    } finally { if (!silent) setLoading(false); }
  }, [conversationId]);

  React.useEffect(() => { void load(); }, [load]);
  React.useEffect(() => () => {
    if (typingTimer.current !== null) window.clearTimeout(typingTimer.current);
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current);
  }, []);
  React.useEffect(() => {
    if (state.status === "signed-out") navigate("/login", { replace: true });
  }, [navigate, state.status]);

  React.useEffect(() => {
    if (!thread || initialPositioned.current) return;
    const id = window.requestAnimationFrame(() => {
      const boundary = unreadBoundaryId ? document.getElementById(`unread-${unreadBoundaryId}`) ?? document.getElementById(`message-${unreadBoundaryId}`) : null;
      if (boundary) boundary.scrollIntoView({ block: "start", behavior: "auto" });
      else bottomRef.current?.scrollIntoView({ block: "end", behavior: "auto" });
      initialPositioned.current = true;
    });
    return () => window.cancelAnimationFrame(id);
  }, [thread, unreadBoundaryId]);

  React.useEffect(() => {
    initialPositioned.current = false;
    setThread(null); setUnreadBoundaryId(null); setReplyTo(null);
  }, [conversationId]);

  React.useEffect(() => {
    if (!realtime || !conversationId) return;
    const onMessage = (event: { conversationId?: string }) => {
      if (event.conversationId !== conversationId) return;
      api.invalidateInboxCache(conversationId);
      const node = scrollRef.current;
      const wasNearBottom = !node || node.scrollHeight - node.scrollTop - node.clientHeight < 180;
      void load(true).then(() => {
        if (wasNearBottom) requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }));
      });
    };
    const onRead = (event: { conversationId?: string; readerId?: string; readAt?: string }) => {
      if (event.conversationId !== conversationId || event.readerId !== peerIdRef.current || !event.readAt) return;
      setThread(current => current ? { ...current, items: current.items.map(item => item.sender.id === currentUserId && !item.readAt ? { ...item, readAt: event.readAt! } : item) } : current);
    };
    const onUpdated = (event: { conversationId?: string; messageId?: string; readAt?: string; deletedAt?: string; reactions?: { userId: string; emoji: string }[] }) => {
      if (event.conversationId !== conversationId) return;
      if (event.messageId && event.readAt) {
        setThread(current => current ? { ...current, items: current.items.map(item => item.id === event.messageId ? { ...item, readAt: event.readAt! } : item) } : current);
      } else if (event.messageId && event.deletedAt) {
        setThread(current => current ? { ...current, items: current.items.map(item => item.id === event.messageId ? { ...item, text: null, deletedAt: event.deletedAt! } : item) } : current);
      } else if (event.messageId && event.reactions) {
        setThread(current => current ? { ...current, items: current.items.map(item => item.id === event.messageId ? { ...item, reactions: event.reactions ?? item.reactions ?? [] } : item) } : current);
      } else void load();
    };
    const onTyping = (event: { conversationId?: string; userId?: string; typing?: boolean }) => {
      if (event.conversationId === conversationId && event.userId === peerIdRef.current) setTyping(Boolean(event.typing));
    };
    const onPresence = (event: { userId?: string; online?: boolean }) => {
      if (event.userId === peerIdRef.current) setOnline(Boolean(event.online));
    };
    realtime.emit("conversation:join", { conversationId });
    realtime.on("message:new", onMessage);
    realtime.on("message:updated", onUpdated);
    realtime.on("messages:read", onRead);
    realtime.on("typing:update", onTyping);
    realtime.on("presence:update", onPresence);
    return () => {
      realtime.emit("conversation:leave", { conversationId });
      realtime.off("message:new", onMessage);
      realtime.off("message:updated", onUpdated);
      realtime.off("messages:read", onRead);
      realtime.off("typing:update", onTyping);
      realtime.off("presence:update", onPresence);
    };
  }, [conversationId, load, realtime]);

  React.useEffect(() => {
    if (!searchOpen || !searchTerm.trim()) return;
    const first = thread?.items.find(message => (message.text ?? "").toLowerCase().includes(searchTerm.toLowerCase()));
    if (first) document.getElementById(`message-${first.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [searchOpen, searchTerm, thread]);

  function handleScroll() {
    const node = scrollRef.current;
    if (!node) return;
    setShowDown(node.scrollHeight - node.scrollTop - node.clientHeight > 240);
  }

  async function loadOlder() {
    if (!hasMore || loadingOlder || !cursorRef.current || !thread) return;
    const node = scrollRef.current;
    const oldHeight = node?.scrollHeight ?? 0;
    setLoadingOlder(true);
    try {
      const page = await api.messages(conversationId, cursorRef.current);
      setThread(current => current ? { ...page, items: [...page.items, ...current.items] } : page);
      cursorRef.current = page.pagination.cursor;
      setHasMore(page.pagination.hasMore);
      requestAnimationFrame(() => { if (node) node.scrollTop = node.scrollHeight - oldHeight; });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Earlier messages could not be loaded."); }
    finally { setLoadingOlder(false); }
  }

  function changeDraft(value: string) {
    setDraft(value);
    if (realtime?.connected && thread?.conversation.requestStatus === "accepted") {
      realtime.emit("typing:update", { conversationId, typing: true });
      if (typingTimer.current !== null) window.clearTimeout(typingTimer.current);
      typingTimer.current = window.setTimeout(() => realtime.emit("typing:update", { conversationId, typing: false }), 1100);
    }
  }

  async function blockPeer() {
    if (!peer?.id) return;
    setBusy(true);
    try {
      await api.block(peer.id, true);
      navigate("/inbox", { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "This account could not be blocked.");
    } finally { setBusy(false); setHeaderMenu(false); }
  }

  async function unblockPeer() {
    if (!peer?.id) return;
    setBusy(true); setError("");
    try { await api.block(peer.id, false); navigate("/inbox", { replace: true }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "This account could not be unblocked."); }
    finally { setBusy(false); }
  }

  async function deleteChat() {
    setBusy(true); setError("");
    try { await api.deleteConversation(conversationId); navigate("/inbox", { replace: true }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "This chat could not be deleted."); }
    finally { setBusy(false); }
  }

  async function resolveRequest(accept: boolean) {
    setBusy(true); setError("");
    try {
      if (accept) {
        await api.acceptMessageRequest(conversationId);
        await load();
        setNotice("Message request accepted.");
      } else {
        await api.declineMessageRequest(conversationId);
        navigate("/inbox", { replace: true });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The message request could not be updated.");
    } finally { setBusy(false); }
  }

  async function send() {
    const text = draft.trim();
    if (!text || busy || !thread || thread.conversation.requestStatus !== "accepted" || state.status !== "signed-in") return;
    const optimisticId = `optimistic-${crypto.randomUUID()}`;
    const optimistic: Message = {
      id: optimisticId,
      conversationId,
      sender: { id: state.user.id, username: state.user.username, displayName: state.user.displayName, avatarUrl: state.user.avatarUrl, verified: state.user.verified },
      type: "text",
      text,
      attachments: [],
      replyToMessageId: replyTo?.id ?? null,
      createdAt: new Date().toISOString(),
      editedAt: null,
      deletedAt: null,
      readAt: null,
      reactions: [],
    };
    setBusy(true); setError("");
    setDraft(""); setReplyTo(null);
    setThread(current => current ? { ...current, items: [...current.items, optimistic] } : current);
    requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }));
    if (typingTimer.current !== null) window.clearTimeout(typingTimer.current);
    realtime?.emit("typing:update", { conversationId, typing: false });
    try {
      const result = await api.sendMessage(conversationId, text, optimistic.replyToMessageId ?? undefined);
      setThread(current => current ? { ...current, items: [...current.items.filter(item => item.id !== optimisticId && item.id !== result.message.id), result.message] } : current);
      requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }));
    } catch (cause) {
      setThread(current => current ? { ...current, items: current.items.filter(item => item.id !== optimisticId) } : current);
      setDraft(text);
      setError(cause instanceof Error ? cause.message : "Message could not be sent.");
    } finally { setBusy(false); }
  }

  async function removeMessage(messageId: string) {
    setBusy(true);
    try { await api.deleteMessage(messageId); setThread(current => current ? { ...current, items: current.items.map(item => item.id === messageId ? { ...item, text: null, deletedAt: new Date().toISOString() } : item) } : current); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Message could not be removed."); }
    finally { setBusy(false); setMenuOpen(false); }
  }

  function act(action: ChatAction, message: Message) {
    setMenuOpen(false); setMenuMessage(null);
    if (action === "reply") { setReplyTo(message); document.querySelector<HTMLTextAreaElement>(".one-chat-composer textarea")?.focus(); }
    if (action === "react") setReactionTarget(message.id);
    if (action === "copy") {
      void navigator.clipboard?.writeText(message.text ?? "").then(() => setNotice("Message copied."));
    }
    if (action === "delete") void removeMessage(message.id);
    if (action === "forward") {
      void api.conversations().then(result => { setConversations(result.items); setForwardTarget(message.id); }).catch(cause => setError(cause instanceof Error ? cause.message : "Could not load chats."));
    }
  }

  async function toggleReaction(messageId: string, emoji = "❤️") {
    try {
      const result = await api.reactToMessage(messageId, emoji);
      setThread(current => current ? { ...current, items: current.items.map(item => item.id === messageId ? { ...item, reactions: result.reactions } : item) } : current);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Reaction could not be saved.");
    }
    setReactionTarget(null);
  }

  async function forwardMessage(targetId: string) {
    const message = thread?.items.find(item => item.id === forwardTarget);
    if (!message || !message.text) return;
    setBusy(true);
    try {
      await api.sendMessage(targetId, `Forwarded from ${message.sender.displayName}:\n${message.text}`);
      setNotice("Message forwarded.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Message could not be forwarded."); }
    finally { setBusy(false); setForwardTarget(null); }
  }

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    setAttachmentBusy(true); setAttachmentProgress(0); setError(""); setNotice("");
    try {
      for (const file of Array.from(files)) {
        const result = await api.uploadMessageAttachment(conversationId, file, setAttachmentProgress);
        setThread(current => current ? { ...current, items: [...current.items, result.message] } : current);
      }
      requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }));
      setNotice(files.length === 1 ? "Attachment sent." : `${files.length} attachments sent.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Attachment could not be sent.");
    } finally {
      setAttachmentBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const peer = thread?.conversation.peer;
  const messages = thread?.items ?? [];
  const visibleMessages = searchTerm.trim() ? messages.filter(item => (item.text ?? "").toLowerCase().includes(searchTerm.toLowerCase())) : messages;

  if (state.status === "loading") return <div className="boot-screen">Opening your conversation…</div>;
  if (state.status === "signed-out") return <div className="boot-screen">Taking you to sign in…</div>;

  if (thread?.conversation.blockedByMe) return <main className="one-chat-page" id="main-content">
    <header className="one-chat-header">
      <button className="one-chat-back" type="button" onClick={() => navigate("/inbox")} aria-label="Back to chats"><ArrowLeft size={21}/></button>
      <span className="one-chat-peer-avatar">{peer?.avatarUrl ? <img src={resolveMediaUrl(peer.avatarUrl)} alt=""/> : <UserRound size={20}/>}</span>
      <div className="one-chat-peer-copy"><strong>{peer?.displayName ?? "Blocked account"}</strong><small>Blocked account</small></div>
    </header>
    <section className="one-chat-blocked-actions" aria-label="Blocked account actions">
      <p>You blocked this account. Messaging and calls are unavailable until you unblock them.</p>
      <button type="button" disabled={busy} onClick={() => void unblockPeer()}>Unblock</button>
      <button type="button" className="danger" disabled={busy} onClick={() => void deleteChat()}>Delete chat</button>
    </section>
    {error && <div className="one-chat-inline-error" role="alert">{error}</div>}
  </main>;

  return <main className="one-chat-page" id="main-content">
    <header className="one-chat-header">
      <button className="one-chat-back" type="button" onClick={() => navigate("/inbox")} aria-label="Back to chats"><ArrowLeft size={21}/></button>
      <button type="button" className="one-chat-peer-avatar" onClick={() => peer?.username && navigate(`/u/${encodeURIComponent(peer.username)}`)} aria-label={`View ${peer?.displayName ?? "contact"} profile`} disabled={!peer?.username}>{peer?.avatarUrl ? <img src={resolveMediaUrl(peer.avatarUrl)} alt=""/> : <UserRound size={20}/>}<i className={online ? "online" : ""}/></button>
      <div className="one-chat-peer-copy"><strong>{peer?.displayName ?? "Conversation"}</strong><small>{typing ? "Typing…" : online ? "Online" : thread?.conversation.requestStatus === "pending" ? "Message request" : " "}</small></div>
      <div className="one-chat-header-actions">
        <button type="button" aria-label="Search in chat" onClick={() => setSearchOpen(value => !value)}><Search size={19}/></button>
        <button type="button" aria-label="Start voice call" title="Start voice call" disabled={!peer?.id || thread?.conversation.requestStatus !== "accepted"} onClick={() => navigate(`/calls/${encodeURIComponent(conversationId)}/${crypto.randomUUID()}/voice`, { state: { peer } })}><Phone size={18}/></button>
        <button type="button" aria-label="Start video call" title="Start video call" disabled={!peer?.id || thread?.conversation.requestStatus !== "accepted"} onClick={() => navigate(`/calls/${encodeURIComponent(conversationId)}/${crypto.randomUUID()}/video`, { state: { peer } })}><Video size={19}/></button>
        <button type="button" aria-label="More chat options" onClick={() => setHeaderMenu(value => !value)}><MoreVertical size={19}/></button>
      </div>
      {headerMenu && <div className="one-chat-header-menu">
        <button onClick={() => { setHeaderMenu(false); setSearchOpen(true); }}>Search in chat</button>
        {peer?.username && <button onClick={() => { setHeaderMenu(false); navigate(`/u/${encodeURIComponent(peer.username)}`); }}>View contact</button>}
        {peer?.id && <button className="danger" disabled={busy} onClick={() => void blockPeer()}>Block account</button>}
      </div>}
    </header>

    {searchOpen && <div className="one-chat-search"><Search size={16}/><input value={searchTerm} onChange={event => setSearchTerm(event.target.value)} placeholder="Search messages…"/><button onClick={() => { setSearchTerm(""); setSearchOpen(false); }} aria-label="Close search"><X size={17}/></button></div>}

    <section className="one-chat-messages" ref={scrollRef} onScroll={handleScroll} aria-label="Messages">
      {loading ? <div className="one-chat-loading"><LoaderCircle size={20}/> Loading messages…</div> : error && !thread ? <div className="one-chat-error">{error}<button onClick={() => void load()}>Try again</button></div> : <>
        {hasMore && <button className="one-chat-load-older" onClick={() => void loadOlder()} disabled={loadingOlder}>{loadingOlder ? "Loading…" : "Load earlier messages"}</button>}
        {messages.length === 0 && <div className="one-chat-empty"><span><Smile size={26}/></span><strong>Start the conversation</strong><small>Send a message to get things going.</small></div>}
        {visibleMessages.map((message, index) => {
          const own = message.sender.id === currentUserId;
          const previous = visibleMessages[index - 1];
          const showDate = !previous || new Date(previous.createdAt).toDateString() !== new Date(message.createdAt).toDateString();
          const isUnread = message.id === unreadBoundaryId;
          const reply = message.replyToMessageId ? messages.find(item => item.id === message.replyToMessageId) : null;
          return <React.Fragment key={message.id}>
            {showDate && <div className="one-chat-date"><span>{format(new Date(message.createdAt), "MMMM d, yyyy")}</span></div>}
            {isUnread && <div id={`unread-${message.id}`} className="one-chat-unread-divider"><span/>Unread messages<span/></div>}
            <article id={`message-${message.id}`} className={`one-chat-message ${own ? "is-own" : "is-peer"}`} onTouchStart={() => { longPressTimer.current = window.setTimeout(() => { setMenuMessage(message.id); setMenuOpen(true); }, 520); }} onTouchEnd={() => { if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current); }} onTouchMove={() => { if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current); }} onContextMenu={event => { event.preventDefault(); setMenuMessage(message.id); setMenuOpen(true); }}>
              <div className="one-chat-bubble" onDoubleClick={() => void toggleReaction(message.id)}>
                {reply && <div className="one-chat-reply-preview"><strong>{reply.sender.displayName}</strong><span>{reply.text ?? "Message removed"}</span></div>}
                {message.deletedAt ? <em>This message was deleted</em> : <p>{message.text}</p>}
                {message.attachments?.map(file => <div className="one-chat-attachment" key={file.id}>{file.type === "image" ? <a href={resolveMediaUrl(file.url)} target="_blank" rel="noreferrer"><img src={resolveMediaUrl(file.url)} alt={file.name ?? "Image"}/></a> : file.type === "video" ? <video src={resolveMediaUrl(file.url)} controls playsInline preload="metadata"/> : file.type === "audio" ? <audio src={resolveMediaUrl(file.url)} controls preload="metadata"/> : <a href={resolveMediaUrl(file.url)} target="_blank" rel="noreferrer"><FileText size={17}/>{file.name ?? "Attachment"}</a>}</div>)}
                <footer><time>{format(new Date(message.createdAt), "h:mm a")}</time>{own && (message.readAt ? <CheckCheck size={14}/> : <Check size={14}/>)}</footer>
              </div>
              {(message.reactions ?? []).length > 0 && <div className="one-chat-reactions">{Array.from(new Set((message.reactions ?? []).map(reaction => reaction.emoji))).map(emoji => <span key={emoji}>{emoji} {(message.reactions ?? []).filter(reaction => reaction.emoji === emoji).length}</span>)}</div>}
              {menuOpen && menuMessage === message.id && <div className={`one-chat-message-menu ${own ? "menu-own" : ""}`}>
                <button onClick={() => act("reply", message)}><Reply size={15}/> Reply</button>
                <button onClick={() => act("react", message)}><Smile size={15}/> React</button>
                <button onClick={() => act("copy", message)}><Copy size={15}/> Copy</button>
                <button onClick={() => act("forward", message)}><Forward size={15}/> Forward</button>
                {own && !message.deletedAt && <button className="danger" onClick={() => act("delete", message)}><Trash2 size={15}/> Delete</button>}
                <button onClick={() => { setMenuOpen(false); setMenuMessage(null); }}>Cancel</button>
              </div>}
              {reactionTarget === message.id && <div className="one-chat-reaction-picker">{REACTIONS.map(emoji => <button key={emoji} onClick={() => void toggleReaction(message.id, emoji)}>{emoji}</button>)}</div>}
            </article>
          </React.Fragment>;
        })}
        <div ref={bottomRef}/>
      </>}
    </section>

    {showDown && <button type="button" className="one-chat-jump-bottom" aria-label="Jump to latest message" onClick={() => bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })}><ArrowDown size={19}/></button>}

    {thread?.conversation.requestStatus === "pending" && <div className="one-chat-request-banner"><span>{thread.conversation.incomingRequest ? "Accept this message request before replying." : "Your message request is waiting for a response."}</span>{thread.conversation.incomingRequest && <div><button type="button" disabled={busy} onClick={() => void resolveRequest(true)}>Accept</button><button type="button" disabled={busy} onClick={() => void resolveRequest(false)}>Decline</button></div>}</div>}
    {thread?.conversation.requestStatus === "accepted" && <form className="one-chat-composer" onSubmit={event => { event.preventDefault(); void send(); }}>
      {replyTo && <div className="one-chat-reply-bar"><span><strong>Replying to {replyTo.sender.displayName}</strong><small>{replyTo.text ?? "Message removed"}</small></span><button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><X size={17}/></button></div>}
      {attachmentBusy && <div className="one-chat-upload-progress" role="status"><span>Uploading attachment</span><strong>{attachmentProgress}%</strong><progress value={attachmentProgress} max="100"/></div>}
      <div className="one-chat-composer-row">
        <button type="button" className="composer-attach" aria-label="Attach a file" onClick={() => fileRef.current?.click()} disabled={attachmentBusy}><Paperclip size={20}/></button>
        <input ref={fileRef} type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,audio/mpeg,audio/mp4,audio/ogg,audio/wav,application/pdf,text/plain,.doc,.docx,.xlsx,.pptx" onChange={event => void handleFiles(event.target.files)}/>
        <textarea value={draft} onChange={event => changeDraft(event.target.value)} rows={1} maxLength={4000} placeholder="Message…" aria-label="Write a message" onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }}/>
        <button type="submit" className="composer-send" disabled={busy || !draft.trim()} aria-label="Send message">{busy ? <LoaderCircle size={18}/> : <Send size={18}/>}</button>
      </div>
    </form>}
    {error && thread && <div className="one-chat-inline-error" role="alert">{error}<button onClick={() => setError("")}><X size={14}/></button></div>}
    {notice && <div className="one-chat-notice" role="status">{notice}<button onClick={() => setNotice("")}><X size={14}/></button></div>}

    {forwardTarget && <div className="one-chat-modal-backdrop" onClick={() => setForwardTarget(null)}><section className="one-chat-forward-modal" onClick={event => event.stopPropagation()}><header><strong>Forward message</strong><button onClick={() => setForwardTarget(null)}><X size={18}/></button></header>{conversations.filter(item => item.id !== conversationId).map(item => <button key={item.id} onClick={() => void forwardMessage(item.id)}><span className="conversation-avatar">{item.peer.avatarUrl ? <img src={resolveMediaUrl(item.peer.avatarUrl)} alt=""/> : item.peer.displayName.slice(0,1)}</span><span>{item.peer.displayName}</span><Forward size={16}/></button>)}{conversations.length <= 1 && <p>No other conversations are available to forward to.</p>}</section></div>}
  </main>;
}
