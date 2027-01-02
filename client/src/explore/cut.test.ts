/** `unit:cut`: what is held whole is cut here as the server would cut it, and what is repeated to a source that doesn't give all series (T07-043). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/types';
import type { RankStat } from '../data/decode';
import type { SeriesFrame } from '../data/frames';
import { plannedAs } from '../test/exploreTestKit';
import { EMPTY_COMPLETENESS } from '../test/histogramFixtures';
import {
  cutHeld,
  holds,
  manyInError,
  manyOf,
  restApart,
  roomsOf,
  withOther,
  withRoom,
  type Cut,
} from './cut';
import { statOf } from '../vis/highest';
import type { RunOutcome } from './useExploreRun';

const frame = (labels: Record<string, string>, values: number[]): SeriesFrame => ({
  key: JSON.stringify(labels),
  labels,
  timestamps: Float64Array.from(values, (_, i) => i),
  values: Float64Array.from(values),
});
const answer = (text: string, series: SeriesFrame[], histogram = false): RunOutcome => ({
  text,
  planned: plannedAs(text, { histogram }),
  result: {
    kind: 'series',
    source: 'range',
    stepMs: 1,
    series,
    completeness: EMPTY_COMPLETENESS,
  },
  durationMs: 1,
});
const shown = (o: RunOutcome): string[] =>
  o.result.kind === 'series' ? o.result.series.map((s) => s.labels['i'] ?? '') : [];
const by = (o: Partial<Parameters<typeof cutHeld>[1]> = {}) =>
  ({ most: 2, by: 'mean', buckets: false, ...o }) as const;

describe('unit:cut', () => {
  // The cases of TestSelectTopNaN on the server: both must keep the same lines.
  const ss = [
    [90, NaN, 90],
    [1, 1, 1],
    [2, 2, 2],
    [3, Infinity, Infinity],
    [NaN, NaN, NaN],
  ].map((v, i) => frame({ i: 'abcde'.charAt(i) }, v));

  it.each(['mean', 'max', 'p95', 'last'] as const)(
    'keeps the highest %s in their order; a moment without a number doesn’t count',
    (stat) => {
      const o = cutHeld(answer('w', ss), by({ by: stat }));
      expect(shown(o)).toEqual(['a', 'd']);
      expect(o.planned.top).toEqual({ k: 2, by: stat, series: 5, partial: false });
    },
  );

  it('cuts the cases that the server has too as it does (unit:top-cases)', () => {
    interface Case {
      readonly by: RankStat;
      readonly k: number;
      readonly series: readonly (readonly (string | null)[])[];
      readonly kept: readonly number[];
    }
    const cases = JSON.parse(
      readFileSync(join(__dirname, '../../../wire/fixtures/top/cases.json'), 'utf8'),
    ) as readonly Case[];
    expect(cases.length).toBeGreaterThanOrEqual(300);
    // Go writes infinities so.
    const number = (p: string | null): number =>
      p === null || p === 'NaN' ? NaN : Number(p.replace('Inf', 'Infinity'));
    const wrong = cases.filter((c) => {
      const all = c.series.map((points, i) => frame({ i: String(i) }, points.map(number)));
      const kept = shown(cutHeld(answer('w', all), by({ most: c.k, by: c.by }))).map(Number);
      return JSON.stringify(kept) !== JSON.stringify(c.kept);
    });
    expect(wrong).toEqual([]);
  });

  it('p95 is between two values, as the server has it', () => {
    expect(statOf(frame({}, [4, 1, 3, 2]), 'p95')).toBeCloseTo(3.85, 12);
  });

  it('of equal ones the labels decide, and what has no number is last', () => {
    const same = [frame({ i: 'b' }, [1]), frame({ i: 'e' }, [NaN]), frame({ i: 'a' }, [1])];
    expect(shown(cutHeld(answer('w', same), by({ most: 1 })))).toEqual(['a']);
    expect(shown(cutHeld(answer('w', same), by()))).toEqual(['b', 'a']);
  });

  it('leaves what isn’t to be cut: few, a top of its own, a histogram in one picture', () => {
    const few = answer('w', ss);
    expect(cutHeld(few, by({ most: 5 }))).toBe(few);
    expect(cutHeld(few, by({ most: null }))).toBe(few);
    const own = answer('topk(1, w)', ss);
    expect(cutHeld(own, by())).toBe(own);
    const les = ['1', '2', '+Inf'].map((le) => frame({ le }, [1]));
    const heat = answer('rate(x_bucket[5m])', les, true);
    expect(cutHeld(heat, by({ buckets: true }))).toBe(heat);
    expect(shown(cutHeld(heat, by()))).toHaveLength(2);
    // An answer that has other lines too is none.
    const mixed = answer('x_bucket or y', [...les, frame({ i: 'y' }, [9])], true);
    expect(shown(cutHeld(mixed, by({ buckets: true })))).toHaveLength(2);
  });

  it('repeats what a source said, the same moment for a quarter of the range', () => {
    const top = { k: 2, by: 'mean', series: 9, partial: true } as const;
    const range = { fromMs: 0, toMs: 100 };
    expect(manyOf({ top: { ...top, partial: false } }, range)).toBeUndefined();
    expect(manyOf({ top }, range)).toEqual({ series: 9, eachMoment: true });
    expect(manyOf({ top: { ...top, asOfMs: 75 } }, range)).toEqual({ series: 9, asOfMs: 75 });
    expect(manyOf({ top: { ...top, asOfMs: 74 } }, range)).toEqual({ series: 9 });
    expect(manyOf({ top: { ...top, asOfMs: 1 } }, null)).toEqual({ series: 9, asOfMs: 1 });
    const rank = { applied: false, by: 'mean', reason: 'too_many', series: 7 } as const;
    expect(manyOf({ rank }, range)).toEqual({ series: 7 });
    expect(manyOf({ rank: { ...rank, reason: 'shape' } }, range)).toBeUndefined();
  });

  it('reads it from an error too', () => {
    const e = new ApiError('timeout', 'x', { detail: { hint: { many: { series: 12 } } } });
    expect(manyInError(e)).toEqual({ series: 12 });
    expect(manyInError(new ApiError('timeout', 'x'))).toBeUndefined();
    expect(manyInError(new Error('x'))).toBeUndefined();
  });

  // VIZ-153, T07-044.
  const five = [1, 2, 3, 4, 5].map((v, i) => frame({ i: 'abcde'.charAt(i) }, [v, v]));

  it('says what those left out add up to, and again when fewer are kept', () => {
    const one = cutHeld(answer('w', five), by({ most: 3 }));
    expect(one.other).toMatchObject({ name: 'Other (2)' });
    expect([...(one.other?.values ?? [])]).toEqual([3, 3]);
    const two = cutHeld(one, by({ most: 2 }));
    expect(shown(two)).toEqual(['d', 'e']);
    expect(two.planned.top).toMatchObject({ k: 2, series: 5 });
    expect(two.other?.name).toBe('Other (3)');
    expect([...(two.other?.values ?? [])]).toEqual([6, 6]);
    expect(shown(withOther(two))).toEqual(['d', 'e', '']);
    expect(withOther(two)).toBe(withOther(two));
  });

  it('leaves a cut answer as it is where it lacks what is asked for', () => {
    const one = cutHeld(answer('w', five), by({ most: 3 }));
    expect(cutHeld(one, by({ most: 4 }))).toBe(one);
    expect(cutHeld(one, by({ most: 2, by: 'max' }))).toBe(one);
    expect(cutHeld(one, by({ most: 2, range: true }))).toBe(one);
  });

  it('works out the range of what is held, as the server does of what isn’t', () => {
    const range = cutHeld(answer('w', five), by({ range: true }));
    expect(range.planned.top).toMatchObject({ series: 5, rest: 'range' });
    expect(
      range.result.kind === 'series' && range.result.series.map((s) => [s.name, ...s.values]),
    ).toEqual([
      ['Highest', 5, 5],
      ['Average', 3, 3],
      ['Lowest', 1, 1],
    ]);
    // Nothing was chosen for it: a top after it asks anew.
    const partial = {
      ...range.planned,
      top: { k: 2, by: 'mean', series: 9, partial: true, rest: 'range' },
    } as const;
    expect(manyOf(partial, null)).toEqual({ series: 9 });
  });

  // What an answer holds: the choices that it can show without another read.
  const of = (o: RunOutcome, c: Partial<Cut>, readFor?: Partial<Cut>): boolean =>
    holds(readFor === undefined ? o : { ...o, readFor: by(readFor) }, by(c));
  const cutTo = (o: RunOutcome, top: Partial<NonNullable<RunOutcome['planned']['top']>>) => ({
    ...o,
    planned: {
      ...o.planned,
      top: { k: 3, by: 'mean', series: 9, partial: false, ...top } as const,
    },
  });

  it('a whole answer holds every choice; of a top of its own only what needs no cut', () => {
    const w = answer('w', five);
    for (const c of [{}, { most: 1, by: 'max' as const }, { range: true }, { most: null }])
      expect(of(w, c)).toBe(true);
    const own = answer('topk(5, w)', five);
    expect(of(own, { most: 5 })).toBe(true);
    expect(of(own, { range: true })).toBe(true);
    expect(of(own, { most: 2 })).toBe(false);
    // Unless that is what the server gave for it.
    expect(of(own, { most: 2 }, { most: 2 })).toBe(true);
    // Another statistic has other lines.
    expect(of(own, { most: 5, rank: 'max' }, { most: 5, rank: 'mean' })).toBe(false);
  });

  it('a cut one holds fewer of the same highest, and what it was read for', () => {
    const cut = cutTo(answer('w', five.slice(0, 3)), {});
    expect(of(cut, { most: 3 })).toBe(true);
    expect(of(cut, { most: 2 })).toBe(true);
    expect(of(cut, { most: 4 })).toBe(false);
    expect(of(cut, { most: 2, by: 'max' })).toBe(false);
    expect(of(cut, { range: true })).toBe(false);
    expect(of(cut, { most: null })).toBe(false);
    const each = cutTo(answer('w', five), { partial: true });
    expect(of(each, { most: 2 }, { most: 3 })).toBe(false);
    expect(of(each, { most: 3 }, { most: 3 })).toBe(true);
    expect(shown(cutHeld({ ...each, readFor: by({ most: 3 }) }, by({ most: 3 })))).toHaveLength(5);
    const range = cutTo(answer('w', five.slice(0, 3)), { rest: 'range' });
    expect(of(range, { range: true, by: 'max' })).toBe(true);
    expect(of(range, {})).toBe(false);
  });

  it('some buckets of a histogram are no picture of it', () => {
    const some = cutTo(answer('x_bucket', five.slice(0, 3), true), {});
    expect(of(some, { buckets: true })).toBe(false);
    expect(of(some, {})).toBe(true);
    expect(of(cutTo(answer('w', five.slice(0, 3)), {}), { buckets: true })).toBe(true);
  });

  it('leaves room for the others among as many as can be drawn', () => {
    const many = Array.from({ length: 600 }, (_, i) => frame({ i: String(i) }, [i]));
    const all = cutHeld(answer('w', many), by({ most: 500 }));
    const one = withRoom(all);
    expect(shown(one)).toHaveLength(499);
    expect(shown(one)).not.toContain('100');
    expect(one.planned.top).toMatchObject({ k: 499, series: 600 });
    expect(one.other?.name).toBe('Other (101)');
    expect(one.other?.values[0]).toBe((100 * 101) / 2);
    const few = cutHeld(answer('w', many), by({ most: 499 }));
    expect(withRoom(few)).toBe(few);
    const whole = answer('w', many.slice(0, 500));
    expect(withRoom(whole)).toBe(whole);
  });

  it('shares the room among several: little is given whole, the rest alike', () => {
    expect(roomsOf([1200, 1200])).toEqual([250, 250]);
    expect(roomsOf([501, 3, 501])).toEqual([248, 3, 249]);
    expect(roomsOf([10, 0, 20])).toEqual([10, 0, 20]);
    expect(roomsOf(Array.from({ length: 6 }, () => 101)).reduce((a, b) => a + b, 0)).toBe(500);
    const some = withRoom(answer('w', five), 3);
    expect(shown(some)).toEqual(['d', 'e']);
    expect([...(some.other?.values ?? [])]).toEqual([6, 6]);
  });

  it('tells a server’s sum from the series', () => {
    const o = answer('w', [...five.slice(0, 2), frame({}, [12, 12])]);
    const apart = restApart({
      ...o,
      planned: { ...o.planned, top: { k: 2, by: 'mean', series: 5, partial: false, rest: 'sum' } },
    });
    expect(shown(apart)).toEqual(['a', 'b']);
    expect(apart.other).toMatchObject({ name: 'Other (3)', colourIndex: 8 });
  });
});
