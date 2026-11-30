import { expect, type Page } from '@playwright/test';

export const captureToInbox = async (page: Page, title: string): Promise<void> => {
    await page.locator('[data-main-content]').focus();
    await page.keyboard.press('a');
    const dialog = page.getByRole('dialog');
    const input = dialog.getByPlaceholder('Add Task', { exact: true });
    await expect(input).toBeVisible();
    await input.fill(title);
    await input.press('Enter');
    await expect(dialog).toBeHidden();
};
