import { describe, expect, it } from "vitest";
import { resolveExternalVideoEmbed, resolveExternalVideoFile } from "./external-video.js";

describe("resolveExternalVideoEmbed", () => {
  it("supports standard and short YouTube URLs", () => {
    expect(resolveExternalVideoEmbed("https://www.youtube.com/watch?v=abcdefghijk")?.embedUrl)
      .toContain("https://www.youtube-nocookie.com/embed/abcdefghijk?");
    expect(resolveExternalVideoEmbed("https://youtu.be/abcdefghijk?t=10")?.provider)
      .toBe("youtube");
  });

  it("requests high-quality playback and exposes the YouTube player API", () => {
    const embed = resolveExternalVideoEmbed("https://youtube.com/watch?v=abcdefghijk", { autoplay: true, muted: true });
    expect(embed?.embedUrl).toContain("vq=hd1080");
    expect(embed?.embedUrl).toContain("enablejsapi=1");
    expect(embed?.embedUrl).toContain("autoplay=1");
    expect(embed?.embedUrl).toContain("mute=1");
  });

  it("supports YouTube Shorts and Vimeo player URLs", () => {
    expect(resolveExternalVideoEmbed("https://youtube.com/shorts/abcdefghijk")?.provider)
      .toBe("youtube");
    expect(resolveExternalVideoEmbed("https://vimeo.com/123456789")?.embedUrl)
      .toBe("https://player.vimeo.com/video/123456789");
  });

  it("supports Dailymotion links and autoplay-safe muted playback", () => {
    const embed = resolveExternalVideoEmbed("https://www.dailymotion.com/video/x8abcde", { autoplay: true, muted: true });
    expect(embed?.provider).toBe("dailymotion");
    expect(embed?.embedUrl).toContain("autoplay=1");
    expect(embed?.embedUrl).toContain("mute=1");
  });

  it("accepts direct media files but not arbitrary website links", () => {
    expect(resolveExternalVideoFile("https://cdn.example.com/clip.mp4")).toBe("https://cdn.example.com/clip.mp4");
    expect(resolveExternalVideoFile("https://example.com/page")).toBeNull();
    expect(resolveExternalVideoFile("javascript:alert(1)")).toBeNull();
  });

  it("does not embed arbitrary or malformed URLs", () => {
    expect(resolveExternalVideoEmbed("https://example.com/video.mp4")).toBeNull();
    expect(resolveExternalVideoEmbed("javascript:alert(1)")).toBeNull();
    expect(resolveExternalVideoEmbed("https://youtube.com/watch?v=bad")).toBeNull();
    expect(resolveExternalVideoEmbed("https://youtube.com.evil.example/watch?v=abcdefghijk")).toBeNull();
    expect(resolveExternalVideoEmbed("https://user:pass@vimeo.com/123456")).toBeNull();
  });
});
