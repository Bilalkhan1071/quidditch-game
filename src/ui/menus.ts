import { CONFIG, TEAMS } from '../config';
import { saveSettings, type Settings } from '../game/settings';
import { ACTIONS, defaultBindings, isBindable, keyName, rebind, type Action } from '../input/bindings';
import type { TeamId } from '../sim/pitch';
import { el } from './dom';

export interface MenuEvents {
  start(): void;
  resume(): void;
  restart(): void;
  quit(): void;
  /** Pitch size changed on the start menu. */
  worldChanged(): void;
}

type Screen = 'start' | 'pause' | 'settings' | 'none';

export class Menus {
  readonly root = el('div', { className: 'menus' });
  private screen: Screen = 'none';
  private cameFrom: 'start' | 'pause' = 'start';
  private message = '';
  /** Set while waiting for a new key. */
  private rebinding: Action | null = null;

  constructor(private readonly settings: Settings, private readonly events: MenuEvents) {
    // Capture phase, so the key being bound never reaches a focused button.
    addEventListener('keydown', (e) => this.onKey(e), true);
    addEventListener('mousedown', (e) => this.onMouse(e), true);
    addEventListener('contextmenu', (e) => this.screen === 'settings' && e.preventDefault());
  }

  show(screen: Screen, message = ''): void {
    if (screen === 'start' || screen === 'pause') this.cameFrom = screen;
    this.screen = screen;
    this.message = message;
    this.rebinding = null;
    this.render(true);
  }

  private render(moveFocus = false): void {
    const scroll = this.root.querySelector('.panel')?.scrollTop ?? 0;
    this.root.replaceChildren();
    if (this.screen === 'none') return;
    const panel = { start: () => this.start(), pause: () => this.pause(), settings: () => this.options() }[this.screen]();
    this.root.append(panel);
    if (moveFocus) panel.querySelector<HTMLElement>('.primary')?.focus();
    else panel.scrollTop = scroll;
  }

  private start(): HTMLElement {
    const s = this.settings;
    return el('section', { className: 'panel' },
      el('h1', {}, 'Quidditch'),
      el('p', { className: 'lead' }, 'Ten points a goal, two Bludgers loose, no clock.'),
      this.choice('Team', TEAMS.map((t, i) => ({ value: i as TeamId, label: t.name })), s.team, (v) => (s.team = v)),
      this.choice('Position', [{ value: 'chaser', label: 'Chaser' }, { value: 'beater', label: 'Beater' }, { value: 'keeper', label: 'Keeper' }] as const, s.role, (v) => (s.role = v)),
      this.choice('Difficulty', [{ value: 'easy', label: 'Easy' }, { value: 'normal', label: 'Normal' }, { value: 'hard', label: 'Hard' }] as const, s.difficulty, (v) => (s.difficulty = v)),
      this.choice('Pitch size', CONFIG.pitch.scaleOptions.map((v) => ({ value: v as number, label: `${v}×` })), s.pitchScale, (v) => {
        s.pitchScale = v;
        this.events.worldChanged();
      }),
      this.notice(),
      this.button('Start match', () => this.events.start(), 'primary'),
      this.button('Controls and settings', () => this.show('settings')),
    );
  }

  private pause(): HTMLElement {
    return el('section', { className: 'panel' },
      el('h1', {}, 'Paused'),
      this.notice(),
      this.button('Resume', () => this.events.resume(), 'primary'),
      this.button('Restart match', () => this.events.restart()),
      this.button('Controls and settings', () => this.show('settings')),
      this.button('Quit to start menu', () => this.events.quit()),
    );
  }

  private options(): HTMLElement {
    const s = this.settings;
    const value = el('output', {}, s.sensitivity.toFixed(1));
    const slider = el('input', {
      type: 'range', id: 'sensitivity', min: String(CONFIG.input.sensitivityMin),
      max: String(CONFIG.input.sensitivityMax), step: '0.1',
    });
    slider.value = String(s.sensitivity);
    slider.oninput = () => {
      s.sensitivity = Number(slider.value);
      value.textContent = s.sensitivity.toFixed(1);
      saveSettings(s);
    };
    const invert = el('input', { type: 'checkbox', id: 'invert', checked: s.invertY });
    invert.onchange = () => {
      s.invertY = invert.checked;
      saveSettings(s);
    };

    const keys = el('div', { className: 'keys' });
    for (const { id, label } of ACTIONS) {
      const waiting = this.rebinding === id;
      const key = this.button(waiting ? 'Press a key…' : keyName(s.bindings[id]), () => {
        this.rebinding = id;
        this.render();
      }, waiting ? 'key waiting' : 'key');
      key.dataset.action = id;
      key.setAttribute('aria-label', `${label}: ${keyName(s.bindings[id])}. Change key`);
      keys.append(el('span', {}, label), key);
    }

    return el('section', { className: 'panel wide' },
      el('h1', {}, 'Controls'),
      el('div', { className: 'row' }, el('label', { htmlFor: 'sensitivity' }, 'Mouse sensitivity'), slider, value),
      el('div', { className: 'row' }, el('label', { htmlFor: 'invert' }, 'Invert vertical aim'), invert),
      el('p', { className: 'hint' }, 'Move the mouse to steer. Click a key to change it; Esc cancels. Esc always pauses.'),
      keys,
      this.button('Back', () => this.show(this.cameFrom), 'primary'),
      this.button('Reset keys to default', () => {
        s.bindings = defaultBindings();
        saveSettings(s);
        this.render();
      }),
    );
  }

  private button(label: string, onclick: () => void, className = ''): HTMLButtonElement {
    return el('button', { type: 'button', className, onclick }, label);
  }

  private notice(): HTMLElement {
    const p = el('p', { className: 'message' }, this.message);
    p.setAttribute('role', 'status');
    return p;
  }

  private choice<T>(legend: string, options: readonly { value: T; label: string }[], current: T, pick: (v: T) => unknown): HTMLElement {
    const set = el('fieldset', {}, el('legend', {}, legend));
    for (const { value, label } of options) {
      const input = el('input', { type: 'radio', name: legend, checked: value === current });
      input.onchange = () => {
        pick(value);
        saveSettings(this.settings);
      };
      set.append(el('label', {}, input, el('span', {}, label)));
    }
    return set;
  }

  private onKey(e: KeyboardEvent): void {
    if (this.rebinding) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code === 'Escape') {
        this.rebinding = null;
        this.render();
      } else this.finishRebind(e.code);
    } else if (this.screen === 'settings' && e.code === 'Escape') {
      this.show(this.cameFrom);
    }
  }

  private onMouse(e: MouseEvent): void {
    if (!this.rebinding) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // Swallow the click that follows, or it would press whatever is under the pointer.
    addEventListener('click', (c) => c.stopImmediatePropagation(), { capture: true, once: true });
    this.finishRebind(`Mouse${e.button}`);
  }

  private finishRebind(code: string): void {
    if (!isBindable(code)) return;
    this.settings.bindings = rebind(this.settings.bindings, this.rebinding!, code);
    saveSettings(this.settings);
    this.rebinding = null;
    this.render();
  }
}
