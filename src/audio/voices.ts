/**
 * Builds crowd recordings from scratch: each voice is mostly breath, with a little buzz, shaped
 * by the resonances of a vowel. Breath matters: a real crowd blurs into a rush of sound, while
 * clear held notes sound like machinery humming.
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

/** Add one voice making one sound. Anything past the end wraps to the start, so loops have no seam. */
function sing(out: Float32Array, note: Note, random: Random): void {
  const { start, seconds, pitch, glide = 1, vowel, volume, breath = 0.8 } = note;
  const n = Math.floor(seconds * VOICE_RATE);
  const from = Math.floor(start * VOICE_RATE);
  const [f1, f2] = VOWELS[vowel].map((f) => f * (0.85 + random() * 0.3));
  const resonator = (f: number, width: number, gain: number) => {
    const r = Math.exp((-Math.PI * width) / VOICE_RATE);
    return { a: 2 * r * Math.cos((2 * Math.PI * f) / VOICE_RATE), b: -r * r, g: (1 - r) * gain, y1: 0, y2: 0 };
  };
  // Wide resonances, plus a bright third one that carries over distance.
  const mouth = [resonator(f1, 220, 1), resonator(f2, 280, 0.9), resonator(2500 + random() * 700, 500, 0.7)];
  let phase = random();
  let drift = 1;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    // Shouting voices waver constantly, which keeps them from settling into a note.
    if (i % 64 === 0) drift += (random() - 0.5) * 0.05 + (1 - drift) * 0.08;
    phase += (pitch * drift * (1 + (glide - 1) * t)) / VOICE_RATE;
    phase -= Math.floor(phase);
    const x = (2 * phase - 1) * (1 - breath) + (random() * 2 - 1) * breath;
    let y = 0;
    for (const m of mouth) {
      const v = m.g * x + m.a * m.y1 + m.b * m.y2;
      m.y2 = m.y1;
      m.y1 = v;
      y += v;
    }
    const envelope = Math.min(1, t * 6) * Math.min(1, (1 - t) * 3);
    out[(from + i) % out.length] += y * envelope * volume;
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

/** Take out the rumble below normal voices. Runs round twice so a loop still joins up. */
function thin(out: Float32Array, cutoff: number): void {
  const k = Math.exp((-2 * Math.PI * cutoff) / VOICE_RATE);
  for (let stage = 0; stage < 2; stage++) {
    let x1 = 0;
    let y1 = 0;
    const input = out.slice();
    for (let i = -input.length; i < input.length; i++) {
      const x = input[(i + input.length) % input.length];
      y1 = k * (y1 + x - x1);
      x1 = x;
      if (i >= 0) out[i] = y1;
    }
  }
}

/** Remove rumble, scale to a set average loudness, then round off any stray peaks. */
function level(out: Float32Array, loudness: number): Float32Array {
  thin(out, 300);
  let sum = 0;
  for (const v of out) sum += v * v;
  const k = loudness / Math.max(1e-9, Math.sqrt(sum / out.length));
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * k);
  return out;
}

const blank = (seconds: number): Float32Array => new Float32Array(Math.floor(seconds * VOICE_RATE));
const near = (random: Random): number => 0.25 + random() ** 2;

/** Thousands of people talking at once: many voices in short, quick, overlapping syllables. */
export function murmur(random: Random, seconds = 8, voices = 60): Float32Array {
  const out = blank(seconds);
  for (let v = 0; v < voices; v++) {
    const pitch = 120 + random() * 170;
    const volume = near(random);
    for (let t = random(); t < seconds; t += random() < 0.18 ? 0.3 + random() * 0.8 : 0.02 + random() * 0.09) {
      const length = 0.06 + random() * 0.15;
      sing(out, { start: t, seconds: length, pitch: pitch * (0.85 + random() * 0.5), glide: 0.8 + random() * 0.5, vowel: pick(['ah', 'oh', 'eh', 'uh', 'eh'], random), volume, breath: 0.7 }, random);
      t += length;
    }
  }
  return level(out, 0.2);
}

/** A roar that can be looped: a rush of overlapping shouts, no two alike. */
export function roar(random: Random, seconds = 6, voices = 80): Float32Array {
  const out = blank(seconds);
  for (let v = 0; v < voices; v++) {
    const pitch = 230 + random() * 330;
    for (let t = random() * 0.5; t < seconds; t += random() * 0.2) {
      const length = 0.25 + random() * 0.7;
      sing(out, { start: t, seconds: length, pitch: pitch * (0.85 + random() * 0.4), glide: 0.8 + random() * 0.5, vowel: pick(['ah', 'eh', 'ah', 'uh'], random), volume: near(random), breath: 0.8 }, random);
      t += length;
    }
  }
  return level(out, 0.24);
}

/** Everyone reacting at once, though never together: a sharp intake for 'ooh', a sigh for 'aww'. */
export function gasp(random: Random, kind: 'ooh' | 'aww', voices = 90): Float32Array {
  const out = blank(1.5);
  for (let v = 0; v < voices; v++) {
    const pitch = 210 + random() * 260;
    // Most react straight away and a few come in late.
    const start = random() ** 2 * 0.45;
    const volume = near(random);
    const up = kind === 'ooh';
    sing(out, {
      start, seconds: (up ? 0.4 : 0.55) + random() * 0.4, pitch, volume, breath: 0.82,
      glide: up ? 1.05 + random() * 0.4 : 0.75 + random() * 0.15,
      vowel: pick(up ? ['oh', 'oo', 'uh'] : ['ah', 'uh', 'oh'], random),
    }, random);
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
  { beat: 0.38, root: 247, notes: [[1, 0], [1, 5], [2, 3], [1, 0], [1, 5], [2, 7]], claps: [8, 9, 10, 10.5, 11] },
  { beat: 0.34, root: 262, notes: [[1.5, 7], [0.5, 5], [2, 3], [1.5, 7], [0.5, 5], [2, 0]], claps: [8, 8.5, 9, 10, 11] },
];

export function chant(random: Random, team: 0 | 1, voices = 60): Float32Array {
  const { beat, root, notes, claps } = CHANTS[team];
  const out = blank(beat * 12 * 2 + 0.5);
  for (let round = 0; round < 2; round++) {
    const begin = round * beat * 12;
    for (let v = 0; v < voices; v++) {
      // A crowd is never quite together or quite in tune, and some sing an octave up.
      const late = random() * 0.1;
      const tuning = (random() < 0.25 ? 2 : 1) * (0.96 + random() * 0.08);
      const volume = near(random);
      let at = 0;
      for (const [beats, semitones] of notes) {
        const pitch = root * 2 ** (semitones / 12) * tuning;
        sing(out, { start: begin + at * beat + late, seconds: beats * beat * 0.7, pitch, vowel: beats > 1 ? 'oh' : 'eh', volume, breath: 0.6 }, random);
        at += beats;
      }
    }
    for (const c of claps) for (let p = 0; p < 30; p++) clap(out, begin + c * beat + random() * 0.035, 2.2 * near(random), random);
  }
  return level(out, 0.2);
}
