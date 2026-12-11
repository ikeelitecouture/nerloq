import React from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff, Volume2, LoaderCircle, ArrowLeft } from "lucide-react";
import { Room, RoomEvent, Track, VideoPresets, type LocalVideoTrack, type RemoteTrack } from "livekit-client";
import { api } from "../../lib/api";
import { useRealtime } from "./RealtimeContext";
import type { UserSummary } from "@nerloq/shared";

type CallMode = "voice" | "video";
type CallEndEvent = { conversationId?: string; callId?: string; status?: "ended" | "declined" };
type CallLocationState = { caller?: UserSummary; peer?: UserSummary };

export function CallPage(): React.JSX.Element {
  const { conversationId = "", callId = "", mode: rawMode = "voice" } = useParams<{ conversationId: string; callId: string; mode: string }>();
  const mode: CallMode = rawMode === "video" ? "video" : "voice";
  const location = useLocation();
  const navigate = useNavigate();
  const socket = useRealtime();
  const incoming = new URLSearchParams(location.search).get("incoming") === "1";
  const callContact = (location.state as CallLocationState | null)?.caller ?? (location.state as CallLocationState | null)?.peer;
  const roomRef = React.useRef<Room | null>(null);
  const startedRef = React.useRef(false);
  const [status, setStatus] = React.useState(incoming ? "incoming" : "connecting");
  const [error, setError] = React.useState("");
  const [micOn, setMicOn] = React.useState(true);
  const [cameraOn, setCameraOn] = React.useState(mode === "video");
  const [localTrack, setLocalTrack] = React.useState<LocalVideoTrack | null>(null);
  const [remoteTracks, setRemoteTracks] = React.useState<readonly RemoteTrack[]>([]);
  const [remoteNames, setRemoteNames] = React.useState<readonly string[]>([]);
  const [audioNeedsGesture, setAudioNeedsGesture] = React.useState(false);

  const connect = React.useCallback(async () => {
    if (startedRef.current) return;
    startedRef.current = true;
    setStatus("connecting");
    setError("");
    try {
      const credentials = incoming
        ? await api.callToken(conversationId, callId)
        : await api.startCall(conversationId, callId, mode);
      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        videoCaptureDefaults: { resolution: VideoPresets.h720.resolution },
      });
      roomRef.current = room;
      const refreshParticipants = () => {
        const participants = Array.from(room.remoteParticipants.values());
        setRemoteNames(participants.map(participant => participant.name || participant.identity));
        if (participants.length > 0) setStatus("connected");
      };
      room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
        setRemoteTracks(current => current.some(item => item === track) ? current : [...current, track]);
        refreshParticipants();
      });
      room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => setRemoteTracks(current => current.filter(item => item !== track)));
      room.on(RoomEvent.ParticipantConnected, refreshParticipants);
      room.on(RoomEvent.ParticipantDisconnected, refreshParticipants);
      room.on(RoomEvent.AudioPlaybackStatusChanged, () => setAudioNeedsGesture(!room.canPlaybackAudio));
      room.on(RoomEvent.Disconnected, () => setStatus(current => current === "ending" ? "ended" : ["ended", "declined", "failed"].includes(current) ? current : "disconnected"));
      await room.connect(credentials.serverUrl, credentials.token);
      await room.localParticipant.setMicrophoneEnabled(true);
      setMicOn(true);
      if (mode === "video") {
        await room.localParticipant.setCameraEnabled(true, { resolution: VideoPresets.h720.resolution });
        const publication = room.localParticipant.getTrackPublication(Track.Source.Camera);
        setLocalTrack((publication?.track as LocalVideoTrack | undefined) ?? null);
      }
      refreshParticipants();
      setStatus(room.remoteParticipants.size > 0 ? "connected" : "ringing");
      setAudioNeedsGesture(!room.canPlaybackAudio);
    } catch (cause) {
      startedRef.current = false;
      setStatus("failed");
      setError(cause instanceof Error ? cause.message : "The call could not be connected.");
      await roomRef.current?.disconnect().catch(() => undefined);
      roomRef.current = null;
    }
  }, [callId, conversationId, incoming, mode]);

  React.useEffect(() => {
    if (!socket) return;
    const onEnded = (event: CallEndEvent) => {
      if (event.conversationId !== conversationId || event.callId !== callId) return;
      setStatus(event.status === "declined" ? "declined" : "ended");
      void roomRef.current?.disconnect();
    };
    socket.on("call:ended", onEnded);
    return () => { socket.off("call:ended", onEnded); };
  }, [callId, conversationId, socket]);

  React.useEffect(() => {
    if (!incoming) void connect();
    return () => { void roomRef.current?.disconnect(); roomRef.current = null; };
  }, [connect, incoming]);

  async function toggleMic() {
    const room = roomRef.current;
    if (!room) return;
    try { await room.localParticipant.setMicrophoneEnabled(!micOn); setMicOn(value => !value); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Microphone could not be changed."); }
  }

  async function toggleCamera() {
    const room = roomRef.current;
    if (!room || mode !== "video") return;
    try {
      await room.localParticipant.setCameraEnabled(!cameraOn, { resolution: VideoPresets.h720.resolution });
      setCameraOn(value => !value);
      const publication = room.localParticipant.getTrackPublication(Track.Source.Camera);
      setLocalTrack((publication?.track as LocalVideoTrack | undefined) ?? null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Camera could not be changed."); }
  }

  async function endCall(statusValue: "ended" | "declined" = "ended") {
    setStatus("ending");
    try { await api.endCall(conversationId, callId, statusValue); } catch { /* A dropped network must not prevent local cleanup. */ }
    await roomRef.current?.disconnect();
    roomRef.current = null;
    navigate(`/inbox/${encodeURIComponent(conversationId)}`, { replace: true });
  }

  async function enableAudio() {
    try { await roomRef.current?.startAudio(); setAudioNeedsGesture(false); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Audio playback could not be enabled."); }
  }

  const remoteVideo = remoteTracks.find(track => track.kind === Track.Kind.Video) ?? null;
  const remoteAudio = remoteTracks.filter(track => track.kind === Track.Kind.Audio);
  const label = mode === "video" ? "Video call" : "Voice call";

  return <main className={`nerloq-call-page ${mode === "video" ? "is-video-call" : "is-voice-call"}`}>
    <header className="nerloq-call-header"><button type="button" onClick={() => void endCall()} aria-label="Return to chat"><ArrowLeft size={19}/></button><span>{label}</span><small>{status === "connected" ? "CONNECTED" : status === "incoming" ? "INCOMING" : status.toUpperCase()}</small></header>
    <section className="nerloq-call-stage">
      {mode === "video" ? <>
        <div className="nerloq-call-remote">{remoteVideo ? <AttachedTrack track={remoteVideo} muted={false}/> : <div className="nerloq-call-avatar">{callContact?.displayName?.slice(0,1).toUpperCase() ?? "N"}</div>}
          <div className="nerloq-call-remote-label">{remoteNames[0] ?? callContact?.displayName ?? (status === "incoming" ? "Incoming video call" : "Waiting for the other person…")}</div>
        </div>
        {localTrack && cameraOn && <div className="nerloq-call-local"><AttachedTrack track={localTrack} muted/></div>}
      </> : <div className="nerloq-call-voice-card"><div className="nerloq-call-avatar large">{callContact?.displayName?.slice(0,1).toUpperCase() ?? "N"}</div><strong>{callContact?.displayName ?? remoteNames[0] ?? "NERLOQ contact"}</strong><span>{status === "incoming" ? `Incoming ${label.toLowerCase()}` : status === "connected" ? "Audio connected" : status === "connecting" ? "Calling…" : status}</span></div>}
      {remoteAudio.map((track, index) => <AttachedTrack key={`${track.sid}-${index}`} track={track} muted={false} audioOnly/>)}
      {audioNeedsGesture && status === "connected" && <button className="nerloq-call-audio-prompt" onClick={() => void enableAudio()}><Volume2 size={16}/> Tap to enable call audio</button>}
      {status === "incoming" && <div className="nerloq-call-incoming-actions"><button type="button" className="call-decline" onClick={() => void endCall("declined")}><PhoneOff size={19}/> Decline</button><button type="button" className="call-accept" onClick={() => void connect()}>{mode === "video" ? <Video size={19}/> : <Phone size={19}/>} Accept</button></div>}
      {status === "connecting" && <div className="nerloq-call-connecting"><LoaderCircle size={18}/> Connecting securely…</div>}
      {status === "ringing" && <div className="nerloq-call-connecting">Ringing… waiting for the other person</div>}
      {(status === "failed" || status === "declined" || status === "ended" || status === "disconnected") && <div className="nerloq-call-result"><strong>{status === "failed" ? "Call could not connect" : status === "declined" ? "Call declined" : status === "disconnected" ? "Call disconnected" : "Call ended"}</strong>{error && <p>{error}</p>}<button type="button" onClick={() => navigate(`/inbox/${encodeURIComponent(conversationId)}`, { replace: true })}>Back to chat</button></div>}
      {error && status !== "failed" && <p className="nerloq-call-error" role="alert">{error}</p>}
    </section>
    {status !== "incoming" && !["failed", "declined", "ended", "disconnected"].includes(status) && <footer className="nerloq-call-controls">
      <button type="button" className={!micOn ? "is-off" : ""} onClick={() => void toggleMic()} aria-label={micOn ? "Mute microphone" : "Unmute microphone"}>{micOn ? <Mic size={20}/> : <MicOff size={20}/>}</button>
      {mode === "video" && <button type="button" className={!cameraOn ? "is-off" : ""} onClick={() => void toggleCamera()} aria-label={cameraOn ? "Turn camera off" : "Turn camera on"}>{cameraOn ? <Video size={20}/> : <VideoOff size={20}/>}</button>}
      <button type="button" className="call-end" onClick={() => void endCall()} aria-label="End call"><PhoneOff size={21}/></button>
    </footer>}
  </main>;
}

function AttachedTrack({ track, muted, audioOnly = false }: { track: RemoteTrack | LocalVideoTrack; muted: boolean; audioOnly?: boolean }): React.JSX.Element {
  const host = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const element = track.attach();
    if (element instanceof HTMLVideoElement) { element.autoplay = true; element.playsInline = true; element.muted = muted; }
    if (element instanceof HTMLAudioElement) { element.autoplay = true; element.muted = muted; }
    host.current?.appendChild(element);
    void element.play().catch(() => undefined);
    return () => { track.detach(element); element.remove(); };
  }, [muted, track]);
  return <div ref={host} className={audioOnly ? "nerloq-call-audio-track" : "nerloq-call-video-track"}/>;
}
