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

// ---------------------------------------------------------------------------
// Details of the videos themselves. YouTube Music / "Topic" tracks carry the album and the
// release date in the (auto-generated) description, and their thumbnail is the album cover.
// ---------------------------------------------------------------------------

export interface YtVideoDetail {
  title: string;
  description: string;
  channelTitle: string;
  thumbUrl: string | null;
}

interface VideosPage {
  items: {
    id: string;
    snippet: {
      title: string;
      description: string;
      channelTitle: string;
      thumbnails?: Record<string, { url: string } | undefined>;
    };
  }[];
}

export async function fetchVideoDetails(ids: string[]): Promise<Map<string, YtVideoDetail>> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error("YOUTUBE_API_KEY is not set on the server.");
  const out = new Map<string, YtVideoDetail>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const url =
      `https://www.googleapis.com/youtube/v3/videos?part=snippet&maxResults=50` +
      `&id=${encodeURIComponent(chunk.join(","))}&key=${key}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`YouTube API error (${res.status}).`);
    const data = (await res.json()) as VideosPage;
    for (const v of data.items) {
      const th = v.snippet.thumbnails ?? {};
      const thumb =
        th.maxres?.url ?? th.standard?.url ?? th.high?.url ?? th.medium?.url ?? th.default?.url ?? null;
      out.set(v.id, {
        title: v.snippet.title,
        description: v.snippet.description ?? "",
        channelTitle: v.snippet.channelTitle ?? "",
        thumbUrl: thumb,
      });
    }
  }
  return out;
}

export interface TrackMeta {
  title: string;
  artist: string;
  album: string | null;
  /** Release year from the description ("Released on: ..."), null when YouTube does not know it. */
  year: number | null;
  coverUrl: string | null;
}

export function describeTrack(item: YtItem, d: YtVideoDetail | undefined): TrackMeta {
  const desc = d?.description ?? "";
  let title: string | null = null;
  let artist: string | null = null;
  let album: string | null = null;

  if (/Provided to YouTube by|Auto-generated by YouTube/i.test(desc)) {
    // "Provided to YouTube by X" / "Title · Artist · Artist2" / "Album" / "℗ ..." / "Released on: ..."
    const lines = desc.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const at = lines.findIndex((l) => /^Provided to YouTube by/i.test(l));
    const info = at >= 0 ? lines[at + 1] : undefined;
    if (info && info.includes(" · ")) {
      const parts = info.split(" · ").map((p) => p.trim()).filter(Boolean);
      title = parts[0] ?? null;
      artist = parts[1] ?? null; // main artist only, features are not asked for
      const next = lines[at + 2];
      if (next && !/^[℗©]/.test(next) && !/^Released on/i.test(next)) album = next;
    }
  }
  if (!title || !artist) {
    const p = parseTitle(d?.title ?? item.title, d?.channelTitle ?? item.channel);
    title = p.title;
    artist = p.artist;
  }

  let year: number | null = null;
  const m = /Released on:\s*(\d{4})/i.exec(desc);
  if (m) {
    const y = parseInt(m[1], 10);
    if (y >= 1900 && y <= new Date().getFullYear() + 1) year = y;
  }
  return { title, artist, album, year, coverUrl: d?.thumbUrl ?? null };
}
