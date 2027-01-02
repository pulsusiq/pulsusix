/** The rows of a hover where two series are the ends of one area (`SeriesFrame.span`): one row for it, with both values. Pure. */
import type { FrameData, HoverEvent, HoverRow } from '../engine/api';

interface Spans {
  /** By the key of the upper end. */
  readonly of: ReadonlyMap<string, { readonly low: string; readonly name: string }>;
  /** By that of the lower one, the upper one's. */
  readonly ends: ReadonlyMap<string, string>;
}

const known = new WeakMap<FrameData, Spans | null>();

function spansOf(data: FrameData): Spans | null {
  let out = known.get(data);
  if (out === undefined) {
    const all =
      data.kind !== 'series'
        ? []
        : data.series.flatMap((s) => (s.span === undefined ? [] : [[s.key, s.span] as const]));
    out =
      all.length === 0
        ? null
        : { of: new Map(all), ends: new Map(all.map(([key, s]) => [s.low, key])) };
    known.set(data, out);
  }
  return out;
}

/** `h` with each area of `data` as one row; the lower end under the pointer is the area. `h` itself when there is none. */
export function foldSpans(h: HoverEvent | null, data: FrameData | null): HoverEvent | null {
  if (h === null || data === null || h.tMs === null || h.rows.length === 0) return h;
  const spans = spansOf(data);
  if (spans === null) return h;
  const values = new Map(h.rows.map((r) => [r.key, r.value]));
  const rows = h.rows.flatMap((r): HoverRow[] => {
    if (spans.ends.has(r.key)) return [];
    const span = spans.of.get(r.key);
    return [span === undefined ? r : { ...r, name: span.name, low: values.get(span.low) ?? NaN }];
  });
  const out = { ...h, rows } as HoverEvent & { lane?: string; nearest?: string };
  for (const k of ['lane', 'nearest'] as const) {
    const upper = spans.ends.get(out[k] ?? '');
    if (upper !== undefined) out[k] = upper;
  }
  return out;
}
