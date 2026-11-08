import { describe, expect, it, vi } from 'vitest';
import { createKitten, type KittenJson } from './kitten';

// Rows of 2 floats; stock voice A holds 0..5 (3 rows), stock voice B 10..15.
const config: KittenJson = {
  sampleRate: 24000,
  trim: 2,
  symbols: ['$', 'a', 'b', 'a', '.'],
  styleRows: 3,
  styleDim: 2,
  stock: [
    { alias: 'A', speed: 0.8 },
    { alias: 'B', speed: 1.2 },
  ],
  voices: [{ alias: 'Mix', id: 'A*0.5+B*0.5', speed: 1.5 }],
};
const voices = Float32Array.from([0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15]);

function setup(samples = [1, 2, 3, 4, 5]) {
  const run = vi.fn(async (_ids: number[], _style: Float32Array, _speed: number) => Float32Array.from(samples));
  return { run, kitten: createKitten(config, voices, run) };
}

describe('createKitten', () => {
  it('lists the voice aliases in pack order', () => {
    expect(setup().kitten.voices).toEqual(['Mix']);
  });

  it('pads the ids and lets a later duplicate symbol win', async () => {
    const { run, kitten } = setup();
    await kitten.render('ab.', 1, 'Mix');
    // a is 3 (its later index), b 2, "." 4; start pad, end marker 10, end pad.
    expect(run.mock.calls[0][0]).toEqual([0, 3, 2, 4, 10, 0]);
  });

  it('drops symbols outside the table', async () => {
    const { run, kitten } = setup();
    await kitten.render('a zb', 1, 'Mix');
    expect(run.mock.calls[0][0]).toEqual([0, 3, 2, 10, 0]);
  });

  it('blends a named voice from its recipe, picking the style row by length, clamped to the table', async () => {
    const { run, kitten } = setup();
    await kitten.render('a', 1, 'Mix');
    expect(Array.from(run.mock.calls[0][1])).toEqual([7, 8]);
    await kitten.render('a', 99, 'Mix');
    expect(Array.from(run.mock.calls[1][1])).toEqual([9, 10]);
  });

  it('blends a recipe by its weights', async () => {
    const { run, kitten } = setup();
    await kitten.render('a', 1, 'A*0.25+B*0.75');
    expect(Array.from(run.mock.calls[0][1])).toEqual([9.5, 10.5]);
    await kitten.render('a', 1, 'A*0.00+B*1.00');
    expect(Array.from(run.mock.calls[1][1])).toEqual([12, 13]);
  });

  it("runs a named voice at its own speed and a recipe at its stock voices' weighted speed", async () => {
    const { run, kitten } = setup();
    await kitten.render('a', 0, 'Mix');
    await kitten.render('a', 0, 'A*0.25+B*0.75');
    expect(run.mock.calls[0][2]).toBe(1.5);
    expect(run.mock.calls[1][2]).toBeCloseTo(1.1);
  });

  it('multiplies the voice speed by the rate, 1 when omitted', async () => {
    const { run, kitten } = setup();
    await kitten.render('a', 0, 'Mix', 1.25);
    await kitten.render('a', 0, 'Mix');
    expect(run.mock.calls.map((c) => c[2])).toEqual([1.5 * 1.25, 1.5]);
  });

  it('cuts the trim off the clip end', async () => {
    expect(Array.from(await setup().kitten.render('a', 0, 'Mix'))).toEqual([1, 2, 3]);
    expect((await setup([1]).kitten.render('a', 0, 'Mix')).length).toBe(0);
  });

  it.each(['Z', 'A', 'A*0.5+Z*0.5', 'A*x+B*0.5', 'A*1.5+B*0.5', 'A*-1+B*1'])('throws for the unknown voice %s', async (voice) => {
    const { run, kitten } = setup();
    await expect(kitten.render('a', 0, voice)).rejects.toThrow('unknown voice');
    expect(run).not.toHaveBeenCalled();
  });
});
