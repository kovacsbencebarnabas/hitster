// Reads a public YouTube playlist (YouTube Data API v3) and turns messy video titles into artist + title.

export interface YtItem {
  videoId: string;
  title: string;
  channel: string;
}

export function parsePlaylistId(input: string): string | null {
  const s = input.trim();
  try {
    const list = new URL(s).searchParams.get("list");
    if (list) return list;
  } catch {
    /* not a URL, maybe a bare playlist id */
  }
  return /^(PL|OLAK5uy_|UU|FL)[\w-]{10,}$/.test(s) ? s : null;
}

interface PlaylistPage {
  nextPageToken?: string;
  items: {
    snippet: {
      title: string;
      videoOwnerChannelTitle?: string;
      resourceId?: { videoId?: string };
    };
  }[];
}

export async function fetchPlaylist(playlistId: string, max = 100): Promise<YtItem[]> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error("YOUTUBE_API_KEY is not set on the server.");
  const out: YtItem[] = [];
  let pageToken = "";
  while (out.length < max) {
    const url =
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50` +
      `&playlistId=${encodeURIComponent(playlistId)}&key=${key}` +
      (pageToken ? `&pageToken=${pageToken}` : "");
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      if (res.status === 404) throw new Error("Playlist not found. Is it private?");
      if (res.status === 403) throw new Error("YouTube API key rejected or quota used up.");
      throw new Error(`YouTube API error (${res.status}).`);
    }
    const data = (await res.json()) as PlaylistPage;
    for (const it of data.items) {
      const videoId = it.snippet.resourceId?.videoId;
      const title = it.snippet.title;
      if (!videoId || title === "Private video" || title === "Deleted video") continue;
      out.push({ videoId, title, channel: it.snippet.videoOwnerChannelTitle ?? "" });
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return out.slice(0, max);
}

const NOISE =
  /\s*[([][^)\]]*(official|video|audio|lyric|lyrics|hd|hq|4k|remaster|visuali[sz]er|clip|music)[^)\]]*[)\]]/gi;

/** "Queen - Bohemian Rhapsody (Official Video)" -> { artist: "Queen", title: "Bohemian Rhapsody" } */
export function parseTitle(rawTitle: string, channel: string): { artist: string; title: string } {
  const t = rawTitle.replace(NOISE, "").replace(/\s*\|.*$/, "").trim();
  const parts = t.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    return { artist: parts[0].trim(), title: parts.slice(1).join(" - ").trim() };
  }
  const artist = channel.replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim();
  return { artist, title: t.replace(/^["“]|["”]$/g, "") };
}
