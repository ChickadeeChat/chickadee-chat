import { describe, expect, it, vi } from 'vitest';
import { createKitten, type KittenJson } from './kitten';

// Rows of 2 floats; voice A holds 0..5 (3 rows), voice B 10..15.
const config: KittenJson = {
  sampleRate: 24000,
  trim: 2,
  symbols: ['$', 'a', 'b', 'a', '.'],
  styleRows: 3,
  styleDim: 2,
  voices: [
    { alias: 'A', id: 'a-id', speed: 0.8 },
    { alias: 'B', id: 'b-id', speed: 1.2 },
  ],
};
const voices = Float32Array.from([0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15]);

function setup(samples = [1, 2, 3, 4, 5]) {
  const run = vi.fn(async (_ids: number[], _style: Float32Array, _speed: number) => Float32Array.from(samples));
  return { run, kitten: createKitten(config, voices, run) };
}

describe('createKitten', () => {
  it('lists the voice aliases in pack order', () => {
    expect(setup().kitten.voices).toEqual(['A', 'B']);
  });

  it('pads the ids and lets a later duplicate symbol win', async () => {
    const { run, kitten } = setup();
    await kitten.render('ab.', 1, 'A');
    // a is 3 (its later index), b 2, "." 4; start pad, end marker 10, end pad.
    expect(run.mock.calls[0][0]).toEqual([0, 3, 2, 4, 10, 0]);
  });

  it('drops symbols outside the table', async () => {
    const { run, kitten } = setup();
    await kitten.render('a zb', 1, 'A');
    expect(run.mock.calls[0][0]).toEqual([0, 3, 2, 10, 0]);
  });

  it('picks the style row by length, clamped to the table', async () => {
    const { run, kitten } = setup();
    await kitten.render('a', 1, 'B');
    expect(Array.from(run.mock.calls[0][1])).toEqual([12, 13]);
    await kitten.render('a', 99, 'B');
    expect(Array.from(run.mock.calls[1][1])).toEqual([14, 15]);
  });

  it('runs each voice at its own speed', async () => {
    const { run, kitten } = setup();
    await kitten.render('a', 0, 'A');
    await kitten.render('a', 0, 'B');
    expect(run.mock.calls.map((c) => c[2])).toEqual([0.8, 1.2]);
  });

  it('multiplies the voice speed by the rate, 1 when omitted', async () => {
    const { run, kitten } = setup();
    await kitten.render('a', 0, 'B', 1.25);
    await kitten.render('a', 0, 'B');
    expect(run.mock.calls.map((c) => c[2])).toEqual([1.2 * 1.25, 1.2]);
  });

  it('cuts the trim off the clip end', async () => {
    expect(Array.from(await setup().kitten.render('a', 0, 'A'))).toEqual([1, 2, 3]);
    expect((await setup([1]).kitten.render('a', 0, 'A')).length).toBe(0);
  });

  it('throws for an unknown voice', async () => {
    const { run, kitten } = setup();
    await expect(kitten.render('a', 0, 'Z')).rejects.toThrow('unknown voice');
    expect(run).not.toHaveBeenCalled();
  });
});
