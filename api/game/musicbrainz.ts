// Second source for release years: MusicBrainz (free, no key). Used only for songs where YouTube
// gives no year (music videos, uploads). "first-release-date" is the ORIGINAL release of the
// recording, which is what the game asks for. MusicBrainz allows 1 request per second.

const USER_AGENT = "HitsterPartyGame/1.0 (self-hosted party game)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// every lookup, from every room, goes through this queue: at most one request per ~1.1s
let chain: Promise<unknown> = Promise.resolve();
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => sleep(1100),
    () => sleep(1100),
  );
  return run;
}

interface MbRecording {
  score?: number;
  title: string;
  disambiguation?: string;
  "first-release-date"?: string;
  "artist-credit"?: { name?: string; artist?: { name?: string } }[];
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const VERSION_WORDS =
  /\b(remix|live|acoustic|karaoke|instrumental|cover|demo|edit|version|mix|reprise|radio|extended|sped up|slowed|tribute)\b/;

export async function findOriginalYear(artist: string, title: string): Promise<number | null> {
  const wantTitle = norm(title);
  const wantArtist = norm(artist);
  if (!wantTitle) return null;
  const clean = (s: string) => s.replace(/\(.*?\)|\[.*?\]/g, " ").replace(/["\\]/g, " ").trim();
  const query = `recording:"${clean(title)}" AND artist:"${clean(artist)}"`;
  const url = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(query)}&fmt=json&limit=10`;

  return queued(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
          signal: AbortSignal.timeout(10_000),
        });
        if (res.status === 503 || res.status === 429) {
          await sleep(3000);
          continue;
        }
        if (!res.ok) return null;
        const data = (await res.json()) as { recordings?: MbRecording[] };
        let best: number | null = null;
        for (const r of data.recordings ?? []) {
          if ((r.score ?? 0) < 90) continue;
          if (norm(r.title) !== wantTitle) continue;
          const extra = `${r.title} ${r.disambiguation ?? ""}`.toLowerCase();
          if (VERSION_WORDS.test(extra) && !VERSION_WORDS.test(title.toLowerCase())) continue;
          const names = (r["artist-credit"] ?? []).map((c) => norm(c.name ?? c.artist?.name ?? ""));
          if (!names.some((n) => n && (n.includes(wantArtist) || wantArtist.includes(n)))) continue;
          const m = /^(\d{4})/.exec(r["first-release-date"] ?? "");
          if (!m) continue;
          const y = parseInt(m[1], 10);
          if (y < 1900 || y > new Date().getFullYear() + 1) continue;
          if (best === null || y < best) best = y;
        }
        return best;
      } catch {
        await sleep(1000);
      }
    }
    return null;
  });
}
