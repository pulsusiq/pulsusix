/** Who set the focus: a field reads what it needs when a person goes to it, not when the page sends the focus there. */
let isPages = false;

export function focusByPage(el: HTMLElement | null): void {
  isPages = true;
  try {
    el?.focus();
  } finally {
    isPages = false;
  }
}

/** While a focus event is handled: the page has set it. */
export const isByPage = (): boolean => isPages;
