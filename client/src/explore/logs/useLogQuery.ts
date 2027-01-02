/**
 * The query of the log page (T09-018): `useTextQuery` in LogQL. Clicks, chips and the search box are edits of its text, and
 * each that runs is a step.
 */
import { useCallback, useMemo, useState, type RefObject } from 'react';
import { editQuery, type Edit, type FieldParser, type Refusal } from '../../editor/lang/logql/edit';
import { lacksPlace, type KnownBegins } from '../../editor/lang/logql/everything';
import { readQuery } from '../../editor/lang/logql/read';
import type { QueryEditorHandle } from '../../editor/QueryEditorHost';
import type { SavedParam } from '../../state/savedParam';
import type { useLogsParams } from '../../state/useLogsParams';
import { remember } from '../query/remember';
import { useTextQuery, type TextQuery } from '../query/useTextQuery';

export interface LogQueryControl extends Omit<
  TextQuery,
  'change' | 'act' | 'turn' | 'amend' | 'fillStep' | 'isHere'
> {
  /**
   * Makes the edits in the text as it stands, typed or run, and runs it. Null when that is done; `same` when the query says so
   * already; else why not, and nothing has changed. Without its last filter there is no query.
   */
  readonly apply: (edits: Edit | readonly Edit[]) => Refusal | 'same' | null;
  /** The query for everything takes the place of `from`, as a step if `isStep`. What is typed and not run stays. */
  readonly fill: (from: string, everything: string, isStep?: boolean) => void;
}

export function useLogQuery(
  q: string,
  saved: SavedParam | null,
  set: ReturnType<typeof useLogsParams>['set'],
  editor: RefObject<QueryEditorHandle | null>,
  /** Names of labels and metadata, for `editQuery`; undefined while they aren't known. */
  labels: readonly string[] | undefined,
  /** Whose queries Undo goes through. */
  tenant: string,
  /** The query for everything; null while it isn't known, or there is none. */
  everything: string | null,
  /** That and those of other times. */
  begins: KnownBegins,
): LogQueryControl {
  const text = useTextQuery(q, saved, set, editor, tenant);
  const { draft, now, change, settle, amend, fillStep, isHere, turnAway } = text;
  // The parsers that clicks added to a text in this visit.
  const [parsers] = useState(() => new Map<string, readonly FieldParser[]>());
  const apply = useCallback(
    (edits: Edit | readonly Edit[]) => {
      const before = draft.get();
      // Without a place to look in it becomes another text: what was typed is a step of its own.
      const isKept = before.trim() !== '' && before !== now() && lacksPlace(readQuery(before));
      const r = editQuery({ text: before, added: parsers.get(before) ?? [] }, edits, {
        labels,
        everything: everything ?? undefined,
        begins,
      });
      if (!r.ok) return r.reason;
      if (r.splices.length === 0 && before === now()) return 'same';
      if (isKept) settle();
      remember(parsers, r.text, r.added);
      change(r.text, { before, splices: r.splices, stretches: r.stretches });
      // What waited was about the query that is gone.
      if (r.text === '') turnAway();
      return null;
    },
    [draft, now, change, settle, turnAway, parsers, labels, everything, begins],
  );
  const [held, setHeld] = useState<{ readonly of: string; readonly value: string } | null>(null);
  if (held !== null && q !== held.of && q !== held.value) setHeld(null);
  const fill = useCallback(
    (from: string, to: string, isStep = false) => {
      // Another query is on its way, or another page.
      if (now() !== from || !isHere()) return;
      const typed = draft.get() !== from;
      if (isStep) fillStep(to);
      else amend(() => to, true);
      if (typed) {
        setHeld({ of: to, value: from });
        return;
      }
      editor.current?.reset(to);
      draft.set(to);
    },
    [draft, now, amend, fillStep, isHere, editor],
  );
  const value = held?.of === q ? held.value : q;
  return useMemo(
    () => ({
      ...text,
      apply,
      fill,
      value,
      run: (to) => {
        // What waits goes on where there was no query and is none.
        if (to.trim() !== '' || now() !== '') turnAway();
        text.run(to);
      },
      clear: (to) => {
        turnAway();
        text.clear(to);
      },
      undo: (by) => {
        const isDone = text.undo(by);
        if (isDone) turnAway();
        return isDone;
      },
      redo: () => {
        const isDone = text.redo();
        if (isDone) turnAway();
        return isDone;
      },
    }),
    [text, apply, fill, value, now, turnAway],
  );
}
