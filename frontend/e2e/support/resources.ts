import { expect, type Locator, type Page } from '@playwright/test';

/**
 * "Připojené zdroje": make sure a section of the task detail is expanded. Empty sections start collapsed and sections with resources expand
 * themselves as soon as their count is known, so wait for the count first (clicking earlier would collapse a section that is about to open).
 */
export async function openResource(scope: Page | Locator, key: 'attachments' | 'drive' | 'gmail' | 'calendar') {
  const toggle = scope.getByTestId(`resources-toggle-${key}`);
  await toggle.waitFor({ state: 'visible' });
  await expect(scope.getByTestId(`resources-count-${key}`)).not.toHaveText('…');
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}
