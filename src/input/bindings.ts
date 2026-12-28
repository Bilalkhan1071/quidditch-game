/** Which physical key or mouse button triggers each action. No DOM access, so it can be tested. */
export const ACTIONS = [
  { id: 'main', label: 'Main action (hold to charge)', key: 'Mouse0' },
  { id: 'secondary', label: 'Secondary action', key: 'Mouse2' },
  // Keyboard twins for trackpads, where right-clicking or holding a click while steering is awkward.
  { id: 'mainAlt', label: 'Main action (trackpad key)', key: 'KeyZ' },
  { id: 'secondaryAlt', label: 'Secondary action (trackpad key)', key: 'KeyX' },
  { id: 'accelerate', label: 'Accelerate', key: 'KeyW' },
  { id: 'brake', label: 'Brake to hover', key: 'KeyS' },
  { id: 'strafeLeft', label: 'Strafe left', key: 'KeyA' },
  { id: 'strafeRight', label: 'Strafe right', key: 'KeyD' },
  { id: 'climb', label: 'Climb', key: 'Space' },
  { id: 'descend', label: 'Descend', key: 'KeyC' },
  { id: 'boost', label: 'Boost', key: 'ShiftLeft' },
  { id: 'dodgeLeft', label: 'Barrel roll left', key: 'KeyQ' },
  { id: 'dodgeRight', label: 'Barrel roll right', key: 'KeyE' },
  { id: 'sloth', label: 'Sloth Grip Roll (hold)', key: 'KeyR' },
  { id: 'lookBehind', label: 'Look behind (hold)', key: 'KeyV' },
  { id: 'lockCamera', label: 'Lock camera on your ball', key: 'KeyF' },
  { id: 'playChaser', label: 'Play Chaser (again for the next one)', key: 'Digit1' },
  { id: 'playBeater', label: 'Play Beater (again for the other one)', key: 'Digit2' },
  { id: 'playKeeper', label: 'Play Keeper', key: 'Digit3' },
  { id: 'playSeeker', label: 'Play Seeker', key: 'Digit4' },
] as const;

export type Action = (typeof ACTIONS)[number]['id'];
export type Bindings = Record<Action, string>;

export const defaultBindings = (): Bindings =>
  Object.fromEntries(ACTIONS.map((a) => [a.id, a.key])) as Bindings;

/** Esc always pauses, and Ctrl/Alt/Meta collide with browser shortcuts. */
export const isBindable = (code: string): boolean =>
  code !== '' && !/^(Escape|Control|Alt|Meta|OS|F\d+$)/.test(code);

/** Bind a key. If another action already uses it, the two swap, so nothing is left unbound. */
export function rebind(bindings: Bindings, action: Action, code: string): Bindings {
  if (!isBindable(code)) return bindings;
  const next = { ...bindings };
  const other = ACTIONS.find((a) => a.id !== action && bindings[a.id] === code);
  if (other) next[other.id] = bindings[action];
  next[action] = code;
  return next;
}

const SPARE_KEYS = ['KeyG', 'KeyT', 'KeyB', 'KeyH', 'KeyN', 'KeyM', 'KeyY', 'KeyU', 'KeyJ', 'KeyK', 'KeyL', 'KeyP'];

/**
 * Rebuild saved bindings. An action added since they were saved takes its default key,
 * or a spare one if the player already uses that key, so an update never undoes their choices.
 */
export function parseBindings(raw: unknown): Bindings {
  const defaults = defaultBindings();
  if (typeof raw !== 'object' || raw === null) return defaults;
  const saved = raw as Record<string, unknown>;
  const next = { ...defaults };
  const used = new Set<string>();
  const added: Action[] = [];
  for (const { id } of ACTIONS) {
    const code = saved[id];
    if (typeof code === 'string' && isBindable(code)) {
      next[id] = code;
      used.add(code);
    } else added.push(id);
  }
  for (const id of added) {
    if (used.has(next[id])) next[id] = SPARE_KEYS.find((k) => !used.has(k)) ?? next[id];
    used.add(next[id]);
  }
  return new Set(Object.values(next)).size === ACTIONS.length ? next : defaults;
}

const NAMES: Record<string, string> = {
  ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', Space: 'Space',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Mouse0: 'Left mouse', Mouse1: 'Middle mouse', Mouse2: 'Right mouse',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
};

export const keyName = (code: string): string =>
  NAMES[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ').replace(/^Mouse/, 'Mouse ');
