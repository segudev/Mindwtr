import { expect, test } from '@playwright/test';
import { dismissOnboarding, seedAppData, seedTheme } from './seed';

test('settings select opens the same styled menu for pointer and keyboard', async ({ page }) => {
    await dismissOnboarding(page);
    await seedTheme(page, 'light');
    await seedAppData(page, { settings: { theme: 'light' } });
    await page.goto('/?view=settings');

    const trigger = page.getByRole('combobox', { name: 'Appearance', exact: true });
    const menu = page.locator('.desktop-select-menu');

    await trigger.click();
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('option', { name: 'Light', exact: true })).toHaveAttribute('aria-selected', 'true');
    await menu.getByRole('option', { name: 'Dark', exact: true }).click();
    await expect(trigger).toHaveValue('dark');
    await expect(menu).toHaveCount(0);

    await trigger.press('Enter');
    await expect(menu).toBeVisible();
    await trigger.press('Home');
    await trigger.press('Enter');
    await expect(trigger).toHaveValue('system');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.press('Space');
    await expect(menu).toBeVisible();
    await trigger.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toHaveValue('system');
});
