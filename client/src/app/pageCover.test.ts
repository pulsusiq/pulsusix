import { waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { coverPage } from './pageCover';

it('while the page is covered the browser’s tab doesn’t name it', async () => {
  document.title = 'Payroll · PulsusIX';
  const cover = coverPage();
  expect(document.title).toBe('PulsusIX');
  document.title = 'Payroll (editing) · PulsusIX';
  await waitFor(() => {
    expect(document.title).toBe('PulsusIX');
  });
  cover.lift();
  expect(document.title).toBe('Payroll (editing) · PulsusIX');
});
