import type { Locator, Page } from '@playwright/test';

// The shell renders both navigations and shows one of them: the sidebar from
// 1024 px, the top bar menu and the tab bar below.

/** Opens the menu that holds Sign out: the account menu or, on mobile, the top bar menu. */
export async function openAccountMenu(page: Page, isMobile: boolean): Promise<void> {
  await page.getByTestId(isMobile ? 'mobile-menu' : 'user-menu').click();
}

/** The due badge of the navigation that is shown. */
export function dueBadge(page: Page): Locator {
  return page.getByTestId('nav-due').filter({ visible: true });
}

/** The "New cards today" card that is shown. On mobile the top bar menu must be open. */
export function newCardsToday(page: Page): Locator {
  return page.getByTestId('new-cards-today').filter({ visible: true });
}
