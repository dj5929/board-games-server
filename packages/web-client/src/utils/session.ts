import { isGameType, type GameType } from '@packages/engine-core';

const SESSION_STORAGE_KEY = 'bgs_active_session';

export interface GameConfig {
  roomId: string;
  localPlayerIds: string[];
  gameType: GameType;
  sessionToken: string;
  spectatorId?: string | undefined;
  roomCode?: string | undefined;
}

export function loadStoredSession(): GameConfig | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    // Deep links (?join= / ?watch=) always take precedence over an old session.
    const params = new URLSearchParams(window.location.search);
    if (params.has('join') || params.has('watch')) return null;

    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GameConfig>;
    if (
      typeof parsed.roomId !== 'string' ||
      parsed.roomId.trim().length === 0 ||
      typeof parsed.sessionToken !== 'string' ||
      parsed.sessionToken.trim().length === 0 ||
      !Array.isArray(parsed.localPlayerIds) ||
      !parsed.localPlayerIds.every((id): id is string => typeof id === 'string' && id.trim().length > 0) ||
      typeof parsed.gameType !== 'string' ||
      !isGameType(parsed.gameType)
    ) {
      return null;
    }
    const spectatorId =
      typeof parsed.spectatorId === 'string' && parsed.spectatorId.trim().length > 0
        ? parsed.spectatorId
        : undefined;
    if (!spectatorId && parsed.localPlayerIds.length === 0) {
      return null;
    }
    return {
      roomId: parsed.roomId,
      localPlayerIds: parsed.localPlayerIds,
      gameType: parsed.gameType,
      sessionToken: parsed.sessionToken,
      spectatorId,
      roomCode: typeof parsed.roomCode === 'string' ? parsed.roomCode : undefined,
    };
  } catch {
    return null;
  }
}

export function saveStoredSession(config: GameConfig | null): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (!config) {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // Ignore storage quota/security errors.
  }
}

export function clearStoredSession(): void {
  saveStoredSession(null);
}
