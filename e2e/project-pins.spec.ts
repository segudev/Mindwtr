import { expect, test } from '@playwright/test';
import { dismissOnboarding } from './seed';

test('a project can be pinned to the sidebar and given a custom icon and color', async ({ page }) => {
    await dismissOnboarding(page);
    await page.addInitScript(() => {
        if (localStorage.getItem('mindwtr-data')) return;
        const stamp = '2026-10-01T12:00:00.000Z';
        const base = { createdAt: stamp, updatedAt: stamp };
        localStorage.setItem('mindwtr-data', JSON.stringify({
            tasks: [], sections: [], people: [], settings: { language: 'en' },
            areas: [{ ...base, id: 'home', name: 'Home', color: '#10b981' }],
            projects: [{ ...base, id: 'trip', title: 'Trip to Japan', status: 'active', areaId: 'home', color: '#10b981', order: 0, tagIds: [] }],
        }));
    });
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('mindwtr-data')!));
    await page.goto('/?view=projects');
    const row = page.locator('[data-project-navigation-item][data-project-id="trip"]');
    const pinned = page.locator('[data-sidebar-pinned-project="trip"]');
    await expect(pinned).toHaveCount(0);

    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Pin to sidebar' }).click();
    await expect(pinned).toBeVisible();
    await expect.poll(async () => (await saved()).settings.appearance?.pinnedProjectIds).toEqual(['trip']);

    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Icon and color…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Project icon' });
    await dialog.getByRole('button', { name: 'Plane', exact: true }).click();
    await dialog.getByRole('button', { name: '#f43f5e', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await saved()).settings.appearance?.projectIcons).toEqual({ trip: 'plane' });
    await expect.poll(async () => (await saved()).projects[0].colorOverride).toBe('#f43f5e');
    await expect(pinned.locator('[data-project-icon="plane"]')).toHaveCSS('color', 'rgb(244, 63, 94)');

    await page.goto('/?view=inbox');
    await pinned.click();
    await expect(row).toHaveAttribute('aria-pressed', 'true');

    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Unpin from sidebar' }).click();
    await expect(pinned).toHaveCount(0);
});
