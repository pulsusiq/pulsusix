/**
 * How the answer of an Explore run is cut to its highest series (T07-043). The server cuts, as only it reads all of a range at
 * once, and says so. An answer that it gave whole is small enough to be held: from then on it is read through the range store,
 * part by part, as a board's is, and cut here should it have grown. Pure.
 */
import { isApiError, type TopRequest } from '../api/types';
import { mayRank } from '../boards/rank';
import type { PlannedQuery, RankStat } from '../data/decode';
import type { SeriesFrame } from '../data/frames';
import { MAX_SERIES } from '../engine/canvas2d/limits';
import { isHistogram } from '../vis/histogram';
import { ranked } from '../vis/highest';
import { otherNamed, otherOf, rangeNamed, rangeOf } from '../vis/madeUp';
import type { RunOutcome } from './useExploreRun';

/** The most series that a part of a range is read with: of more no part is held, and the server cuts. */
export const MOST_HELD = 1000;

/** What an answer, or an error, says of a source that doesn't give all series. */
export type Many = NonNullable<TopRequest['many']>;

/** A choice of the source is good until the range has moved on by this part of it: until then no line comes or goes. */
const GOOD_FOR = 1 / 4;

/** What is repeated to such a source for the next answer over `range`, null: for the same lines at any time; undefined: it gave all. */
export function manyOf(
  { top, rank }: Pick<PlannedQuery, 'top' | 'rank'>,
  range: { readonly fromMs: number; readonly toMs: number } | null,
): Many | undefined {
  // What a top of the text is of couldn't be read whole.
  if (rank?.applied === false && rank.reason === 'too_many') return { series: rank.series ?? 0 };
  if (top?.partial !== true) return undefined;
  const { series, asOfMs, rest } = top;
  // It was worked out of all of them: nothing was chosen.
  if (rest === 'range') return { series };
  if (asOfMs === undefined) return { series, eachMoment: true };
  const isGood =
    range === null || Math.abs(range.toMs - asOfMs) <= (range.toMs - range.fromMs) * GOOD_FOR;
  return isGood ? { series, asOfMs } : { series };
}

/** The same of an error: the source was found out, and then had no answer of its own. */
export function manyInError(e: unknown): Many | undefined {
  const many = isApiError(e) ? e.detail.hint?.['many'] : undefined;
  const series =
    typeof many === 'object' && many !== null ? (many as { series?: unknown }).series : undefined;
  return typeof series === 'number' ? { series } : undefined;
}

/** What is asked of an answer with many series: the page's choice, and what each answer keeps as the one that it was read for. */
export interface Cut {
  /** The most series of an answer; null: it isn't cut. */
  readonly most: number | null;
  readonly by: RankStat;
  /** A histogram is drawn as one picture of all its buckets. */
  readonly buckets: boolean;
  /** The highest, the average and the lowest of all series at each time, in place of any of them (T07-044). */
  readonly range?: boolean;
  /** How a top of the text itself is ranked over the range; null or absent: it is chosen at each moment. */
  readonly rank?: RankStat | null;
}

const isSame = (a: Cut, b: Cut): boolean =>
  a.most === b.most &&
  a.by === b.by &&
  a.buckets === b.buckets &&
  (a.range ?? false) === (b.range ?? false) &&
  (a.rank ?? null) === (b.rank ?? null);

/**
 * Whether `o` has all that `cut` shows, so that nothing is to be read for it: it was read for just that; or it is whole; or it
 * has more of the same highest. A top of the text is cut by the server alone: it knows its end and its groups.
 */
export function holds(o: RunOutcome, cut: Cut): boolean {
  const { text, result: r, readFor } = o;
  const { top, histogram } = o.planned;
  if (readFor !== undefined && isSame(readFor, cut)) return true;
  const isOwn = mayRank(text);
  if (isOwn && (readFor?.rank ?? null) !== (cut.rank ?? null)) return false;
  const { most, by, buckets, range = false } = cut;
  if (top === undefined)
    return most === null || range || !isOwn || r.kind !== 'series' || r.series.length <= most;
  if (most === null) return false;
  if (range || top.rest === 'range') return range && top.rest === 'range';
  return (
    !isOwn &&
    top.by === by &&
    top.k >= most &&
    !(top.partial && top.asOfMs === undefined) &&
    !(buckets && histogram)
  );
}

/** What the server worked out of the series that it left out, told apart from those that there are, and with its name. */
export function restApart(o: RunOutcome): RunOutcome {
  const { result: r, planned } = o;
  const { top } = planned;
  if (r.kind !== 'series' || top?.rest === undefined) return o;
  if (top.rest === 'range') return { ...o, result: { ...r, series: rangeNamed(r.series) } };
  const last = r.series.at(-1);
  if (last === undefined) return o;
  const series = r.series.slice(0, -1);
  return {
    ...o,
    result: { ...r, series },
    other: otherNamed(last, top.series - series.length),
  };
}

/** `o` with `kept` of its series alone, the `k` highest by `by`, and what all others add up to. */
function keepOnly(o: RunOutcome, kept: ReadonlySet<SeriesFrame>, k: number, by: RankStat) {
  const { result: r, planned } = o;
  if (r.kind !== 'series') return o;
  const was = planned.top;
  const n = was?.series ?? r.series.length;
  const left = r.series.filter((s) => !kept.has(s));
  // Of a source that doesn't give all, or of a server that said nothing of the others, nobody knows the sum.
  const other =
    was === undefined || o.other !== undefined
      ? { other: otherOf([...left, ...(o.other === undefined ? [] : [o.other])], n - k) }
      : {};
  return {
    ...o,
    ...other,
    planned: { ...planned, top: { by, series: n, partial: false, ...was, k } },
    result: { ...r, series: r.series.filter((s) => kept.has(s)) },
  };
}

/** `o` with its highest series, as the server would have cut it, or their range; the same one when nothing is to be cut, or `o` hasn't got it (`holds`). */
export function cutHeld(o: RunOutcome, cut: Cut): RunOutcome {
  const { most, by, buckets, range = false } = cut;
  const { result: r, planned } = o;
  const was = planned.top;
  if (most === null || r.kind !== 'series' || !holds(o, cut)) return o;
  const all = r.series.length;
  if (range) {
    // An answer without series is "No data", and so is its range.
    if (was !== undefined || all === 0) return o;
    const top = { k: most, by, series: all, partial: false, rest: 'range' } as const;
    return {
      ...o,
      planned: { ...planned, top },
      result: { ...r, series: rangeOf(r.series) },
    };
  }
  // A top that is chosen for each moment has more in all, and an average over moments at which one wasn't there means nothing.
  const isEach = mayRank(o.text) || (was?.partial === true && was.asOfMs === undefined);
  if (all <= most || isEach) return o;
  if (buckets && planned.histogram && isHistogram(r.series)) return o;
  const best = ranked(r.series, by).slice(0, most);
  return keepOnly(o, new Set(best.map((x) => x.s)), most, by);
}

const withRooms = new WeakMap<RunOutcome, { readonly k: number; readonly out: RunOutcome }>();

/** Of `room` for so many parts of each of several queries: those that need little have all of it, the others share the rest alike. */
export function roomsOf(needs: readonly number[], room = MAX_SERIES): readonly number[] {
  const out = needs.map(() => 0);
  let left = room;
  const order = needs.map((need, i) => ({ need, i })).sort((a, b) => a.need - b.need);
  order.forEach(({ need, i }, nth) => {
    const mine = Math.min(need, Math.floor(left / (order.length - nth)));
    out[i] = mine;
    left -= mine;
  });
  return out;
}

/** How many parts a chart has of it: its series, and where it is one of parts (`isStack`) what the others add up to. */
export const partsOf = ({ result: r, other }: RunOutcome, isStack = true): number =>
  r.kind === 'series' ? r.series.length + (isStack && other !== undefined ? 1 : 0) : 1;

/**
 * `o` for a chart with `room` for so many parts, of which what was left out is one where it is a chart of parts (`withOther`): where
 * they are more, the least are left out.
 */
export function withRoom(o: RunOutcome, room = MAX_SERIES, isStack = true): RunOutcome {
  const { result: r, planned, other, readFor } = o;
  const { top } = planned;
  if (r.kind !== 'series' || partsOf(o, isStack) <= room) return o;
  const by = top?.by ?? readFor?.by ?? 'mean';
  const isLowest = planned.rank?.applied === true && planned.rank.op === 'bottomk';
  const order = ranked(r.series, by).map((x) => x.s);
  // Without a sum of the others nothing stands for them.
  const k = isStack && (top === undefined || other !== undefined) ? room - 1 : room;
  const held = withRooms.get(o);
  if (held?.k === k) return held.out;
  const out = keepOnly(o, new Set((isLowest ? order.reverse() : order).slice(0, k)), k, by);
  withRooms.set(o, { k, out });
  return out;
}

const withOthers = new WeakMap<RunOutcome, RunOutcome>();

/** `o` with what the series left out add up to as one more, for a chart whose parts stand on each other. */
export function withOther(o: RunOutcome): RunOutcome {
  const { result: r, other } = o;
  if (other === undefined || r.kind !== 'series') return o;
  let out = withOthers.get(o);
  if (out === undefined) {
    out = { ...o, result: { ...r, series: [...r.series, other] } };
    withOthers.set(o, out);
  }
  return out;
}
