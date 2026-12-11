export interface ExternalVideoEmbed {
  readonly provider: "youtube" | "vimeo" | "dailymotion";
  readonly sourceUrl: string;
  readonly embedUrl: string;
}

/** Only provider-owned embed hosts are returned; arbitrary URLs stay ordinary links. */
export function resolveExternalVideoEmbed(input: string, playback: { autoplay?: boolean; muted?: boolean } = {}): ExternalVideoEmbed | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");

  if (host === "youtu.be" || host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
    const id = host === "youtu.be"
      ? url.pathname.split("/").filter(Boolean)[0]
      : url.pathname === "/watch"
        ? url.searchParams.get("v")
        : url.pathname.match(/^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})\/?$/)?.[1];
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
    const embed = new URL(`https://www.youtube-nocookie.com/embed/${id}`);
    embed.searchParams.set("autoplay", playback.autoplay ? "1" : "0");
    embed.searchParams.set("mute", playback.muted ? "1" : "0");
    embed.searchParams.set("controls", "1");
    embed.searchParams.set("playsinline", "1");
    embed.searchParams.set("rel", "0");
    embed.searchParams.set("loop", "1");
    embed.searchParams.set("playlist", id);
    embed.searchParams.set("enablejsapi", "1");
    embed.searchParams.set("vq", "hd1080");
    embed.searchParams.set("hd", "1");
    if (typeof window !== "undefined") embed.searchParams.set("origin", window.location.origin);
    return { provider: "youtube", sourceUrl: url.toString(), embedUrl: embed.toString() };
  }

  if (host === "dailymotion.com" || host === "www.dailymotion.com" || host === "dai.ly") {
    const id = host === "dai.ly"
      ? url.pathname.split("/").filter(Boolean)[0]
      : url.pathname.match(/^\/video\/([A-Za-z0-9]+)(?:_[^/]*)?\/?$/)?.[1];
    if (!id || !/^[A-Za-z0-9]+$/.test(id)) return null;
    const embed = new URL(`https://www.dailymotion.com/embed/video/${id}`);
    embed.searchParams.set("autoplay", playback.autoplay ? "1" : "0");
    embed.searchParams.set("mute", playback.muted ? "1" : "0");
    embed.searchParams.set("queue-enable", "0");
    return { provider: "dailymotion", sourceUrl: url.toString(), embedUrl: embed.toString() };
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = url.pathname.match(/^\/(?:video\/)?(\d+)\/?$/)?.[1];
    if (!id) return null;
    const embed = new URL(`https://player.vimeo.com/video/${id}`);
    embed.searchParams.set("autoplay", playback.autoplay ? "1" : "0");
    embed.searchParams.set("muted", playback.muted ? "1" : "0");
    embed.searchParams.set("controls", "1");
    embed.searchParams.set("playsinline", "1");
    embed.searchParams.set("loop", "1");
    return { provider: "vimeo", sourceUrl: url.toString(), embedUrl: embed.toString() };
  }
  return null;
}


/** Accept direct media files only; never turn an arbitrary website into an iframe. */
export function resolveExternalVideoFile(input: string): string | null {
  try {
    const url = new URL(input);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    return /\.(?:mp4|webm|ogv|ogg)(?:$)/i.test(url.pathname) ? url.toString() : null;
  } catch {
    return null;
  }
}
