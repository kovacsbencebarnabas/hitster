import type { TrackInfo } from "@contracts/game";

interface ItunesTrack {
  trackId: number;
  trackName: string;
  artistName: string;
  releaseDate: string;
  artworkUrl100?: string;
  previewUrl?: string;
}

interface ItunesResponse {
  resultCount: number;
  results: ItunesTrack[];
}

// Curated searches spanning decades/genres so release-year guessing stays interesting.
const CATALOG_QUERIES: { term: string; limit: number }[] = [
  { term: "best pop hits", limit: 45 },
  { term: "classic rock hits", limit: 45 },
  { term: "2000s hits", limit: 45 },
  { term: "90s hits", limit: 45 },
  { term: "hip hop hits", limit: 35 },
  { term: "80s hits", limit: 35 },
];

const CATALOG_TARGET = 90;

let catalogPromise: Promise<TrackInfo[]> | null = null;

function cleanArtist(artist: string): string {
  // "Artist feat. Someone" / "Artist & Someone" -> main name for fair matching.
  const cut = artist.split(/\s+(feat\.?|ft\.?|featuring|with)\s+/i)[0];
  return cut.trim();
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function fetchCatalog(): Promise<TrackInfo[]> {
  const seen = new Map<string, TrackInfo>();
  await Promise.all(
    CATALOG_QUERIES.map(async ({ term, limit }) => {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
        term,
      )}&entity=song&limit=${limit}`;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) return;
        const data = (await res.json()) as ItunesResponse;
        for (const r of data.results) {
          if (!r.previewUrl || !r.artworkUrl100 || !r.trackName) continue;
          const year = new Date(r.releaseDate).getFullYear();
          if (!Number.isFinite(year) || year < 1960 || year > 2026) continue;
          const id = String(r.trackId);
          if (seen.has(id)) continue;
          seen.set(id, {
            id,
            title: r.trackName.trim(),
            artist: cleanArtist(r.artistName || "Unknown Artist"),
            year,
            coverUrl: r.artworkUrl100.replace("100x100bb", "600x600bb"),
            previewUrl: r.previewUrl,
          });
        }
      } catch {
        // A single failing query must not kill the catalog.
      }
    }),
  );
  const all = shuffle([...seen.values()]);
  return all.slice(0, CATALOG_TARGET);
}

export function getCatalog(): Promise<TrackInfo[]> {
  if (!catalogPromise) catalogPromise = fetchCatalog();
  return catalogPromise;
}

// ---------------------------------------------------------------------------
// Lookup of a single song (used to turn YouTube playlist entries into playable tracks)
// ---------------------------------------------------------------------------

function simple(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Finds the song on iTunes: gives us the 30s preview, the album cover and the release year.
 * Among matching results the earliest release year wins (avoids "Greatest Hits 2012" re-releases).
 */
export async function findTrack(artist: string, title: string): Promise<TrackInfo | null> {
  const wantTitle = simple(title);
  const wantArtist = simple(cleanArtist(artist));
  if (!wantTitle) return null;
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
    `${artist} ${title}`,
  )}&entity=song&limit=8`;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (res.status === 403 || res.status === 429) {
        await sleep(3000 * (attempt + 1)); // iTunes rate limit, back off
        continue;
      }
      if (!res.ok) return null;
      const data = (await res.json()) as ItunesResponse;
      const matches = data.results
        .filter((r) => r.previewUrl && r.artworkUrl100 && r.trackName)
        .filter((r) => {
          const t = simple(r.trackName);
          const a = simple(r.artistName || "");
          const titleOk = t === wantTitle || t.includes(wantTitle) || wantTitle.includes(t);
          const artistOk =
            !wantArtist || a.includes(wantArtist) || wantArtist.includes(a) ||
            wantArtist.split(" ").some((w) => w.length > 2 && a.includes(w));
          return titleOk && artistOk;
        })
        .map((r) => ({ r, year: new Date(r.releaseDate).getFullYear() }))
        .filter((m) => Number.isFinite(m.year) && m.year >= 1950 && m.year <= 2030)
        .sort((x, y) => x.year - y.year);
      const best = matches[0];
      if (!best) return null;
      return {
        id: String(best.r.trackId),
        title: best.r.trackName.trim(),
        artist: cleanArtist(best.r.artistName || artist),
        year: best.year,
        coverUrl: best.r.artworkUrl100!.replace("100x100bb", "600x600bb"),
        previewUrl: best.r.previewUrl!,
      };
    } catch {
      await sleep(1000);
    }
  }
  return null;
}
