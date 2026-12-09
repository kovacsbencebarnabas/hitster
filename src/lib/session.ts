export interface PartySession {
  playerId: string;
  name: string;
}

export function loadSession(code: string): PartySession | null {
  try {
    const raw = sessionStorage.getItem(`hitster:${code.toUpperCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PartySession;
    if (!parsed.playerId || !parsed.name) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSession(code: string, session: PartySession) {
  sessionStorage.setItem(`hitster:${code.toUpperCase()}`, JSON.stringify(session));
}

export function clearSession(code: string) {
  sessionStorage.removeItem(`hitster:${code.toUpperCase()}`);
}
