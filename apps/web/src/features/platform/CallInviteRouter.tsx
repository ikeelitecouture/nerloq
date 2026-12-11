import React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useRealtime } from "./RealtimeContext";
import type { UserSummary } from "@nerloq/shared";

type IncomingCall = { conversationId: string; callId: string; mode: "voice" | "video"; caller: UserSummary };

export function CallInviteRouter(): null {
  const socket = useRealtime();
  const navigate = useNavigate();
  const location = useLocation();
  const pathRef = React.useRef(location.pathname);
  React.useEffect(() => { pathRef.current = location.pathname; }, [location.pathname]);
  React.useEffect(() => {
    if (!socket) return;
    const onIncoming = (event: IncomingCall) => {
      if (!event?.conversationId || !event.callId || (event.mode !== "voice" && event.mode !== "video")) return;
      if (pathRef.current.startsWith("/calls/")) return;
      navigate(`/calls/${encodeURIComponent(event.conversationId)}/${encodeURIComponent(event.callId)}/${event.mode}?incoming=1`, { state: { caller: event.caller } });
    };
    socket.on("call:incoming", onIncoming);
    return () => { socket.off("call:incoming", onIncoming); };
  }, [navigate, socket]);
  return null;
}
