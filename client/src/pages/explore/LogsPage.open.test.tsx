// unit:logs-open (T07-042, T09-030): nothing is searched until somebody asks. *All logs* is a press of its own, and a text
// without a place waits for the query for everything.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/types';
import { installResizeObserver } from '../../test/fakeResizeObserver';
import {
  answer,
  box,
  chooseLabel,
  enter,
  lines,
  newText,
  open,
  press,
  queryOf,
  type,
  undoKey,
  type Opened,
} from '../../test/logPageSteps';
import {
  beginAnswer,
  flush,
  installLogsLayout,
  listItems,
  fieldsAnswer,
  page,
  rowsOf,
  logsUrl,
  runKey,
  setDraft,
  textbox,
} from '../../test/logsPageKit';

vi.mock('../../editor/logqlEditor', () => import('../../test/fakeLogqlEditor'));

const ALL = '{app=~".+", app!="edge"}';
let restoreLayout: () => void = () => undefined;
beforeEach(() => {
  installResizeObserver();
  restoreLayout = installLogsLayout();
});
afterEach(() => {
  restoreLayout();
  vi.useRealTimers();
});

const addText = async (text: string) => {
  const field = newText();
  act(() => {
    field.focus();
  });
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: 'Enter' });
  await flush();
};
/** The start, and *All logs* pressed. */
const all = async (answered = true) => {
  const s = await open(undefined, answered);
  await press('All logs');
  return s;
};
const isStart = () => screen.queryByRole('heading', { name: 'Choose where to look' }) !== null;
const opened = async () => {
  const s = await all();
  await s.begins[0]?.resolve(beginAnswer());
  await answer(s);
  return s;
};

/** The same query, another time. */
const range = async (s: Opened, from: string) => {
  const at = new URLSearchParams(s.router.state.location.search);
  at.set('from', from);
  await act(() => s.router.navigate(`/t/demo/query/logql?${at.toString()}`));
  await flush();
};
const link = (s: Opened, q: string) => act(() => s.router.navigate(logsUrl(q)));
const PLAIN = '{app=~".+"}';

describe('unit:logs-open', () => {
  it('a query narrows the fields: the head says of how many', async () => {
    const s = await opened();
    const head = () =>
      screen.getByRole('region', { name: 'Fields' }).querySelector('[class*="sectionCount"]')
        ?.textContent;
    expect(head()).toBe('5');
    await addText('timeout');
    const some = fieldsAnswer();
    await answer(s, { ...some, fields: some.fields.slice(0, 2) });
    expect(head()).toBe('2 of 5');
  });

  /** All that was asked about logs. */
  const asked = (s: Opened) =>
    [s.begins, s.logs, s.volume, s.fields, s.values, s.places, s.lists].map((x) => x.length);
  const NOTHING = [0, 0, 0, 0, 0, 0, 0];

  it('opens without any request about logs, and for another time, a refresh and Clear there is none', async () => {
    const s = await open(undefined);
    expect(isStart()).toBe(true);
    expect(screen.getByRole('button', { name: 'Choose a label Label' })).toBeEnabled();
    expect(screen.queryByRole('list', { name: /^Values of/ })).toBeNull();
    expect(screen.queryByRole('searchbox', { name: /^Find a/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
    await range(s, '2026-01-02T00:00:00.000Z');
    await press('Refresh now');
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Choose a label Label' }));
    await flush();
    expect(isStart()).toBe(true);
    expect(asked(s)).toEqual(NOTHING);
    expect(queryOf(s)).toBeNull();
  });

  it('Clear and Undo lead back without a request, though the page sets the focus', async () => {
    const s = await open('{app="a"}');
    const before = asked(s);
    await press('Clear');
    expect(isStart()).toBe(true);
    await range(s, '2026-01-02T00:00:00.000Z');
    await press('Refresh now');
    expect(asked(s)).toEqual(before);
  });

  it('the names are read when the list of labels opens, the values of the one that is chosen', async () => {
    const s = await open(undefined);
    await press(/Label$/);
    expect(s.lists).toEqual(['names']);
    fireEvent.click(await screen.findByRole('option', { name: 'pod' }));
    await flush();
    expect(s.lists).toEqual(['names', 'pod']);
    await chooseLabel('app');
    expect(s.lists).toEqual(['names', 'pod', 'app']);
    expect(screen.getByRole('button', { name: 'shop' })).toBeEnabled();
    expect(asked(s).slice(0, 6)).toEqual(NOTHING.slice(1));
    await press('shop');
    await press('Clear');
    expect(screen.getByRole('button', { name: 'Choose a label Label' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'shop' })).toBeNull();
  });

  it('the list says that it is read; when that fails it can be tried again', async () => {
    const s = await open(undefined);
    let fail: () => void = () => undefined;
    const real = s.api.logLabels.bind(s.api);
    s.api.logLabels = () =>
      new Promise((_, reject) => {
        fail = () => {
          reject(new ApiError('unavailable', 'x'));
        };
      });
    await press(/Label$/);
    expect(screen.getByRole('listbox')).toHaveTextContent('Reading the labels…');
    fail();
    await flush();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('The list could not be read.');
    s.api.logLabels = real;
    await press('Retry');
    // It doesn't open by itself: somebody may be writing by then.
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('button', { name: /Label$/ })).toHaveFocus();
    await press(/Label$/);
    expect(await screen.findByRole('option', { name: 'app' })).toBeInTheDocument();
  });

  it.each(['the box', 'the text'])('the focus in %s reads the names, and once', async (what) => {
    const s = await open(undefined);
    act(() => {
      newText().focus();
    });
    await flush();
    expect(s.lists).toEqual([]);
    const field = what === 'the box' ? box() : textbox();
    act(() => {
      field.focus();
    });
    await flush();
    act(() => {
      field.blur();
      field.focus();
    });
    await flush();
    expect(s.lists).toEqual(['names']);
  });

  it('a label that is written runs without anything else', async () => {
    const s = await open(undefined);
    type('app:shop');
    await enter();
    expect(queryOf(s)).toBe('{app="shop"}');
    expect(s.begins).toHaveLength(0);
    expect(s.fields).toHaveLength(0);
  });

  it('a value is chosen without the query for everything', async () => {
    const s = await open(undefined);
    await chooseLabel('app');
    await press('shop');
    expect(queryOf(s)).toBe('{app="shop"}');
    expect(s.begins).toHaveLength(0);
    await press('Remove “app is shop”');
    expect(isStart()).toBe(true);
    expect(s.begins).toHaveLength(0);
  });

  it('All logs is a step: Undo and Back lead to the start, Redo to the lines', async () => {
    const s = await all(false);
    expect(box()).toHaveFocus();
    expect(isStart()).toBe(false);
    expect(s.logs).toHaveLength(0);
    await s.begins[0]?.resolve(beginAnswer());
    await flush();
    expect(queryOf(s)).toBe(ALL);
    await undoKey();
    expect(isStart()).toBe(true);
    expect(textbox()).toHaveValue('');
    await undoKey({ shiftKey: true });
    expect(queryOf(s)).toBe(ALL);
    await act(() => s.router.navigate(-1));
    await flush();
    expect(isStart()).toBe(true);
    // It is known by now.
    await press('All logs');
    expect(queryOf(s)).toBe(ALL);
    expect(s.begins).toHaveLength(1);
  });

  it('Clear ends the waiting, and a late answer runs nothing', async () => {
    const s = await all(false);
    await press('Clear');
    expect(isStart()).toBe(true);
    await s.begins[0]?.resolve(beginAnswer());
    await flush();
    expect(isStart()).toBe(true);
    expect(queryOf(s) ?? '').toBe('');
  });

  it('what is typed in the text stays when All logs runs', async () => {
    const s = await open(undefined);
    setDraft('{app="sh');
    await press('All logs');
    await s.begins[0]?.resolve(beginAnswer());
    await flush();
    expect(queryOf(s)).toBe(ALL);
    expect(textbox()).toHaveValue('{app="sh');
  });

  it('a text that is withdrawn while it waits leaves the start, and nothing is asked again', async () => {
    const s = await open(undefined);
    type('slow');
    await enter();
    type('slower');
    await s.begins[0]?.resolve(beginAnswer());
    await flush();
    expect(isStart()).toBe(true);
    await range(s, '2026-01-02T00:00:00.000Z');
    expect(s.begins).toHaveLength(1);
    expect(s.logs).toHaveLength(0);
  });

  /** The fields that a word is looked up in, before anything runs. */
  const lookedUp = async (s: Opened, query: string, fields = fieldsAnswer()) => {
    await waitFor(() => {
      expect(s.fields).toHaveLength(1);
    });
    expect(s.fields[0]?.req.query).toBe(query);
    expect(queryOf(s)).toBeNull();
    await s.fields[0]?.resolve(fields);
    await flush();
  };

  it('a word that may be a field is looked up, and then runs once: one step', async () => {
    const s = await open(undefined);
    type('status:502');
    await enter();
    await s.begins[0]?.resolve(beginAnswer());
    await lookedUp(s, ALL);
    expect(queryOf(s)).toBe(`${ALL} | json | status="502"`);
    expect(box()).toHaveValue('');
    await waitFor(() => {
      expect(s.logs).toHaveLength(1);
    });
    expect(s.logs[0]?.req.query).toBe(`${ALL} | json | status="502"`);
    expect(s.volume).toHaveLength(1);
    await undoKey();
    expect(isStart()).toBe(true);
  });

  it('with a label beside it, it is looked up there, without the query for everything', async () => {
    const s = await open(undefined);
    type('app:shop status:502 slow');
    await enter();
    await lookedUp(s, '{app="shop"} |= "slow"');
    expect(s.begins).toHaveLength(0);
    expect(queryOf(s)).toBe('{app="shop"} |= "slow" | json | status="502"');
  });

  it('a label that is written before the names are there waits for them alone', async () => {
    const s = await open(undefined);
    let names: () => void = () => undefined;
    const held = new Promise<void>((r) => {
      names = r;
    });
    const real = s.api.logLabels.bind(s.api);
    s.api.logLabels = (...a) => held.then(() => real(...a));
    type('app:shop');
    await enter();
    expect(queryOf(s)).toBeNull();
    expect(screen.getByText('Looking up the fields…')).toBeInTheDocument();
    names();
    await flush();
    await flush();
    expect(queryOf(s)).toBe('{app="shop"}');
    expect([s.begins, s.fields].map((x) => x.length)).toEqual([0, 0]);
  });

  it.each(['link', 'typed'])('a query of white space (%s) holds nothing up', async (how) => {
    const s = await open(how === 'link' ? ' ' : undefined, false);
    if (how === 'typed') {
      setDraft(' ');
      await press('Clear');
      await undoKey();
      expect(queryOf(s)).toBe(' ');
    }
    await press('All logs');
    await s.begins[0]?.resolve(beginAnswer());
    await flush();
    expect(queryOf(s)).toBe(ALL);
    await undoKey();
    await press('Clear');
    expect(queryOf(s) ?? '').toBe('');
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
  });

  it.each(['before', 'after'])(
    'the last filter goes %s another time has its answer: it is the start',
    async (when) => {
      const s = await opened();
      await addText('x');
      await range(s, '2026-01-02T00:00:00.000Z');
      if (when === 'after') await s.begins[1]?.resolve(beginAnswer({ text: PLAIN, without: [] }));
      await press('Remove “contains x”');
      expect(isStart()).toBe(true);
      expect(queryOf(s) ?? '').toBe('');
    },
  );

  it.each([`${ALL} |= "x"`, '{app="b"} | json'])(
    'a link with %s, the filter taken away at once: it is the start',
    async (q) => {
      await open(q, false);
      await press(q.includes('json') ? 'Remove “app is b”' : 'Remove “contains x”');
      expect(isStart()).toBe(true);
    },
  );

  it('Remove beside no lines leads to the start, as × does', async () => {
    const s = await open(`${ALL} |= "x"`, false);
    await s.begins[0]?.resolve(beginAnswer());
    await waitFor(() => {
      expect(s.logs).toHaveLength(1);
    });
    await s.logs[0]?.resolve(page([]));
    await waitFor(() => {
      expect(s.fields.some((f) => f.req.query === ALL)).toBe(true);
    });
    await s.fields.find((f) => f.req.query === ALL)?.resolve(fieldsAnswer());
    await flush();
    await press('Remove contains “x”');
    expect(isStart()).toBe(true);
  });

  it('All logs that is answered as the page is left brings nobody back', async () => {
    const s = await all(false);
    const end = s.router.navigate('/t/demo/query/promql');
    await s.begins[0]?.resolve(beginAnswer());
    await act(() => end);
    await flush();
    expect(s.router.state.location.pathname).toMatch(/promql$/);
  });

  it('Try again asks for what was wanted, not for all logs', async () => {
    const s = await open(undefined);
    type('slow');
    await enter();
    await s.begins[0]?.resolve(beginAnswer({ text: null, label: null, reason: 'slow' }));
    type('slower');
    await press('Try again');
    await s.begins[1]?.resolve(beginAnswer());
    await flush();
    expect(isStart()).toBe(true);
    expect(box()).toHaveValue('slower');
    expect(s.logs).toHaveLength(0);
  });

  /** Names of labels that are answered by hand, one read after the other. */
  const byHand = (s: Opened) => {
    const reads: { readonly resolve: () => void; readonly reject: () => void }[] = [];
    s.api.logLabels = () =>
      new Promise((resolve, reject) => {
        reads.push({
          resolve: () => {
            resolve({ values: ['app', 'pod'] } as never);
          },
          reject: () => {
            reject(new ApiError('unavailable', 'x'));
          },
        });
      });
    return reads;
  };

  it.each(['another time', 'Refresh now'])(
    'words that wait for the names go on waiting through %s',
    async (what) => {
      const s = await open(undefined);
      const reads = byHand(s);
      type('app:shop');
      await enter();
      if (what === 'Refresh now') await press(what);
      else await range(s, '2026-01-02T00:00:00.000Z');
      expect(reads).toHaveLength(2);
      reads[1]?.resolve();
      await flush();
      expect(queryOf(s)).toBe('{app="shop"}');
    },
  );

  const NOT_READ = /^The fields couldn’t be looked up, so nobody knows whether/;

  it('names that can’t be read: nothing runs, the words stay, and Enter tries again', async () => {
    const s = await open(undefined);
    const reads = byHand(s);
    type('app:shop slow');
    await enter();
    reads[0]?.reject();
    await flush();
    expect(screen.getByText(NOT_READ)).toHaveTextContent('whether app is one');
    expect(box()).toHaveValue('app:shop slow');
    expect(asked(s)).toEqual(NOTHING);
    expect(isStart()).toBe(true);
    await enter();
    expect(screen.queryByText(NOT_READ)).toBeNull();
    expect(reads).toHaveLength(2);
    reads[1]?.resolve();
    await flush();
    expect(queryOf(s)).toBe('{app="shop"} |= "slow"');
  });

  it('fields that can’t be read: the same', async () => {
    const s = await open(undefined);
    type('status:502 slow');
    await enter();
    await s.begins[0]?.resolve(beginAnswer());
    await s.fields[0]?.reject(new ApiError('timeout', 'x'));
    await flush();
    expect(screen.getByText(NOT_READ)).toHaveTextContent('whether status is one');
    expect(box()).toHaveValue('status:502 slow');
    expect(queryOf(s)).toBeNull();
    expect(s.logs).toHaveLength(0);
    expect(isStart()).toBe(true);
    await enter();
    expect(s.fields).toHaveLength(2);
    await s.fields[1]?.resolve(fieldsAnswer());
    await flush();
    expect(queryOf(s)).toBe(`${ALL} |= "slow" | json | status="502"`);
  });

  it('over lines whose fields can’t be read nothing is said to be no field either', async () => {
    const s = await open('{app="a"}', false);
    await waitFor(() => {
      expect(s.logs).toHaveLength(1);
    });
    await s.logs[0]?.resolve(page(rowsOf(3)));
    await waitFor(() => {
      expect(s.fields).toHaveLength(1);
    });
    await s.fields[0]?.reject(new ApiError('timeout', 'x'));
    type('status:502');
    await enter();
    expect(screen.getByText(NOT_READ)).toBeInTheDocument();
    expect(queryOf(s)).toBe('{app="a"}');
    await enter();
    await s.fields[1]?.resolve(fieldsAnswer());
    await flush();
    expect(queryOf(s)).toBe('{app="a"} | json | status="502"');
  });

  it('a field that a sample hasn’t is said to be none of the lines looked at', async () => {
    const s = await open(undefined);
    type('colour:red');
    await enter();
    await s.begins[0]?.resolve(beginAnswer());
    await s.fields[0]?.resolve(fieldsAnswer());
    await flush();
    expect(
      screen.getByText(/no field colour was found in the lines looked at\.$/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/there is no field/i)).toBeNull();
  });

  it('a chosen place stays with the words, through Enter and a failure', async () => {
    const s = await open(undefined);
    type('status:502');
    await enter();
    await s.begins[0]?.resolve(beginAnswer({ text: null, label: null, reason: 'refused' }));
    await chooseLabel('app');
    await press('shop');
    await enter();
    expect(s.fields).toHaveLength(1);
    await s.fields[0]?.reject(new ApiError('timeout', 'x'));
    await flush();
    expect(screen.getByText(NOT_READ)).toBeInTheDocument();
    await enter();
    expect(s.fields[1]?.req.query).toBe('{app="shop"}');
    await s.fields[1]?.resolve(fieldsAnswer());
    await flush();
    expect(queryOf(s)).toBe('{app="shop"} | json | status="502"');
  });

  it('Enter tries again when the query for everything didn’t come', async () => {
    const s = await open(undefined);
    type('slow');
    await enter();
    await enter();
    expect(s.begins).toHaveLength(1);
    await s.begins[0]?.resolve(beginAnswer({ text: null, label: null, reason: 'slow' }));
    await enter();
    expect(s.begins[1]?.req.retry).toBe(true);
    await s.begins[1]?.resolve(beginAnswer());
    await flush();
    expect(queryOf(s)).toBe(`${ALL} |= "slow"`);
  });

  it.each(['words', 'a text', 'a field'])(
    '%s that wait bring nobody back from another page',
    async (what) => {
      const s = await open(undefined);
      if (what === 'a text') await addText('slow');
      else {
        type(what === 'words' ? 'slow' : 'status:502');
        await enter();
      }
      if (what === 'a field') await s.begins[0]?.resolve(beginAnswer());
      const end = s.router.navigate('/t/demo/query/promql');
      if (what === 'a field') await s.fields[0]?.resolve(fieldsAnswer());
      else await s.begins[0]?.resolve(beginAnswer());
      await act(() => end);
      await flush();
      expect(s.router.state.location.pathname).toMatch(/promql$/);
    },
  );

  describe('whatever waits, and whatever happens', () => {
    const OTHER = '2026-01-02T00:00:00.000Z';
    const CASES = {
      names: { box: 'app:shop', runs: '{app="shop"}' },
      fields: { box: 'status:502', runs: `${ALL} | json | status="502"` },
      'the query for everything': { box: 'slow', runs: `${ALL} |= "slow"` },
      'all logs': { box: null, runs: ALL },
    } as const;
    const KINDS = Object.keys(CASES) as (keyof typeof CASES)[];
    /** The page with something that waits, and what answers all that is asked from then on. */
    const waiting = async (kind: keyof typeof CASES) => {
      const s = await open(undefined, false);
      const reads = byHand(s);
      if (kind === 'fields') {
        act(() => {
          box().focus();
        });
        await flush();
        reads[0]?.resolve();
        await flush();
      }
      if (CASES[kind].box === null) await press('All logs');
      else {
        type(CASES[kind].box);
        await enter();
      }
      if (kind === 'fields') {
        await s.begins[0]?.resolve(beginAnswer());
        expect(s.fields).toHaveLength(1);
      }
      const answerAll = async (ok = true) => {
        const down = new ApiError('unavailable', 'x');
        for (let i = 0; i < 3; i++) {
          for (const r of reads)
            if (ok) r.resolve();
            else r.reject();
          await flush();
          for (const b of s.begins) await (ok ? b.resolve(beginAnswer()) : b.reject(down));
          for (const x of s.fields) await (ok ? x.resolve(fieldsAnswer()) : x.reject(down));
        }
      };
      return { ...s, answerAll, runs: CASES[kind].runs };
    };

    describe.each(KINDS)('%s', (kind) => {
      it.each(['another time', 'Refresh now', 'Enter again'])('%s: it runs', async (event) => {
        const s = await waiting(kind);
        if (event === 'another time') await range(s, OTHER);
        else if (event === 'Refresh now') await press(event);
        else if (kind !== 'all logs') await enter();
        await s.answerAll();
        expect(queryOf(s)).toBe(s.runs);
      });

      it.each(['Clear', 'Undo', 'a link', 'another tenant'])(
        '%s: nothing runs of it any more',
        async (event) => {
          const s = await waiting(kind);
          if (event === 'Clear') await press(event);
          else if (event === 'Undo') {
            // Something to undo: a text that was typed and not run.
            setDraft('|= "x"');
            await undoKey();
          } else if (event === 'a link') await link(s, '{app="c"}');
          else await act(() => s.router.navigate(logsUrl(undefined, '', 'sandbox')));
          await flush();
          await s.answerAll();
          expect(queryOf(s) ?? '').toBe(event === 'a link' ? '{app="c"}' : '');
          if (event !== 'a link') expect(isStart()).toBe(true);
        },
      );

      it('a failure is said, also at another time, and can be tried again', async () => {
        const s = await waiting(kind);
        await s.answerAll(false);
        expect(queryOf(s)).toBeNull();
        const said = () =>
          screen.queryByText(NOT_READ) ??
          screen.queryByRole('heading', { name: 'The source didn’t answer' });
        expect(said()).toBeInTheDocument();
        await range(s, OTHER);
        if (said() !== null) {
          if (kind === 'all logs') await press('Try again');
          else await enter();
        }
        await s.answerAll();
        expect(queryOf(s)).toBe(s.runs);
      });
    });

    it.each(['another time', 'Refresh now', 'Clear', 'a link'])(
      'words over lines whose fields are read: %s',
      async (event) => {
        const s = await open('{app="a"}', false);
        await waitFor(() => {
          expect(s.logs).toHaveLength(1);
        });
        type('status:502');
        await enter();
        if (event === 'another time') await range(s, OTHER);
        else if (event === 'a link') await link(s, '{app="c"}');
        else await press(event);
        if (event !== 'Clear') {
          await waitFor(() => {
            expect(s.logs).toHaveLength(2);
          });
        }
        for (const l of s.logs) await l.resolve(page(rowsOf(3)));
        for (const x of s.fields) await x.resolve(fieldsAnswer());
        await flush();
        const ends = { Clear: '', 'a link': '{app="c"}' }[event];
        expect(queryOf(s) ?? '').toBe(ends ?? '{app="a"} | json | status="502"');
      },
    );

    const ENDS = ['another time', 'Refresh now', 'a link', 'Clear'];
    it.each(['press', 'row'].flatMap((what) => ENDS.map((event) => [what, event])))(
      'a %s that waits for everything: %s',
      async (what, event) => {
        const s = await open(what === 'press' ? '{app="b"} |= "x"' : undefined);
        if (what === 'press') await press('Remove “app is b”');
        else await addText('x');
        expect(s.begins).toHaveLength(1);
        if (event === 'another time') await range(s, OTHER);
        else if (event === 'a link') await link(s, '{app="c"}');
        else await press(event ?? '');
        for (const b of s.begins) await b.resolve(beginAnswer());
        await flush();
        const ends = event === 'Clear' ? '' : event === 'a link' ? '{app="c"}' : null;
        expect(queryOf(s) ?? '').toBe(ends ?? `${ALL} |= "x"`);
      },
    );

    it('a list of labels that failed to open takes the focus from nobody later', async () => {
      const s = await open(undefined);
      const reads = byHand(s);
      await press(/Label$/);
      reads[0]?.reject();
      await flush();
      await range(s, OTHER);
      act(() => {
        box().focus();
      });
      await flush();
      reads[1]?.resolve();
      await flush();
      expect(screen.queryByRole('listbox', { name: /Label/ })).toBeNull();
      expect(box()).toHaveFocus();
    });

    it('words over a query that is too long to run end in a message', async () => {
      await open(`{app="a"} |= "${'x'.repeat(140_000)}"`, false);
      type('status:502');
      await enter();
      expect(screen.getByText(NOT_READ)).toBeInTheDocument();
    });
  });

  it('all but what is left out anyway is asked for', async () => {
    const s = await open('{app="edge"}');
    await press('Turn “app is edge” into its opposite');
    await s.begins[0]?.resolve(beginAnswer());
    await flush();
    expect(queryOf(s)).toBe(ALL);
  });

  it('a word that is no field is said, and nothing runs', async () => {
    const s = await open(undefined);
    type('stats:bad');
    await enter();
    await s.begins[0]?.resolve(beginAnswer());
    const all = fieldsAnswer();
    await lookedUp(s, ALL, { ...all, sample: { ...all.sample, exact: true } });
    expect(queryOf(s)).toBeNull();
    expect(box()).toHaveValue('stats:bad');
    expect(screen.getByText(/There is no field stats/)).toBeInTheDocument();
    expect(isStart()).toBe(true);
    expect(s.logs).toHaveLength(0);
  });

  it('Clear and a change of the word end the looking up', async () => {
    const s = await open(undefined);
    for (const end of ['Clear', 'x']) {
      type('status:502');
      await enter();
      await s.begins[0]?.resolve(beginAnswer());
      expect(isStart()).toBe(false);
      if (end === 'Clear') await press(end);
      else type(end);
      await flush();
      expect(isStart()).toBe(true);
    }
    await s.fields[0]?.resolve(fieldsAnswer());
    await flush();
    expect(queryOf(s)).toBeNull();
  });

  it('without its last filter it is the start; with another one it stays', async () => {
    const s = await opened();
    await addText('x');
    await addText('y');
    await press('Remove “contains y”');
    expect(queryOf(s)).toBe(`${ALL} |= "x"`);
    await press('Remove “contains x”');
    expect(queryOf(s) ?? '').toBe('');
    expect(isStart()).toBe(true);
    await undoKey();
    await undoKey();
    await undoKey();
    await undoKey();
    expect(queryOf(s)).toBe(ALL);
    // What the page has set is no filter, but to read the rest as well is asked for.
    await press('Remove “app is not edge”');
    expect(queryOf(s)).toBe(PLAIN);
    await press('Remove “has app”');
    expect(isStart()).toBe(true);
  });

  it('All logs runs the newest lines, the volume and the fields, and says which', async () => {
    const s = await all();
    await s.begins[0]?.resolve(beginAnswer());
    expect(queryOf(s)).toBe(ALL);
    expect(textbox()).toHaveValue(ALL);
    await answer(s);
    expect(s.logs.map((l) => l.req.query)).toEqual([ALL]);
    expect(s.volume.at(-1)?.req.query).toBe(ALL);
    expect(s.fields.at(-1)?.req.query).toBe(ALL);
    await waitFor(() => {
      expect(listItems()).toHaveLength(3);
    });
    expect(screen.getByText(/^Lines with app/)).toHaveTextContent('The source can’t say');
    expect(
      screen.getByText(
        'Without edge, about 40 % of the log data: too many streams to read together.',
      ),
    ).toBeInTheDocument();
    await press('Clear');
    expect(isStart()).toBe(true);
  });

  it('a text before the query is there waits, and runs with it', async () => {
    const s = await open(undefined);
    await addText('timeout');
    expect(queryOf(s)).toBeNull();
    expect(newText()).toHaveValue('timeout');
    await s.begins[0]?.resolve(beginAnswer());
    await flush();
    expect(queryOf(s)).toBe(`${ALL} |= "timeout"`);
    expect(lines()).toEqual(['contains timeout']);
    // It was written with the focus in its row, which is on the next one now.
    expect(newText()).toHaveValue('');
    expect(newText()).toHaveFocus();
  });

  it('Undo with nothing to undo doesn’t end the waiting', async () => {
    const s = await open(undefined);
    await addText('timeout');
    await undoKey();
    await s.begins[0]?.resolve(beginAnswer());
    await flush();
    expect(queryOf(s)).toBe(`${ALL} |= "timeout"`);
  });

  it('so do words in the box, those that may be fields a little longer', async () => {
    const s = await open(undefined);
    type('slow status:502');
    await enter();
    expect(box()).toHaveValue('slow status:502');
    await s.begins[0]?.resolve(beginAnswer());
    await flush();
    await lookedUp(s, `${ALL} |= "slow"`);
    expect(queryOf(s)).toBe(`${ALL} |= "slow" | json | status="502"`);
    expect(box()).toHaveValue('');
  });

  it('the first label takes the place of what was set, and Clear goes back to the start', async () => {
    const s = await opened();
    type('pod:x timeout');
    await enter();
    expect(queryOf(s)).toMatch(/timeout/);
    setDraft('{pod="x"} |= "timeout"');
    runKey();
    await flush();
    await press('Clear');
    expect(queryOf(s) ?? '').toBe('');
    expect(textbox()).toHaveValue('');
    expect(isStart()).toBe(true);
    expect(s.begins).toHaveLength(1);
    await undoKey();
    expect(queryOf(s)).toBe('{pod="x"} |= "timeout"');
  });

  it.each(['|= "x"', '{}'])(
    '%s typed: it stays, the controls work, and Undo has it',
    async (typed) => {
      const s = await open(undefined);
      setDraft(typed);
      await addText('y');
      expect(textbox()).toHaveValue(typed);
      await s.begins[0]?.resolve(beginAnswer());
      await flush();
      const all = typed === '{}' ? ALL : `${ALL} ${typed}`;
      expect(queryOf(s)).toBe(`${all} |= "y"`);
      expect(textbox()).toHaveValue(`${all} |= "y"`);
      await undoKey();
      expect(textbox()).toHaveValue(typed);
    },
  );

  it('run without a place, the source’s answer has a way out; emptied, it is the start', async () => {
    const s = await opened();
    setDraft('|= "x"');
    runKey();
    await waitFor(() => {
      expect(s.logs).toHaveLength(2);
    });
    await s.logs[1]?.reject(new ApiError('queryInvalid', 'no selector'));
    await press('Look in everything');
    expect(queryOf(s)).toBe(`${ALL} |= "x"`);
    setDraft('');
    runKey();
    await flush();
    expect(queryOf(s) ?? '').toBe('');
    expect(isStart()).toBe(true);
  });

  it('another range has its own query for everything; one that was changed stays', async () => {
    const s = await opened();
    const to = async (from: string) => {
      const at = new URLSearchParams(s.router.state.location.search);
      at.set('from', from);
      await s.router.navigate(`/t/demo/query/logql?${at.toString()}`);
      await flush();
    };
    await to('2026-01-02T00:00:00.000Z');
    await waitFor(() => {
      expect(s.begins).toHaveLength(2);
    });
    await s.begins[1]?.resolve(beginAnswer({ text: '{pod=~".+"}', label: 'pod', without: [] }));
    expect(queryOf(s)).toBe('{pod=~".+"}');
    await addText('x');
    await to('2026-01-03T00:00:00.000Z');
    await waitFor(() => {
      expect(s.begins).toHaveLength(3);
    });
    await s.begins[2]?.resolve(beginAnswer());
    expect(queryOf(s)).toBe('{pod=~".+"} |= "x"');
  });

  it('asks again while more follows, and takes what comes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const s = await all(false);
    await s.begins[0]?.resolve(beginAnswer({ pending: true, without: [{ value: 'edge' }] }));
    expect(
      screen.getByText('Without edge: too many streams to read together.'),
    ).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(2100);
    await waitFor(() => {
      expect(s.begins).toHaveLength(2);
    });
    await s.begins[1]?.resolve(beginAnswer({ covers: 'some', without: [{ value: 'edge' }] }));
    expect(screen.getByText(/There are also lines without app$/)).toBeInTheDocument();
    expect(screen.getByText(/^Without edge, how much isn’t known:/)).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.begins).toHaveLength(2);
  });

  it('too late or refused: said, with another try and values to choose from', async () => {
    const s = await all();
    await s.begins[0]?.resolve(beginAnswer({ text: null, label: null, reason: 'slow' }));
    expect(
      screen.getByRole('heading', { name: 'The source didn’t answer in time' }),
    ).toBeInTheDocument();
    expect(s.lists).toEqual([]);
    await chooseLabel('app');
    expect(screen.getByRole('button', { name: 'shop' })).toBeInTheDocument();
    await press('Try again');
    expect(s.begins[1]?.req.retry).toBe(true);
    await s.begins[1]?.resolve(beginAnswer());
    expect(queryOf(s)).toBe(ALL);
  });

  it('too many streams: the value that is too large can be left out', async () => {
    const s = await open('{app=~".+"} |= "x"', false);
    await s.begins[0]?.resolve(beginAnswer());
    await waitFor(() => {
      expect(s.logs).toHaveLength(1);
    });
    await s.logs[0]?.reject(new ApiError('tooBroad', 'resolved 100001 streams'));
    await press('Leave out edge');
    expect(queryOf(s)).toBe(`${ALL} |= "x"`);
  });

  it('a query with a place asks for nothing more', async () => {
    const s = await open('{app="a"}');
    expect(s.begins).toHaveLength(0);
  });

  it('an alert made of it says what it leaves out', async () => {
    const s = await opened();
    await press('Create alert');
    await waitFor(() => {
      expect(s.router.state.location.pathname).toMatch(/rules\/new$/);
    });
    // The page of logs says the same, and still stands for a moment when the address has changed.
    const editor = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-rule-editor]');
      if (el === null) throw new Error('no rule editor yet');
      return el;
    });
    expect(
      await within(editor).findByText(/^Without edge, about 40 % of the log data/),
    ).toBeVisible();
  });

  it('what the person changed is never put back, though the page had it filled in once', async () => {
    const s = await all();
    await s.begins[0]?.resolve(beginAnswer({ text: PLAIN, without: [] }));
    await range(s, '2026-01-02T00:00:00.000Z');
    await s.begins[1]?.resolve(beginAnswer());
    expect(queryOf(s)).toBe(ALL);
    await press('Remove “app is not edge”');
    expect(queryOf(s)).toBe(PLAIN);
    setDraft('{pod="x"}');
    runKey();
    await flush();
    setDraft(PLAIN);
    runKey();
    await flush();
    expect(queryOf(s)).toBe(PLAIN);
    expect(textbox()).toHaveValue(PLAIN);
    await link(s, ALL);
    await range(s, '2026-01-03T00:00:00.000Z');
    await s.begins.at(-1)?.resolve(beginAnswer({ text: PLAIN, without: [] }));
    expect(queryOf(s)).toBe(ALL);
    // All logs is the page's own again.
    await link(s, '{pod="x"}');
    await press('Clear');
    await press('All logs');
    const filled = queryOf(s);
    await range(s, '2026-01-04T00:00:00.000Z');
    await s.begins.at(-1)?.resolve(beginAnswer({ text: '{pod=~".+"}', label: 'pod', without: [] }));
    expect(filled).toMatch(/^\{app=~/);
    expect(queryOf(s)).toBe('{pod=~".+"}');
  });

  it.each(['link', 'Back', 'saved'])(
    '%s: what waited stays where it was written, and runs on no other query',
    async (how) => {
      const s = await open(how === 'Back' ? '{app="b"}' : undefined, false);
      if (how === 'Back') await press('Clear');
      await addText('timeout');
      await waitFor(() => {
        expect(s.begins).toHaveLength(1);
      });
      type('slow');
      await enter();
      expect(screen.getByText(/^Looking for the lines of everything/)).toBeInTheDocument();
      if (how === 'Back') await act(() => s.router.navigate(-1));
      else if (how === 'link') await link(s, '{app="b"}');
      else await act(() => s.router.navigate(`${logsUrl('{app="b"}')}&saved=u1.e1`));
      await flush();
      await s.begins[0]?.resolve(beginAnswer());
      await flush();
      expect(queryOf(s)).toBe('{app="b"}');
      expect(box()).toHaveValue('slow');
      expect(newText()).toHaveValue('timeout');
      expect(lines()).toEqual([]);
    },
  );

  it('a press that waits is not made in another query', async () => {
    const s = await open('{app="b"} |= "x"');
    await press('Remove “app is b”');
    expect(s.begins).toHaveLength(1);
    await link(s, '{app="c"} |= "x"');
    await link(s, '{app="b"} |= "x"');
    await s.begins[0]?.resolve(beginAnswer());
    await flush();
    expect(queryOf(s)).toBe('{app="b"} |= "x"');
  });

  it('a row that waits goes along with a value that is chosen', async () => {
    const s = await open(undefined);
    await addText('timeout');
    await s.begins[0]?.resolve(beginAnswer({ text: null, label: null, reason: 'slow' }));
    expect(screen.queryByText(/This goes on by itself/)).toBeNull();
    expect(screen.getByText(/^There is no query for the lines of everything/)).toBeInTheDocument();
    await chooseLabel('app');
    await press('shop');
    expect(queryOf(s)).toBe('{app="shop"} |= "timeout"');
  });

  const NONE_YET = beginAnswer({ text: null, label: null, without: [], pending: true });
  /** Answers each new question until none comes for a while; how many there were. */
  const ask = async (s: Opened, settle: (d: Opened['begins'][number]) => Promise<void>) => {
    let seen = s.begins.length - 1;
    for (let k = 0; k < 45; k++) {
      const next = s.begins[seen];
      if (next !== undefined) {
        seen++;
        await settle(next);
      }
      await act(() => vi.advanceTimersByTimeAsync(2100));
    }
    return s.begins.length;
  };

  it('ends when the source fails, or never comes to an end, and can be asked again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const s = await all(false);
    await s.begins[0]?.resolve(NONE_YET);
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(await ask(s, (d) => d.reject(new ApiError('unavailable', 'x')))).toBe(4);
    for (const n of [34, 64]) {
      await press('Try again');
      expect(s.begins.at(-1)?.req.retry).toBe(true);
      expect(await ask(s, (d) => d.resolve(NONE_YET))).toBe(n);
      expect(
        screen.getByRole('heading', { name: 'The source didn’t answer in time' }),
      ).toBeInTheDocument();
    }
  }, 30_000);

  it('another range: what the query still leaves out is said', async () => {
    const s = await opened();
    await addText('x');
    await range(s, '2026-01-02T00:00:00.000Z');
    const said = () => screen.queryByText('Without edge: too many streams to read together.');
    expect(said()).toBeInTheDocument();
    await s.begins[1]?.resolve(beginAnswer({ text: PLAIN, without: [] }));
    expect(screen.getByText(/^Lines with app/)).toBeInTheDocument();
    expect(said()).toBeInTheDocument();
  });
});
