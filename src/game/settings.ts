import { CONFIG, type Difficulty, type FoulSetting } from '../config';
import { defaultBindings, parseBindings, type Bindings } from '../input/bindings';
import type { TeamId } from '../sim/pitch';
import type { Role } from '../sim/types';
import { clamp } from '../sim/vec3';

export interface Settings {
  sensitivity: number;
  invertY: boolean;
  pitchScale: number;
  team: TeamId;
  role: Role;
  difficulty: Difficulty;
  fouls: FoulSetting;
  volume: number;
  bindings: Bindings;
}

const ROLES: readonly Role[] = ['chaser', 'beater', 'keeper', 'seeker'];

const KEY = 'quidditch.settings';

export const defaultSettings = (): Settings => ({
  sensitivity: 1, invertY: false, pitchScale: CONFIG.pitch.defaultScale, team: 0,
  role: 'chaser', difficulty: 'normal', fouls: 'relaxed', volume: CONFIG.audio.defaultVolume, bindings: defaultBindings(),
});

/** Rebuild settings from saved text, replacing anything missing or invalid. */
export function parseSettings(text: string | null): Settings {
  const d = defaultSettings();
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text ?? '{}') ?? {};
  } catch {
    return d;
  }
  const { sensitivityMin, sensitivityMax } = CONFIG.input;
  const scale = raw.pitchScale as number;
  return {
    sensitivity: Number.isFinite(raw.sensitivity)
      ? clamp(raw.sensitivity as number, sensitivityMin, sensitivityMax) : d.sensitivity,
    invertY: typeof raw.invertY === 'boolean' ? raw.invertY : d.invertY,
    pitchScale: (CONFIG.pitch.scaleOptions as readonly number[]).includes(scale) ? scale : d.pitchScale,
    team: raw.team === 1 ? 1 : 0,
    role: ROLES.includes(raw.role as Role) ? raw.role as Role : 'chaser',
    difficulty: Object.keys(CONFIG.ai.levels).includes(raw.difficulty as string) ? raw.difficulty as Difficulty : d.difficulty,
    fouls: raw.fouls === 'full' ? 'full' : 'relaxed',
    volume: Number.isFinite(raw.volume) ? clamp(raw.volume as number, 0, 1) : d.volume,
    bindings: parseBindings(raw.bindings),
  };
}

// Storage can be blocked (private windows, strict privacy settings); play on without it.
export function loadSettings(): Settings {
  try {
    return parseSettings(localStorage.getItem(KEY));
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* Settings simply last for this visit. */
  }
}
