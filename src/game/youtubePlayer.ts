// Hidden YouTube player used as the music source (full tracks, starts at a fraction of the song).
// If YouTube refuses to play (embedding disabled, autoplay blocked, slow network) the caller's
// onFail callback runs so the game can fall back to the 30s iTunes preview.

interface YTPlayer {
  loadVideoById(videoId: string): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getDuration(): number;
  setVolume(volume: number): void;
  playVideo(): void;
  stopVideo(): void;
  getPlayerState(): number;
  destroy(): void;
}

interface YTNamespace {
  Player: new (el: HTMLElement, opts: unknown) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<void> | null = null;

function loadApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (!apiPromise) {
    apiPromise = new Promise<void>((resolve) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prev?.();
        resolve();
      };
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      document.head.appendChild(script);
    });
  }
  return apiPromise;
}

export interface YtController {
  /** Loads the video, jumps to startFraction of its length and plays at `volume` (0..1). */
  play(videoId: string, startFraction: number, volume: number, onFail: () => void): void;
  setVolume(volume: number): void;
  /** Resumes playback if the video paused or ended. */
  ensurePlaying(): void;
  /** True while a YouTube track is actually playing. */
  isActive(): boolean;
  stop(): void;
  destroy(): void;
}

const FAIL_AFTER_MS = 6000;

export function createYouTubePlayer(): YtController {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText =
    "position:fixed;left:-1000px;top:0;width:200px;height:200px;pointer-events:none;opacity:0;";
  const mount = document.createElement("div");
  host.appendChild(mount);
  document.body.appendChild(host);

  let player: YTPlayer | null = null;
  let ready: Promise<YTPlayer> | null = null;
  let token = 0;
  let started = false;
  let sought = false;
  let target = 0;
  let startFraction = 0;
  let failCb: (() => void) | null = null;
  let failTimer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;

  const clearTimer = () => {
    if (failTimer) clearTimeout(failTimer);
    failTimer = null;
  };

  const fail = (t: number) => {
    if (t !== token || destroyed) return;
    clearTimer();
    const cb = failCb;
    failCb = null;
    started = false;
    try {
      player?.stopVideo();
    } catch {
      /* ignore */
    }
    cb?.();
  };

  const onState = (state: number) => {
    if (!player || destroyed) return;
    if (state === 1 && !sought) {
      // first time the video is really playing: jump to the start point, then set the volume
      sought = true;
      const duration = player.getDuration();
      if (duration > 0 && startFraction > 0) player.seekTo(duration * startFraction, true);
      started = true;
      clearTimer();
      failCb = null;
      player.setVolume(Math.round(target * 100));
    }
  };

  const getPlayer = (): Promise<YTPlayer> => {
    if (!ready) {
      ready = loadApi().then(
        () =>
          new Promise<YTPlayer>((resolve) => {
            const p: YTPlayer = new window.YT!.Player(mount, {
              width: 200,
              height: 200,
              playerVars: {
                autoplay: 0,
                controls: 0,
                disablekb: 1,
                fs: 0,
                playsinline: 1,
                rel: 0,
                modestbranding: 1,
                origin: window.location.origin,
              },
              events: {
                onReady: () => {
                  player = p;
                  resolve(p);
                },
                onStateChange: (e: { data: number }) => onState(e.data),
                onError: () => fail(token),
              },
            });
          }),
      );
    }
    return ready;
  };

  return {
    play(videoId, fraction, volume, onFail) {
      const t = ++token;
      started = false;
      sought = false;
      startFraction = fraction;
      target = volume;
      failCb = onFail;
      clearTimer();
      failTimer = setTimeout(() => fail(t), FAIL_AFTER_MS);
      getPlayer()
        .then((p) => {
          if (t !== token || destroyed) return;
          p.setVolume(0); // silent until we are at the start point
          p.loadVideoById(videoId);
        })
        .catch(() => fail(t));
    },
    setVolume(volume) {
      target = volume;
      if (started && player) player.setVolume(Math.round(volume * 100));
    },
    ensurePlaying() {
      if (!started || !player) return;
      try {
        if (player.getPlayerState() !== 1) player.playVideo();
      } catch {
        /* ignore */
      }
    },
    isActive() {
      return started;
    },
    stop() {
      token++;
      clearTimer();
      failCb = null;
      started = false;
      try {
        player?.stopVideo();
      } catch {
        /* ignore */
      }
    },
    destroy() {
      destroyed = true;
      token++;
      clearTimer();
      try {
        player?.destroy();
      } catch {
        /* ignore */
      }
      host.remove();
    },
  };
}
