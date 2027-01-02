/**
 * What the log page offers when a query can't be answered as it stands (concept of the query pages, "States"): places to
 * look in when it reads too much, the filter in the way when nothing is found, a fix for a text that isn't finished.
 */
import { isApiError } from '../../api/types';
import type { LogFieldsResult, LogSample } from '../../api/logFields';
import type { KnownFields } from '../../editor/lang/logql/box';
import { chipsOf, type Chip } from '../../editor/lang/logql/chips';
import { editQuery, type Edit, type FieldRef, type Refusal } from '../../editor/lang/logql/edit';
import { inEverything, lacksPlace, type KnownBegins } from '../../editor/lang/logql/everything';
import { readQuery } from '../../editor/lang/logql/read';

/** Labels to choose a place by, the best first. */
const PLACES = [
  'service_name',
  'service',
  'app',
  'job',
  'namespace',
  'container',
  'host',
  'instance',
  'pod',
  'env',
  'cluster',
] as const;

/** A name of the level: nothing to choose a place by, and only the server knows which holds it. */
const LEVEL = /level|severity/i;

/** The label to choose a value of: the best that is there and that the query doesn't pin down already. */
export function placeLabel(labels: readonly string[], text: string): string | null {
  const pinned = new Set(
    chipsOf(text)
      .filter((c) => c.kind === 'label' && !c.not && c.values?.length === 1)
      .map((c) => c.field),
  );
  const free = labels.filter((l) => !pinned.has(l));
  return PLACES.find((p) => free.includes(p)) ?? free.find((l) => !LEVEL.test(l)) ?? null;
}

/** Whether choosing a value of `label` can be written into the query: not into one that counts, or that is written by hand. */
export const takesPlace = (text: string, label: string): boolean =>
  editQuery(text, {
    do: 'only',
    field: { name: label, source: 'label', parsers: [] },
    values: ['x'],
  }).ok;

/**
 * In which lines the words are looked up that may be fields: those of `text` with the other edits. Without a place to look in
 * these are the lines of everything; `needs-label` while there is no query for them.
 */
export function probeOf(
  text: string,
  edits: readonly Edit[],
  labels: readonly string[] | undefined,
  everything: string | null,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly reason: Refusal } {
  const r = editQuery(text, edits, { labels, everything: everything ?? undefined });
  if (!r.ok) return r;
  if (!lacksPlace(readQuery(r.text))) return { ok: true, text: r.text };
  if (everything === null) return { ok: false, reason: 'needs-label' };
  const all = inEverything(r.text, everything);
  return all === null ? { ok: false, reason: 'unfinished' } : { ok: true, text: all };
}

/** What was too much: the streams, of any time range, or something that a shorter time helps with. */
export function refusedFor(e: unknown): 'streams' | 'size' | null {
  if (!isApiError(e)) return null;
  if (e.kind === 'timeout') return 'size';
  if (e.kind !== 'tooBroad') return null;
  const reason = e.detail.hint?.['reason'];
  return reason === 'too_many_streams' || /\bstreams?\b/.test(e.message) ? 'streams' : 'size';
}

export interface Filter {
  readonly chip: Chip;
  /** The query without it, to look how many lines there are. */
  readonly without: string;
  /** What is left to run when it is taken away: no query after the last. */
  readonly left: string;
}

/** The filters of a query that can go, the last first. */
export const filtersOf = (text: string, begins?: KnownBegins): readonly Filter[] =>
  chipsOf(text)
    .toReversed()
    .flatMap((chip) => {
      if (!chip.can.includes('remove') || !['label', 'field', 'text'].includes(chip.kind))
        return [];
      const r = editQuery(text, { do: 'remove', at: chip });
      if (!r.ok) return [];
      const left = editQuery(text, { do: 'remove', at: chip }, { begins });
      return [{ chip, without: r.text, left: left.ok ? left.text : r.text }];
    });

/** So many filters are tried when nothing is found: each takes a read. */
export const MOST_TRIED = 4;

/** Which filter leaves no lines. */
export type InTheWay =
  /** Without `filter` there are lines; `lines` is null when nobody knows how many. */
  | { readonly is: 'filter'; readonly filter: Filter; readonly lines: number | null }
  /** Without any one of the `tried` last there are none either. */
  | { readonly is: 'none'; readonly tried: number }
  /** Not all could be read: `filter` may be the one. */
  | { readonly is: 'unknown'; readonly filter: Filter };

/**
 * Tries the filters one after the other, the last first, until there are lines without one. `read` is the sample of a
 * query's lines.
 */
export async function inTheWay(
  filters: readonly Filter[],
  read: (query: string) => Promise<LogSample>,
  signal: AbortSignal,
): Promise<InTheWay> {
  const tries = filters.slice(0, MOST_TRIED);
  let unknown: Filter | null = null;
  for (const filter of tries) {
    try {
      const s = await read(filter.without);
      const lines = s.total ?? (s.exact ? s.lines : null);
      if (lines !== 0 && (lines !== null || s.lines > 0)) return { is: 'filter', filter, lines };
      if (lines === null) unknown ??= filter;
    } catch (e) {
      if (signal.aborted) throw e;
      unknown ??= filter;
      // Too much for this one says nothing of the next; any other failure would come again.
      if (refusedFor(e) === null) break;
    }
  }
  return unknown === null
    ? { is: 'none', tried: tries.length }
    : { is: 'unknown', filter: unknown };
}

const DAY_MS = 86_400_000;

/** The next longer range to look in; null when it is a week already. */
export function longerRange(ms: number): { readonly from: string; readonly days: 1 | 7 } | null {
  if (ms < DAY_MS) return { from: 'now-24h', days: 1 };
  return ms < 7 * DAY_MS ? { from: 'now-7d', days: 7 } : null;
}

/** The query without what it asks of a field, so that the values it leaves out are counted too. */
export function withoutField(text: string, { name, source, parsers }: FieldRef): string {
  const r = editQuery(text, { do: 'only', field: { name, source, parsers }, values: [] });
  return r.ok ? r.text : text;
}

/** A text whose selector isn't closed, with the bracket put in; null for any other. */
export function closed(text: string): string | null {
  const { selector } = readQuery(text);
  if (selector === null || selector.closed || selector.items.some((i) => i.kind === 'hand')) {
    return null;
  }
  return `${text.slice(0, selector.to)}}${text.slice(selector.to)}`;
}

/** The fields as the search box takes them. Without lines only the labels can be known. */
export function knownOf(answer: LogFieldsResult, labels: readonly string[] = []): KnownFields {
  const { level, sample, fields, moreFields } = answer;
  if (sample.lines === 0 && fields.length === 0) return { ...knownLabels(labels), noLines: true };
  return {
    fields,
    ...(level === null ? {} : { level }),
    complete: sample.exact && !moreFields,
  };
}

/** Before any query: only the labels can be known, and none of them is the level's for certain. */
export const knownLabels = (labels: readonly string[]): KnownFields => ({
  fields: labels
    .filter((name) => !LEVEL.test(name))
    .map((name) => ({ name, source: 'label', parsers: [], type: 'string', lines: 0, values: [] })),
  complete: false,
});

/** With the labels that the lines looked at don't tell of. */
export const withLabels = (known: KnownFields, labels: readonly string[]): KnownFields => ({
  ...known,
  fields: [
    ...known.fields,
    ...knownLabels(labels).fields.filter((l) => !known.fields.some((f) => f.name === l.name)),
  ],
});
