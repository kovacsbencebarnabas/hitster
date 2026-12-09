/**
 * Extracts a few vivid dominant colors from an album cover so the ambient
 * lights can flash in the cover's palette after a reveal.
 */
export async function extractCoverColors(
  url: string,
  count = 3,
): Promise<string[]> {
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = url;
    await img.decode();
    const size = 48;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    const buckets = new Map<string, { r: number; g: number; b: number; n: number }>();
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a < 128) continue;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      if (mx - mn < 32) continue; // skip near-gray so lights stay colorful
      if (mx < 100) continue; // skip near-black so the glow actually shines
      const key = `${r >> 5}-${g >> 5}-${b >> 5}`;
      const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.n += 1;
      buckets.set(key, bucket);
    }
    return [...buckets.values()]
      .sort((x, y) => y.n - x.n)
      .slice(0, count)
      .map((c) => {
        const r = Math.round(c.r / c.n);
        const g = Math.round(c.g / c.n);
        const b = Math.round(c.b / c.n);
        return `rgb(${r}, ${g}, ${b})`;
      });
  } catch {
    return [];
  }
}
