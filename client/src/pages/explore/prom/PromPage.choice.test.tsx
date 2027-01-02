// unit:prom-choice: how many series are asked for, and for how many the answer on the screen was read, are two things: what the
// page says and hands on is about the answer, the menu is about the choice (VIZ-153, T07-044).
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type RangeRequest } from '../../../api/types';
import { StubApi } from '../../../api/StubApi';
import type { RangeResult } from '../../../data/decode';
import { bodyRows, ready, url } from '../../../test/exploreTestKit';
import { installResizeObserver, resizeAll } from '../../../test/fakeResizeObserver';
import { press, search } from '../../../test/promPageKit';
import { renderApp } from '../../../test/renderApp';

vi.mock('../../../editor/editor', () => import('../../../test/fakeEditor'));

beforeEach(() => {
  localStorage.clear();
  installResizeObserver();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Answer = (a: RangeResult, r: RangeRequest) => RangeResult | ApiError;
/** The page; `hold` keeps what is asked from then on without an answer. */
async function open(address: string, answer: Answer = (a) => a) {
  const api = new StubApi();
  const asked: RangeRequest[] = [];
  let isHeld = false;
  const real = api.queryRange.bind(api);
  vi.spyOn(api, 'queryRange').mockImplementation(async (t, r, signal) => {
    asked.push(r);
    if (isHeld)
      await new Promise((_, no) => {
        signal?.addEventListener('abort', () => {
          no(new DOMException('aborted', 'AbortError'));
        });
      });
    const a = answer(await real(t, r, signal), r);
    if (a instanceof ApiError) throw a;
    return a;
  });
  const app = renderApp(address, { api });
  await ready();
  act(() => {
    resizeAll(1000, 240);
  });
  const params = () => new URLSearchParams(app.router.state.location.search);
  const hold = () => {
    isHeld = true;
  };
  return { ...app, asked, params, hold };
}
type Page = Awaited<ReturnType<typeof open>>;
const menu = (name: string) => screen.findByRole('button', { name: `Series shown: ${name}` });
const choose = async (p: Page, was: string, what: string) => {
  await p.user.click(await menu(was));
  await p.user.click(await screen.findByRole('menuitemradio', { name: what }));
};
const isDimmed = () => document.querySelector('[data-old] [data-chart-frame]') !== null;
const notes = () => document.querySelector('[data-save-notes]')?.textContent ?? '';
const SLOW = { timeout: 8000 };

/** A server's answer of `n` series, the i-th of `valueOf(i)`, cut as it is asked to. */
const serverOf =
  (n: number, valueOf: (i: number) => number, plan: Partial<RangeResult['planned']> = {}): Answer =>
  (a, r) => {
    const [first] = a.series;
    if (first === undefined) return a;
    const made = (key: string, labels: Record<string, string>, v: number) => ({
      ...first,
      key,
      labels,
      values: first.values.map(() => v),
    });
    const all = Array.from({ length: n }, (_, i) => i).sort((x, y) => valueOf(y) - valueOf(x));
    const k = r.top?.k ?? n;
    const kept = all
      .slice(0, k)
      .map((i) => made(i.toString(16).padStart(16, '0'), { pod: `p${String(i)}` }, valueOf(i)));
    const left = all.slice(k).reduce((sum, i) => sum + valueOf(i), 0);
    const whole = { ...a.planned };
    delete whole.top;
    const top = { k, by: r.top?.by ?? 'mean', series: n, partial: false, rest: 'sum' } as const;
    return {
      ...a,
      planned: { ...whole, ...plan, ...(k < n ? { top } : {}) },
      series: k < n ? [...kept, made('e'.repeat(16), {}, left)] : kept,
    };
  };

const serverSeries = (a: RangeResult, n: number): RangeResult['series'] => {
  const r = serverOf(n, (i) => i)(a, { top: undefined } as unknown as RangeRequest);
  return r instanceof ApiError ? [] : r.series;
};

/** A source that refuses a range, also in parts. */
const noRange: Answer = (a, r) =>
  r.top?.rest === 'range' || r.top?.k === 1000 ? new ApiError('tooBroad', 'too many steps') : a;

it('a range of one series still has the menu, and the way back', async () => {
  const p = await open(url('stub_wide', '&shown=range'), (a, r) => {
    if (!r.query.startsWith('avg')) return a;
    const one = { k: 500, by: 'mean', series: 1, partial: false, rest: 'range' } as const;
    return r.top?.rest === 'range'
      ? { ...a, planned: { ...a.planned, top: one } }
      : { ...a, series: a.series.slice(0, 1) };
  });
  await menu('Range of 412');
  await p.user.click(screen.getByRole('button', { name: 'Average of all' }));
  await menu('Range of 1');
  expect(p.params().get('q')).toBe('avg(stub_wide)');
  // One series has nothing to be put together, and nothing was chosen of it.
  expect(screen.queryByRole('button', { name: 'Average of all' })).toBeNull();
  expect(screen.queryByText(/^Top 500/)).toBeNull();
  await choose(p, 'Range of 1', 'Top 50');
  await waitFor(() => {
    expect(p.params().get('shown')).toBe('top50');
    expect(bodyRows()).toHaveLength(1);
  });
});

it('a range that is refused at its first read has the menu, and the way back', async () => {
  const p = await open(url('stub_wide', '&shown=range'), noRange);
  expect(await screen.findByText('too many steps')).toBeVisible();
  await choose(p, 'Range', 'Top 50');
  await menu('Top 50 of 412 by average');
});

it('until a range is read all speaks of the lines that show; the menu has the choice, and it can be stopped', async () => {
  const p = await open(url('stub_wide'));
  await menu('Top 50 of 412 by average');
  p.hold();
  await choose(p, 'Top 50 of 412 by average', 'Range');
  await waitFor(() => {
    expect(isDimmed()).toBe(true);
  });
  expect(p.asked.at(-1)?.top?.rest).toBe('range');
  expect(bodyRows()).toHaveLength(50);
  expect(screen.getByRole('heading', { name: '50 of 412 series' })).toBeVisible();
  expect(notes()).toContain('The query is still being read.');
  expect(notes()).toContain('not only the 50 highest that show');
  await p.user.click(await menu('Top 50 of 412 by average'));
  expect(await screen.findByRole('menuitemradio', { name: 'Range' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await p.user.keyboard('{Escape}');
  await p.user.click(await screen.findByRole('button', { name: 'Stop' }, SLOW));
  expect(await screen.findByText('Stopped. These are the lines from before.')).toBeVisible();
  await menu('Top 50 of 412 by average');
  // Back to what shows: nothing is out, and nothing old.
  const n = p.asked.length;
  await choose(p, 'Top 50 of 412 by average', 'Top 50');
  await waitFor(() => {
    expect(isDimmed()).toBe(false);
    expect(screen.queryByText(/^Stopped/)).toBeNull();
  });
  expect(p.asked).toHaveLength(n);
});

it('and of the range until a top is read', async () => {
  const p = await open(url('stub_wide', '&shown=range'));
  await menu('Range of 412');
  p.hold();
  await choose(p, 'Range of 412', 'Top 10');
  await waitFor(() => {
    expect(isDimmed()).toBe(true);
  });
  await menu('Range of 412');
  expect(screen.queryByText(/Top 10 of/)).toBeNull();
  expect(notes()).toContain('not on their range');
});

it('a range that is refused leaves the lines of before, and their words', async () => {
  const p = await open(url('stub_wide'), noRange);
  await choose(p, 'Top 50 of 412 by average', 'Range');
  expect(await screen.findByText('too many steps')).toBeVisible();
  await menu('Top 50 of 412 by average');
  expect(notes()).toContain('The query has no answer');
});

it('fewer of what there is come at once: nothing is asked, dimmed or said', async () => {
  const p = await open(url('stub_wide', '&shown=top100'));
  await menu('Top 100 of 412 by average');
  const n = p.asked.length;
  p.hold();
  await choose(p, 'Top 100 of 412 by average', 'Top 20');
  await menu('Top 20 of 412 by average');
  expect(isDimmed()).toBe(false);
  // And more again, up to what was read.
  await choose(p, 'Top 20 of 412 by average', 'Top 50');
  await menu('Top 50 of 412 by average');
  expect(p.asked).toHaveLength(n);
});

it('fewer of a query’s own top are asked for, as the same address does', async () => {
  const rank = { applied: true, op: 'topk', k: 30, grouped: false, by: 'mean' } as const;
  const p = await open(
    url('topk(30, stub_wide)'),
    serverOf(30, (i) => i, { rank }),
  );
  await menu('Top 30 by average');
  expect(bodyRows()).toHaveLength(30);
  await choose(p, 'Top 30 by average', 'Top 10');
  await menu('Top 10 of 30 by average');
  expect(p.asked.at(-1)?.top?.k).toBe(10);
  expect(bodyRows()).toHaveLength(10);
});

it('a histogram that was cut as lines is asked for whole when it is to be a picture', async () => {
  const p = await open(url('rate(up_bucket[5m])', '&vis=line'), (a, r) => {
    const [first] = a.series;
    if (first === undefined) return a;
    const all = Array.from({ length: 120 }, (_, i) => ({
      ...first,
      key: i.toString(16).padStart(16, '0'),
      labels: { pod: `p${String(Math.floor(i / 12))}`, le: String((i % 12) + 1) },
      values: first.values.map(() => i % 12),
    }));
    const isCut = r.top !== undefined && r.top.buckets !== true;
    const top = { k: 50, by: 'mean', series: 120, partial: false } as const;
    return {
      ...a,
      planned: { ...a.planned, histogram: true, ...(isCut ? { top } : {}) },
      series: isCut ? all.slice(0, 50) : all,
    };
  });
  await menu('Top 50 of 120 by average');
  await p.user.click(screen.getByRole('button', { name: /^Kind of chart/ }));
  await p.user.click(await screen.findByRole('menuitemradio', { name: /^Auto/ }));
  expect(await screen.findByRole('heading', { name: '120 series' })).toBeVisible();
  expect(p.asked.at(-1)?.top?.buckets).toBe(true);
  expect(screen.getByRole('button', { name: 'Kind of chart: Auto (Heatmap)' })).toBeVisible();
});

it.each(['', '&q=up'])('a limit begins at the highest series, not at Other%s', async (more) => {
  const p = await open(
    url('stub_wide', `${more}&vis=bars&shown=top10`),
    serverOf(412, (i) => (i < 10 ? 191 + i : 20)),
  );
  await waitFor(() => {
    expect(screen.getAllByText(/Other \(402\)/).length).toBeGreaterThan(0);
  });
  search('function', 'limit');
  await press('function', /^limit, /);
  await waitFor(() => {
    expect(p.params().get('line')).toBe('200');
  });
});

it('bars of more than can be drawn have room for Other: the stack has its whole total', async () => {
  await open(
    url('stub_wide', '&vis=bars&shown=all'),
    serverOf(1200, (i) => i + 1),
  );
  await menu('499 of 1,200');
  expect(await screen.findByRole('heading', { name: '499 of 1,200 series' })).toBeVisible();
  expect(screen.getAllByText(/Other \(701\)/).length).toBeGreaterThan(0);
});

it('several queries of too many parts share the room: each has its highest and its own Other', async () => {
  await open(
    url('stub_wide', '&q=stub_wide&vis=bars&shown=all'),
    serverOf(1200, (i) => i + 1),
  );
  await menu('498 of 2,400');
  expect(await screen.findByRole('heading', { name: '498 of 2,400 series' })).toBeVisible();
  const names = bodyRows().map((r) => r.textContent);
  expect(names).toHaveLength(500);
  for (const letter of ['A', 'B'])
    expect(names.filter((x) => x.includes(`${letter} · Other (951)`))).toHaveLength(1);
  expect(screen.queryByText(/^Showing \d+ of/)).toBeNull();
});

it('several queries of too many lines share the room too, and a line left out for it isn’t called gone', async () => {
  const many = serverOf(1200, (i) => i + 1);
  // The stub has none of these series; all of them were there a day before too.
  let now: RangeResult | null = null;
  const p = await open(url('stub_wide', '&q=stub_wide&shown=all&cmp=1d'), (a, r) => {
    const { keep } = r.top ?? {};
    if (keep === undefined) {
      const out = many(a, r);
      if (!(out instanceof ApiError)) now = out;
      return out;
    }
    const then = (now?.series ?? []).filter((x) => keep.includes(x.key));
    const back = (now?.startMs ?? 0) - a.startMs;
    return {
      ...a,
      series: then.map((x) => ({ ...x, timestamps: x.timestamps.map((t) => t - back) })),
    };
  });
  await menu('500 of 2,400');
  expect(await screen.findByRole('heading', { name: '500 of 2,400 series' })).toBeVisible();
  const names = bodyRows().map((r) => r.textContent);
  expect(names).toHaveLength(500);
  for (const letter of ['A', 'B'])
    expect(names.filter((x) => x.includes(`${letter} · `))).toHaveLength(250);
  expect(names.some((x) => x.includes('Other'))).toBe(false);
  await waitFor(() => {
    // One read: both ask the same.
    expect(p.asked.filter((r) => r.top?.keep !== undefined)).toHaveLength(1);
  });
  await act(() => new Promise((done) => setTimeout(done, 500)));
  expect(screen.queryByText(/gone now|had no data|no data of/)).toBeNull();
  expect(screen.queryByText(/^Showing \d+ of/)).toBeNull();
});

it('beside a range that the source worked out nothing is said of a top', async () => {
  await open(url('stub_wide', '&shown=range'), (a) => ({
    ...a,
    planned: {
      ...a.planned,
      top: { k: 500, by: 'mean', series: 9000, partial: true, rest: 'range' },
    },
  }));
  await menu('Range of at least 9,000');
  expect(screen.queryByText('Top at each moment')).toBeNull();
});

it('a top that the source chose for each moment is called that, whatever more lines it took', async () => {
  const each = { k: 10, by: 'mean', series: 9000, partial: true, chosen: 702 } as const;
  await open(url('stub_wide', '&shown=top10'), (a) => ({
    ...a,
    series: a.series.slice(0, 11),
    planned: { ...a.planned, top: each },
  }));
  await menu('Top 10 of at least 9,000 at each moment');
});

it('of a query’s own top at each moment it says how many of its lines show', async () => {
  const own = { k: 500, by: 'mean', series: 702, partial: false, chosen: 702 } as const;
  await open(url('topk(5, stub_wide)', '&rank=mean&shown=top10'), (a) => ({
    ...a,
    planned: {
      ...a.planned,
      rank: { applied: false, by: 'mean', reason: 'k' },
      top: own,
    },
    series: serverSeries(a, 500),
  }));
  await menu('500 of 702');
});

it('says before that a panel reads very many series each time', async () => {
  await open(
    url('stub_wide'),
    serverOf(27_000, (i) => i),
  );
  await menu('Top 50 of 27,000 by average');
  expect(notes()).toContain('A panel reads all 27,000 series each time it is refreshed');
  cleanup();
  await open(url('stub_wide'));
  await menu('Top 50 of 412 by average');
  expect(notes()).not.toContain('each time it is refreshed');
});
