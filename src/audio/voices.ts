/**
 * Builds crowd recordings from scratch: each voice is a buzz shaped by two vowel resonances.
 * Plain number arrays, no Web Audio, so this can be tested without a browser.
 */
export const VOICE_RATE = 22050;

type Random = () => number;

/** The two main resonances, in Hz, of a few open vowels. */
const VOWELS = { ah: [730, 1090], oh: [500, 850], eh: [560, 1750], uh: [600, 1150], oo: [330, 820] } as const;
type Vowel = keyof typeof VOWELS;
const pick = <T>(list: readonly T[], random: Random): T => list[Math.floor(random() * list.length)];

interface Note {
  start: number;
  seconds: number;
  pitch: number;
  /** Pitch at the end as a multiple of the start: below 1 falls, above 1 rises. */
  glide?: number;
  vowel: Vowel;
  volume: number;
  /** Share of breathy noise, for shouting. */
  breath?: number;
}

/** Add one voice singing one note. Anything past the end wraps to the start, so loops have no seam. */
function sing(out: Float32Array, note: Note, random: Random): void {
  const { start, seconds, pitch, glide = 1, vowel, volume, breath = 0.1 } = note;
  const n = Math.floor(seconds * VOICE_RATE);
  const from = Math.floor(start * VOICE_RATE);
  const [f1, f2] = VOWELS[vowel].map((f) => f * (0.92 + random() * 0.16));
  const resonator = (f: number, width: number) => {
    const r = Math.exp((-Math.PI * width) / VOICE_RATE);
    return { a: 2 * r * Math.cos((2 * Math.PI * f) / VOICE_RATE), b: -r * r, g: 1 - r, y1: 0, y2: 0 };
  };
  const low = resonator(f1, 110);
  const high = resonator(f2, 150);
  const wobble = 4 + random() * 3;
  let phase = random();
  for (let i = 0; i < n; i++) {
    const t = i / n;
    phase += (pitch * (1 + (glide - 1) * t) * (1 + 0.012 * Math.sin((i / VOICE_RATE) * wobble * 6.283))) / VOICE_RATE;
    phase -= Math.floor(phase);
    const x = (2 * phase - 1) * (1 - breath) + (random() * 2 - 1) * breath;
    const a = low.g * x + low.a * low.y1 + low.b * low.y2;
    low.y2 = low.y1;
    low.y1 = a;
    const b = high.g * x + high.a * high.y1 + high.b * high.y2;
    high.y2 = high.y1;
    high.y1 = b;
    // Quick to start, slower to die away.
    const envelope = Math.min(1, t * 8) * Math.min(1, (1 - t) * 4);
    out[(from + i) % out.length] += (a + b * 0.7) * envelope * volume;
  }
}

/** One pair of hands: a very short burst of noise. */
function clap(out: Float32Array, at: number, volume: number, random: Random): void {
  const from = Math.floor(at * VOICE_RATE);
  const n = Math.floor(0.03 * VOICE_RATE);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const x = (random() * 2 - 1) * Math.exp(-i / (n * 0.22));
    // Taking away the previous sample thins out the low end, like a real clap.
    out[(from + i) % out.length] += (x - last * 0.6) * volume;
    last = x;
  }
}

/** Scale to a set average loudness, then round off any stray peaks. */
function level(out: Float32Array, loudness: number): Float32Array {
  let sum = 0;
  for (const v of out) sum += v * v;
  const k = loudness / Math.max(1e-9, Math.sqrt(sum / out.length));
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * k);
  return out;
}

const blank = (seconds: number): Float32Array => new Float32Array(Math.floor(seconds * VOICE_RATE));
const near = (random: Random): number => 0.25 + random() ** 2;

/** Thousands of people talking at once: many voices in short, overlapping syllables. */
export function murmur(random: Random, seconds = 8, voices = 26): Float32Array {
  const out = blank(seconds);
  for (let v = 0; v < voices; v++) {
    const pitch = 95 + random() * 150;
    const volume = near(random);
    for (let t = random(); t < seconds; t += random() < 0.15 ? 0.4 + random() : 0.02 + random() * 0.12) {
      const length = 0.1 + random() * 0.24;
      sing(out, { start: t, seconds: length, pitch: pitch * (0.88 + random() * 0.35), glide: 0.85 + random() * 0.3, vowel: pick(['ah', 'oh', 'eh', 'uh', 'oo'], random), volume }, random);
      t += length;
    }
  }
  return level(out, 0.2);
}

/** A roar that can be looped: long, high, breathy shouts. */
export function roar(random: Random, seconds = 6, voices = 34): Float32Array {
  const out = blank(seconds);
  for (let v = 0; v < voices; v++) {
    const pitch = 170 + random() * 260;
    for (let t = random() * 0.5; t < seconds; t += random() * 0.25) {
      const length = 0.6 + random() * 1.6;
      sing(out, { start: t, seconds: length, pitch: pitch * (0.9 + random() * 0.25), glide: 0.9 + random() * 0.25, vowel: pick(['ah', 'eh', 'ah', 'oh'], random), volume: near(random), breath: 0.35 }, random);
      t += length;
    }
  }
  return level(out, 0.24);
}

/** Everyone reacting together: 'ooh' rises and falls back, 'aww' sinks. */
export function gasp(random: Random, kind: 'ooh' | 'aww', voices = 36): Float32Array {
  const seconds = kind === 'ooh' ? 1.5 : 2;
  const out = blank(seconds + 0.4);
  for (let v = 0; v < voices; v++) {
    const pitch = (kind === 'ooh' ? 150 : 175) + random() * 130;
    const start = random() * 0.22;
    const volume = near(random);
    if (kind === 'ooh') {
      sing(out, { start, seconds: 0.55, pitch, glide: 1.35, vowel: 'oo', volume, breath: 0.2 }, random);
      sing(out, { start: start + 0.4, seconds: 0.8, pitch: pitch * 1.33, glide: 0.8, vowel: 'oh', volume, breath: 0.2 }, random);
    } else {
      sing(out, { start, seconds: 1.3 + random() * 0.5, pitch: pitch * 1.2, glide: 0.62, vowel: pick(['ah', 'oh'], random), volume, breath: 0.2 }, random);
    }
  }
  return level(out, 0.24);
}

/** Loose applause that can be looped. */
export function applause(random: Random, seconds = 4, people = 70): Float32Array {
  const out = blank(seconds);
  for (let p = 0; p < people; p++) {
    const gap = 0.17 + random() * 0.12;
    const volume = near(random);
    for (let t = random() * gap; t < seconds; t += gap * (0.9 + random() * 0.2)) clap(out, t, volume, random);
  }
  return level(out, 0.14);
}

/** Two short original chants, one per team, as [beats, semitones above the root], answered with claps. */
const CHANTS: readonly { beat: number; root: number; notes: [number, number][]; claps: number[] }[] = [
  { beat: 0.42, root: 147, notes: [[1, 0], [1, 5], [2, 3], [1, 0], [1, 5], [2, 7]], claps: [8, 9, 10, 10.5, 11] },
  { beat: 0.36, root: 165, notes: [[1.5, 7], [0.5, 5], [2, 3], [1.5, 7], [0.5, 5], [2, 0]], claps: [8, 8.5, 9, 10, 11] },
];

export function chant(random: Random, team: 0 | 1, voices = 26): Float32Array {
  const { beat, root, notes, claps } = CHANTS[team];
  const out = blank(beat * 12 * 2 + 0.5);
  for (let round = 0; round < 2; round++) {
    const begin = round * beat * 12;
    for (let v = 0; v < voices; v++) {
      // A crowd is never quite together or quite in tune, and some sing an octave up.
      const late = random() * 0.07;
      const tuning = (random() < 0.3 ? 2 : 1) * (0.985 + random() * 0.03);
      const volume = near(random);
      let at = 0;
      for (const [beats, semitones] of notes) {
        const pitch = root * 2 ** (semitones / 12) * tuning;
        sing(out, { start: begin + at * beat + late, seconds: beats * beat * 0.92, pitch, vowel: beats > 1 ? 'oh' : 'ah', volume, breath: 0.22 }, random);
        at += beats;
      }
    }
    for (const c of claps) for (let p = 0; p < 30; p++) clap(out, begin + c * beat + random() * 0.035, 2.2 * near(random), random);
  }
  return level(out, 0.2);
}
