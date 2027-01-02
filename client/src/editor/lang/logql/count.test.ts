import { describe, expect, it } from 'vitest';
import { countQuery } from './count';

const count = (text: string, range = '5m', by?: string) => {
  const r = countQuery(text, { range, by });
  return r.ok ? r.text : `refused: ${r.reason}`;
};

describe('unit:logql-reader count', () => {
  it('counts the lines of a query, those that a parser can’t read included', () => {
    expect(count(' {app="shop"} ')).toBe('sum(count_over_time({app="shop"} [5m]))');
    expect(count('{app="shop"} | json | status!="5"', '$__interval')).toBe(
      'sum(count_over_time({app="shop"} | json | status!="5" | drop __error__, __error_details__ | keep app [$__interval]))',
    );
    expect(count('{app="shop"} | json', '1h', 'status')).toBe(
      'sum by (status) (count_over_time({app="shop"} | json | drop __error__, __error_details__ | keep status [1h]))',
    );
  });

  it('counts plainly where no stage can fail or adds labels', () => {
    expect(count('{service_name="ingress-nginx"} | detected_level="error"')).toBe(
      'sum(count_over_time({service_name="ingress-nginx"} | detected_level="error" [5m]))',
    );
    for (const stages of [
      '|= "x" != "y" |~ "z"',
      '| level=~"(?i)error|err" | pod!="p" and env!~"q"',
      '| drop pod | decolorize',
    ]) {
      const text = `{app="shop"} ${stages}`;
      expect(count(text)).toBe(`sum(count_over_time(${text} [5m]))`);
      expect(count(text, '5m', 'level')).toBe(`sum by (level) (count_over_time(${text} [5m]))`);
    }
  });

  it('has one series inside the sum where a stage can fail or adds labels, by a label of its own', () => {
    for (const stages of [
      '| json',
      '| logfmt | level="error"',
      '| json | __error__=""',
      '| status>=500',
      '| took>1s',
      '| size>1KB',
      '| addr=ip("10.0.0.0/8")',
      '| label_format a=b',
      '| line_format "{{.a}}"',
    ]) {
      expect(count(`{app="shop", pod!="p"} ${stages}`)).toBe(
        `sum(count_over_time({app="shop", pod!="p"} ${stages} | drop __error__, __error_details__ | keep app [5m]))`,
      );
    }
  });

  it('refuses what it can’t count for certain', () => {
    expect(count('sum(rate({a="b"}[5m]))')).toBe('refused: metric');
    expect(count('{a="b"} | json | unwrap took')).toBe('refused: metric');
    expect(count('timeout')).toBe('refused: by-hand');
    expect(count('{a="b"} | foo')).toBe('refused: unfinished');
    expect(count('{a="b", foo}')).toBe('refused: unfinished');
    expect(count('{a="b"')).toBe('refused: unfinished');
    expect(count('{a!="b"}')).toBe('refused: needs-label');
    expect(count('')).toBe('refused: needs-label');
    expect(count('{a="b"}', '5')).toBe('refused: number');
    expect(count('{a="b"}', '5m]) or vector(1')).toBe('refused: number');
    expect(count('{a="b"}', '5m', 'a b')).toBe('refused: name');
  });
});
