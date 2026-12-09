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
