// unit:logql-everything (T09-030): the query for everything in a query without a place, and out again.
import { describe, expect, it } from 'vitest';
import { editQuery, type Edit } from './edit';
import { inEverything } from './everything';

const ALL = '{service=~".+", service!="edge"}';
const label = (name: string) => ({ name, source: 'label', parsers: [] }) as const;
const text: Edit = { do: 'text', values: ['x'] };
const is = (name: string, ...values: string[]): Edit => ({
  do: 'only',
  field: label(name),
  values,
});
const not = (name: string, ...values: string[]): Edit => ({
  do: 'not',
  field: label(name),
  values,
});
const edit = (q: string, e: Edit | readonly Edit[], everything: string | undefined = ALL) => {
  const r = editQuery(q, e, { everything });
  if (!r.ok) return r.reason;
  // What the editor does is the same.
  let made = q;
  for (const s of r.splices.toReversed())
    made = made.slice(0, s.from) + s.insert + made.slice(s.to);
  expect(made).toBe(r.text);
  return r.text;
};

describe('unit:logql-everything', () => {
  it.each([
    ['', text, `${ALL} |= "x"`],
    ['  ', text, `${ALL} |= "x"`],
    ['{}', text, `${ALL} |= "x"`],
    ['{ app="" } | json', text, `{service=~".+", service!="edge", app="" } |= "x" | json`],
    ['|= "y"', text, `${ALL} |= "y" |= "x"`],
    ['!= "y" | json', not('app', 'a'), '{service=~".+", service!="edge", app!="a"} != "y" | json'],
    [ALL, text, `${ALL} |= "x"`],
    ['{app="a"} |= "y"', is('app'), `${ALL} |= "y"`],
    ['{app="a"}', not('app', 'a'), '{service=~".+", service!="edge", app!="a"}'],
  ])('%s has a place after an edit', (q, e, want) => {
    expect(edit(q, e)).toBe(want);
  });

  it.each([
    [ALL, is('app', 'a'), '{app="a"}'],
    ['', is('app', 'a'), '{app="a"}'],
    [`${ALL} |= "y"`, [is('app', 'a', 'b'), text], '{app=~"a|b"} |= "y" |= "x"'],
    [ALL, is('service', 'edge'), '{service="edge"}'],
    // A place that is not the one set for the person stays.
    ['{env="p", service!="edge"}', is('app', 'a'), '{env="p", service!="edge", app="a"}'],
    // No value is no place.
    [ALL, is('app', ''), '{service=~".+", service!="edge", app=""}'],
    [ALL, not('app', 'a'), '{service=~".+", service!="edge", app!="a"}'],
  ])('%s: the first label of its own takes its place', (q, e, want) => {
    expect(edit(q, e)).toBe(want);
  });

  it('what is set for the person can’t be all taken away, and a text that isn’t finished stays', () => {
    expect(edit(ALL, { do: 'remove', at: { from: 1, to: 14 } })).toBe('needs-label');
    expect(edit('{', text)).toBe('unfinished');
    expect(edit('count them', text)).toBe('by-hand');
  });

  it('without a query for everything a label is asked for', () => {
    for (const q of ['', '{}', '|= "y"']) {
      const r = editQuery(q, text);
      expect(r.ok ? r.text : r.reason).toBe('needs-label');
    }
  });

  describe('the last filter gone, where a query may be empty', () => {
    const PLAIN = '{service=~".+"}';
    const without = (q: string, part: string, everything?: string, earlier: string[] = []) => {
      const from = q.indexOf(part);
      const at = { from, to: from + part.length };
      const now = everything === undefined ? [] : [everything];
      const begins = { all: [...now, ...earlier], isNow: everything !== undefined };
      const r = editQuery(q, { do: 'remove', at }, { everything, begins });
      return r.ok ? r.text : r.reason;
    };
    it.each([
      ['{app="a"}', 'app="a"', undefined, ''],
      ['{app="a"}', 'app="a"', ALL, ''],
      [`${ALL} |= "x"`, '|= "x"', ALL, ''],
      [`${PLAIN} |= "x"`, '|= "x"', undefined, ''],
      [ALL, 'service=~".+"', ALL, ''],
      [PLAIN, 'service=~".+"', ALL, ''],
      // To read what was left out as well is asked for.
      [ALL, 'service!="edge"', ALL, PLAIN],
      // Something is still asked.
      ['{app="a"} |= "x"', 'app="a"', undefined, 'needs-label'],
      ['{app="a"} |= "x"', 'app="a"', ALL, `${ALL} |= "x"`],
      [`${ALL} |= "x" |= "y"`, '|= "y"', ALL, `${ALL} |= "x"`],
      [
        '{service=~".+", service!="edge", app!="a"} |= "x"',
        '|= "x"',
        ALL,
        '{service=~".+", service!="edge", app!="a"}',
      ],
      ['{app="a", env="p"}', 'app="a"', ALL, '{env="p"}'],
      // How lines are read filters none; what isn't understood may.
      ['{app="a"} | json | line_format "{{.x}}"', 'app="a"', ALL, ''],
      ['{app="a"} | json', 'app="a"', undefined, ''],
      [`${ALL} | json`, '| json', ALL, ALL],
      // Before it is known what is left out, that isn't taken for a filter.
      [`${ALL} |= "x"`, '|= "x"', undefined, ''],
      // A label of one's own stays, also with any value.
      ['{app="a", pod=~".+"}', 'app="a"', ALL, '{pod=~".+"}'],
      [
        `{service=~".+", service!="mine"} |= "x"`,
        '|= "x"',
        ALL,
        '{service=~".+", service!="mine"}',
      ],
    ])('%s without %s', (q, part, everything, want) => {
      expect(without(q, part, everything)).toBe(want);
    });

    it('turned into its opposite it asks for something', () => {
      const begins = { all: [ALL], isNow: true };
      const at = { from: 1, to: 15 };
      const r = editQuery('{service="edge"}', { do: 'negate', at }, { everything: ALL, begins });
      expect(r.ok && r.text).toBe(ALL);
    });

    it('that of another time is no filter either', () => {
      const now = '{service=~".+"}';
      expect(without(`${ALL} |= "x"`, '|= "x"', now, [ALL])).toBe('');
      expect(without(`${ALL} |= "x"`, '|= "x"', undefined, [ALL])).toBe('');
      expect(without('{pod=~".+"} |= "x"', '|= "x"', now, ['{pod=~".+"}'])).toBe('');
    });
  });

  it('puts it into a whole text', () => {
    expect(inEverything('|= "y"', ALL)).toBe(`${ALL} |= "y"`);
    expect(inEverything('{}', ALL)).toBe(ALL);
    expect(inEverything('{app="a"}', ALL)).toBeNull();
    expect(inEverything('{', ALL)).toBeNull();
  });
});
