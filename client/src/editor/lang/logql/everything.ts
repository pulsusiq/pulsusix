/**
 * The query for the lines of everything (T07-042), as the server gives it: `{L=~".+", L!="big"}`. Its matchers are *set for the
 * person*: they come into a query that has no place to look in, and go when a place of its own comes (T09-030).
 */
import type { Splice } from '../change';
import { readQuery, selects, type Condition, type LogQuery, type Stage } from './read';

const STAGE = /^(?:\||![=~])/;

const isAny = (c: Condition) => c.op === '=~' && c.value.text === '.+';
const isSame = (a: Condition, b: Condition) =>
  a.name === b.name && a.op === b.op && a.value.text === b.value.text;
const matchers = (q: LogQuery): readonly Condition[] =>
  (q.selector?.items ?? []).filter((m) => m.kind === 'condition');

/** Whether the query begins with a stage, as `|= "x"` does. */
const beginsWithStage = (q: LogQuery): boolean =>
  q.kind === 'hand' && STAGE.test(q.text.slice(q.stages[0]?.from));

/** Whether it is a query for lines, or the rest of one, without a label that has a value. */
export const lacksPlace = (q: LogQuery): boolean =>
  q.kind === 'empty' || beginsWithStage(q) || (q.kind === 'lines' && !selects(q.selector));

/** Whether it may be about everything: some label has any value. */
export const mayBeEverything = (q: LogQuery): boolean => matchers(q).some(isAny);

/** The matchers of a query that are those of `everything`; none when it isn't about everything. */
export function setIn(q: LogQuery, everything: string): readonly Condition[] {
  const all = matchers(readQuery(everything));
  const own = matchers(q).filter((m) => all.some((a) => isSame(a, m)));
  return own.some(isAny) ? own : [];
}

/** The queries for everything that are known: of this time, and those of other times, which a query may still come from. */
export interface KnownBegins {
  readonly all: readonly string[];
  /** That of this time is among them. */
  readonly isNow: boolean;
}

/** Whether a stage takes lines away. One that isn't understood may. */
const filters = (s: Stage): boolean =>
  s.kind === 'line' || s.kind === 'filter' || (s.kind === 'hand' && !s.comment);

/** Whether it is a query for lines that filters none: nothing but what is set for the person stands in it, and how lines are read. */
export function asksNothing(q: LogQuery, { all, isNow }: KnownBegins): boolean {
  if (q.stages.some(filters) || q.kind === 'metric' || q.selector?.closed === false) return false;
  const items = q.selector?.items ?? [];
  const own = matchers(q);
  if (own.length < items.length) return false;
  const sets = all.map((text) => matchers(readQuery(text)));
  if (sets.some((set) => own.every((m) => set.some((a) => isSame(a, m))))) return true;
  const any = own.find(isAny);
  if (any === undefined) return own.length === 0;
  // What is left out of a label is a part of it, as long as nobody knows better.
  if (!isNow) return own.every((m) => m === any || (m.name === any.name && m.op.startsWith('!')));
  return own.length === 1 && sets.some((set) => set.some((a) => isSame(a, any)));
}

/** What puts `everything` into a query without a place; null where there is none to put it in. */
export function placeIn(q: LogQuery, everything: string): Splice | null {
  if (!lacksPlace(q)) return null;
  const { selector, stages } = q;
  if (selector === null) {
    const to = stages[0]?.from ?? q.text.length;
    return { from: 0, to, insert: stages.length === 0 ? everything : `${everything} ` };
  }
  if (!selector.closed) return null;
  const own = matchers(q);
  const inner = matchers(readQuery(everything))
    .filter((m) => !own.some((o) => isSame(o, m)))
    .map((m) => everything.slice(m.from, m.to))
    .join(', ');
  const [first] = selector.items;
  return {
    from: selector.from + 1,
    to: first?.from ?? selector.to - 1,
    insert: first === undefined ? inner : `${inner}, `,
  };
}

/** The text with `everything` put in; null when it has a place, or nothing can be put in. */
export function inEverything(text: string, everything: string): string | null {
  const s = placeIn(readQuery(text), everything);
  return s === null ? null : text.slice(0, s.from) + s.insert + text.slice(s.to);
}
