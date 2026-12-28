import { applause, chant, gasp, murmur, roar } from './voices';

/**
 * Records the crowd on a background thread. It takes most of a second of solid
 * number-crunching, which would otherwise drop frames at the start of a match.
 */
const r = Math.random;
const RECIPES = {
  murmur: () => murmur(r), roar: () => roar(r), applause: () => applause(r),
  ooh: () => gasp(r, 'ooh'), aww: () => gasp(r, 'aww'), chant0: () => chant(r, 0), chant1: () => chant(r, 1),
};

export type Clip = keyof typeof RECIPES;
export interface Recording {
  clip: Clip;
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer>;
}

// A separate recording for each ear makes it sound like it is all around.
for (const clip of Object.keys(RECIPES) as Clip[]) {
  const recording = { clip, left: RECIPES[clip](), right: RECIPES[clip]() } as Recording;
  postMessage(recording, { transfer: [recording.left.buffer, recording.right.buffer] });
}
