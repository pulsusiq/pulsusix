/** `unit:spans` (VIZ-153): the middle of a range is one row with two values, wherever a hover's or a table's rows are read. */
import { describe, expect, it } from 'vitest';
import { crosshairText, rowText, sortedRows } from '../charts/chartText';
import { grabRow } from '../charts/grabRow';
import { hoveredValues } from '../charts/readout';
import { grabText } from '../charts/valueGrab';
import { ser } from '../test/exploreTestKit';
import { EMPTY_COMPLETENESS } from '../test/histogramFixtures';
import type { FrameData, TimeHoverEvent, VisSpec } from '../engine/api';
import { seriesRows } from '../explore/seriesRows';
import { framePlan } from './framePlan';
import { namedHover } from './legendFormat';
import { rangeOf, sideKey } from './madeUp';
import { foldSpans } from './spans';

const ten = Array.from({ length: 11 }, (_, i) => ser(i + 1, { pod: String(i) }, [i * 1024, i]));
const range = rangeOf(ten);
const data: FrameData = { kind: 'series', series: range };
const unit = { kind: 'bytes' } as const;
const at = (k: number, lane?: string): TimeHoverEvent => ({
  source: 'pointer',
  tMs: 15_000 * k,
  xCss: 1,
  yCss: 1,
  rows: range.map((s) => ({
    key: s.key,
    name: s.name ?? '',
    colourIndex: 0,
    value: s.values[k] ?? NaN,
  })),
  ...(lane === undefined ? {} : { lane }),
});
const [high, low] = [sideKey('p90'), sideKey('p10')];

describe('unit:spans', () => {
  it('a hover has one row for the two ends, last whatever is higher, and either end is it', () => {
    const h = foldSpans(at(0, low), data);
    const rows = sortedRows(h?.rows ?? []);
    expect(rows.map((r) => [r.name, rowText(r, unit)])).toEqual([
      ['Highest', '10 KiB'],
      ['Average', '5 KiB'],
      ['Lowest', '0 B'],
      ['Middle 80 %', '1 KiB – 9 KiB'],
    ]);
    expect(h !== null && 'lane' in h && h.lane).toBe(high);
    const names = new Map(range.map((s) => [s.key, s.name ?? '']));
    expect(namedHover(h, names)?.rows.at(-1)?.name).toBe('Middle 80 %');
    const spec: VisSpec = { kind: 'line', title: '', unit };
    expect(crosshairText(spec, h, 'UTC', 3)).toContain('1 KiB – 9 KiB');
    expect(hoveredValues(h, 'UTC')?.lows?.get(high)).toBe(1024);
    const plain = { ...data, series: ten };
    const other = at(0);
    expect(foldSpans(other, plain)).toBe(other);
  });

  it('is copied with both values', () => {
    const rows = (foldSpans(at(0), data)?.rows ?? []).map((r) =>
      grabRow(data, r, rowText(r, unit), unit),
    );
    const grab = { title: '', tMs: 0, timeZone: 'UTC', rows, lines: [] };
    const json = JSON.parse(grabText(grab, 'json')) as { readonly series: readonly object[] };
    expect(json.series.at(-1)).toMatchObject({ series: 'Middle 80 %', from: 1024, to: 9216 });
    expect(grabText(grab, 'csv').split('\n').at(-1)).toContain('1024 – 9216,1 KiB – 9 KiB');
    expect(grabText(grab, 'text')).toMatch(/Middle 80 % +1024 – 9216/);
  });

  it('is one row of a table, and alone it is drawn with both its ends, the lower one first', () => {
    const r = {
      kind: 'series',
      source: 'range',
      stepMs: 15_000,
      series: range,
      completeness: EMPTY_COMPLETENESS,
    } as const;
    const rows = seriesRows(r);
    expect(rows.map((x) => x.name)).toEqual(['Highest', 'Average', 'Lowest', 'Middle 80 %']);
    expect(rows.at(-1)).toMatchObject({ key: high, last: 9, low: { last: 1, max: 1024 } });
    const plan = framePlan('line', r, {
      isolatedKey: high,
      title: '',
      units: { value: unit, count: unit },
    });
    expect(plan.data?.kind === 'series' && plan.data.series.map((s) => s.key)).toEqual([low, high]);
  });
});
