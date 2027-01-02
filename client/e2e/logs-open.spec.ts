/**
 * The LogQL page without a query (T07-042, T09-030): nothing is searched until somebody asks. On the stub, whose made-up source
 * has one service with too many streams; what is asked for and when, against the server.
 */
import { expect, test, type Page } from '@playwright/test';
import { HTTP_BFF, NEEDS_BFF, PREVIEW } from './bff.ts';
import { animationsDone, axeSerious, open, searchOf } from './helpers.ts';

const ALL = '{service_name=~".+", service_name!="edge"}';
const WITHOUT = 'Without edge, about 40 % of the log data: too many streams to read together.';
const q = (page: Page) => searchOf(page)['q'];
const rows = (page: Page) =>
  page.getByRole('list', { name: 'Log lines' }).locator('[data-log-row]');
const all = (page: Page) => page.getByRole('button', { name: 'All logs' });
const label = (page: Page) => page.getByRole('button', { name: /Label$/ });
const start = (page: Page) => page.getByRole('heading', { name: 'Choose where to look' });
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);
/** The empty row, which is always there. */
const add = (page: Page) => page.locator('input[data-line-new]');

test.describe('e2e:logs-open', () => {
  for (const width of [1440, 390])
    test(`at ${String(width)} px: the start, all logs, texts, a label, Clear, an alert`, async ({
      page,
    }) => {
      await page.addInitScript(() => {
        localStorage.setItem('pulsus-dash.sidebar', 'collapsed');
      });
      await page.setViewportSize({ width, height: 844 });
      await open(page, '/t/demo/query/logql');
      await expect(start(page)).toBeVisible();
      await expect(page.locator('[data-log-places] li')).toHaveCount(0);
      await expect(rows(page)).toHaveCount(0);
      expect(q(page)).toBeUndefined();
      await animationsDone(page);
      expect(await wide(page)).toBeLessThanOrEqual(width);
      // The labels, and the values of the one that is chosen.
      await label(page).click();
      await page.getByRole('option', { name: 'service_name' }).click();
      const stub = page.locator('[data-log-places] li button');
      await expect(stub).toHaveText(['stub']);
      await animationsDone(page);
      expect(await wide(page)).toBeLessThanOrEqual(width);
      await stub.click();
      await expect.poll(() => q(page)).toBe('{service_name="stub"}');
      await page.getByRole('button', { name: 'Clear', exact: true }).click();
      await expect(stub).toHaveCount(0);
      await all(page).click();
      await expect(rows(page).first()).toBeVisible();
      await expect.poll(() => q(page)).toBe(ALL);
      await expect(page.getByRole('textbox', { name: 'LogQL query' })).toHaveText(ALL);
      await expect(page.locator('[data-log-places]')).toHaveCount(0);
      await expect(page.locator('[data-log-everything]')).toContainText('Lines with service_name');
      await expect(page.getByText(WITHOUT)).toBeVisible();
      await animationsDone(page);
      expect(await axeSerious(page)).toEqual([]);
      expect(await wide(page)).toBeLessThanOrEqual(width);

      await add(page).click();
      await page.keyboard.type('timeout');
      await page.keyboard.press('Enter');
      await expect.poll(() => q(page)).toBe(`${ALL} |= "timeout"`);
      const box = page.getByRole('combobox', { name: 'Search the logs' });
      await box.fill('pod:stub-1 slow');
      await box.press('Enter');
      await expect.poll(() => q(page)).toBe('{pod="stub-1"} |= "timeout" |= "slow"');
      await expect(page.getByText(WITHOUT)).toHaveCount(0);
      await page.getByRole('button', { name: 'Clear', exact: true }).click();
      await expect(start(page)).toBeVisible();
      expect(q(page) ?? '').toBe('');
      await all(page).click();
      await expect(page.getByText(WITHOUT)).toBeVisible();
      await page.getByRole('button', { name: 'Create alert' }).click();
      await expect.poll(() => new URL(page.url()).pathname).toBe('/t/demo/alerts/rules/new');
      await expect(page.getByText(WITHOUT)).toBeVisible();
    });
});

test.describe('e2e:logs-open looks', () => {
  for (const theme of ['dark', 'light'] as const)
    for (const width of [1440, 390])
      test(`${theme}, ${String(width)} px: no focus is taken or lost, what it is about is told, the fields filter`, async ({
        page,
      }) => {
        await page.addInitScript((t) => {
          localStorage.setItem('pulsus-dash.theme', t);
          localStorage.setItem('pulsus-dash.sidebar', 'collapsed');
        }, theme);
        await page.setViewportSize({ width, height: 844 });
        await open(page, '/t/demo/query/logql');
        await expect(start(page)).toBeVisible();
        expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
        await animationsDone(page);
        expect(await axeSerious(page)).toEqual([]);
        const box = page.getByRole('combobox', { name: 'Search the logs' });
        await page.keyboard.press('/');
        await expect(box).toBeFocused();
        for (
          let i = 0;
          i < 15 && !(await all(page).evaluate((e) => e === document.activeElement));
          i++
        )
          await page.keyboard.press('Tab');
        await expect(all(page)).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(rows(page).first()).toBeVisible();
        await expect.poll(() => q(page)).toBe(ALL);
        await expect(box).toBeFocused();
        // The hint of the pointer is there for a screen reader too, and how many lines there are is said.
        const card = page.locator('section[data-lines]');
        await expect(card).toContainText('Others may exist. The source can’t say.');
        await expect(card.getByRole('status').first()).toContainText(/^[\d,]+ (loaded|log lines)$/);
        if (width === 390) {
          await page.getByRole('button', { name: 'Fields', exact: true }).click();
          await expect(page.getByRole('dialog', { name: 'Fields' })).toBeVisible();
        }
        await animationsDone(page);
        expect(await axeSerious(page)).toEqual([]);
        const value = page
          .locator('[data-field="status"]')
          .getByRole('row')
          .filter({ hasText: '504' });
        await value.hover();
        await value.getByRole('button', { name: 'Only status 504' }).click();
        await expect.poll(() => q(page)).toBe(`${ALL} | json | status="504"`);
      });
});

/** The server's query for everything, once `when` is there. */
const begins = (page: Page, when?: Promise<void>) =>
  page.route(
    (u) => u.pathname === '/api/dash/v1/query/logql/begin',
    async (route) => {
      await when;
      await route.fulfill({
        json: {
          text: '{app=~".+", app!="edge"}',
          label: 'app',
          without: [{ value: 'edge' }],
          covers: 'some',
          measured: { from: 0, to: 1 },
          pending: false,
          as_of: 1,
        },
      });
    },
  );

test.describe('e2e:logs-open waits', () => {
  test.skip(PREVIEW, NEEDS_BFF);
  test.use({ baseURL: HTTP_BFF });

  test('the start asks nothing about logs, also for another time and on a refresh', async ({
    page,
  }) => {
    const asked: string[] = [];
    await begins(page);
    page.on('request', (r) => {
      const { pathname } = new URL(r.url());
      if (/log|label|list/.test(pathname) && pathname.startsWith('/api/')) asked.push(pathname);
    });
    await open(page, '/t/demo/query/logql?from=now-1h&to=now&refresh=off');
    await expect(start(page)).toBeVisible();
    await page.getByRole('button', { name: 'Refresh now' }).click();
    await page.getByRole('radiogroup', { name: 'Quick range' }).getByRole('radio').last().click();
    await expect.poll(() => searchOf(page)['from']).toBe('now-7d');
    await label(page).hover();
    await page.waitForTimeout(1000);
    expect(asked).toEqual([]);
    await label(page).click();
    await expect(page.getByRole('option').first()).toBeVisible();
    expect(asked).toHaveLength(1);
    await page.keyboard.press('Escape');
    await all(page).click();
    for (const path of ['begin', 'range', 'volume'])
      await expect.poll(() => asked).toContain(`/api/dash/v1/query/logql/${path}`);
  });

  test('a text written before the query is there runs with it', async ({ page }) => {
    let answer = () => {};
    const asked = new Promise<void>((r) => {
      answer = r;
    });
    await begins(page, asked);
    await open(page, '/t/demo/query/logql');
    await add(page).click();
    await page.keyboard.type('timeout');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Looking for the lines of everything.')).toBeVisible();
    expect(q(page)).toBeUndefined();
    answer();
    await expect.poll(() => q(page)).toBe('{app=~".+", app!="edge"} |= "timeout"');
  });
});
