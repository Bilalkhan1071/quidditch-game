import { describe, expect, it } from 'vitest';
import { FixedStep } from '../src/game/fixedStep';
import { defaultSettings, parseSettings } from '../src/game/settings';
import { ACTIONS, defaultBindings, parseBindings, rebind } from '../src/input/bindings';

describe('fixed step', () => {
  it('runs the same number of ticks at any frame rate', () => {
    for (const fps of [30, 60, 144]) {
      const clock = new FixedStep(60, 6);
      let ticks = 0;
      for (let i = 0; i < fps * 10; i++) clock.advance(1 / fps, () => ticks++);
      expect(Math.abs(ticks - 600)).toBeLessThanOrEqual(1);
    }
  });

  it('drops time after a stall instead of catching up', () => {
    const clock = new FixedStep(60, 6);
    let ticks = 0;
    expect(clock.advance(5, () => ticks++)).toBe(0);
    expect(ticks).toBe(6);
  });
});

describe('key bindings', () => {
  it('has a unique default for every action', () => {
    expect(new Set(ACTIONS.map((a) => a.key)).size).toBe(ACTIONS.length);
  });

  it('swaps keys on conflict so no action is lost', () => {
    const b = rebind(defaultBindings(), 'climb', 'KeyW');
    expect(b.climb).toBe('KeyW');
    expect(b.accelerate).toBe('Space');
  });

  it('refuses Esc and browser shortcut keys', () => {
    for (const code of ['Escape', 'ControlLeft', 'MetaLeft', 'AltRight', 'F5', '']) {
      expect(rebind(defaultBindings(), 'boost', code)).toEqual(defaultBindings());
    }
    expect(rebind(defaultBindings(), 'boost', 'KeyG').boost).toBe('KeyG');
  });

  it('gives new actions a free key without disturbing older saved choices', () => {
    const { secondaryAlt, playSeeker, ...older } = defaultBindings();
    const saved = { ...older, climb: secondaryAlt };
    const b = parseBindings(saved);
    expect(b.climb).toBe(secondaryAlt);
    expect(b.playSeeker).toBe(playSeeker);
    expect(b.secondaryAlt).not.toBe(secondaryAlt);
    expect(new Set(Object.values(b)).size).toBe(ACTIONS.length);
  });

  it('ignores saved bindings with duplicates', () => {
    expect(parseBindings({ ...defaultBindings(), climb: 'KeyW' })).toEqual(defaultBindings());
  });
});

describe('settings', () => {
  it('survives a save and load', () => {
    const s = { ...defaultSettings(), sensitivity: 1.7, invertY: true, pitchScale: 3, team: 1 as const, role: 'keeper' as const, difficulty: 'hard' as const, fouls: 'full' as const, volume: 0.2 };
    expect(parseSettings(JSON.stringify(s))).toEqual(s);
  });

  it('falls back when saved data is damaged', () => {
    for (const bad of [null, '', 'nope', 'null', '[]', '{"sensitivity":"x","pitchScale":99,"bindings":4}']) {
      expect(parseSettings(bad)).toEqual(defaultSettings());
    }
    expect(parseSettings('{"sensitivity":500}').sensitivity).toBe(3);
  });
});
