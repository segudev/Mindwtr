import { expect, test } from '@playwright/test';
import { dismissOnboarding, seedAppData } from './seed';

const readTask = (page: import('@playwright/test').Page, id: string) => page.evaluate((taskId) => {
    const data = JSON.parse(localStorage.getItem('mindwtr-data') ?? '{}');
    return data.tasks?.find((task: { id: string }) => task.id === taskId);
}, id);

test.beforeEach(async ({ page }) => {
    await dismissOnboarding(page);
    await seedAppData(page, {
        tasks: [
            { id: 'card-a', title: 'Appeler le plombier', status: 'inbox' },
            { id: 'card-b', title: 'Acheter du pain', status: 'inbox' },
        ],
        settings: { gtd: { taskEditor: { presentation: 'card' } } },
    });
    await page.goto('/?view=inbox');
});

test('double-click opens the task in place and Escape saves title and notes', async ({ page }) => {
    await page.getByText('Acheter du pain', { exact: true }).dblclick();
    const card = page.locator('[data-task-things-card]');
    await expect(card).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const title = card.locator('[data-task-card-title]');
    await expect(title).toBeFocused();
    await title.fill('Acheter du pain complet');
    await title.press('Enter');
    await expect(card.locator('[data-task-card-notes]')).toBeFocused();
    await page.keyboard.type('Chez le boulanger du coin');
    await page.keyboard.press('Escape');

    await expect(card).toHaveCount(0);
    await expect.poll(async () => (await readTask(page, 'card-b'))?.description).toBe('Chez le boulanger du coin');
    expect((await readTask(page, 'card-b')).title).toBe('Acheter du pain complet');
});

test('the card footer reveals tags and the full editor stays one click away', async ({ page }) => {
    await page.getByText('Acheter du pain', { exact: true }).dblclick();
    const card = page.locator('[data-task-things-card]');
    await card.locator('[data-task-card-add="tags"]').click();
    await expect(card.locator('[data-task-card-field="tags"]')).toBeVisible();
    await card.locator('[data-task-card-full-editor]').click();
    await expect(page.getByRole('dialog')).toBeVisible();
});

test('a completed task lingers with a checked box, then leaves the list', async ({ page }) => {
    const row = page.locator('[data-task-id="card-a"]');
    await row.locator('[data-task-complete]').click();
    await expect(row.locator('[data-things-checkbox="checked"]')).toBeVisible();
    await page.waitForTimeout(600);
    await expect(row).toBeVisible();
    await expect(row).toHaveCount(0, { timeout: 4000 });
    await expect.poll(async () => (await readTask(page, 'card-a'))?.status).toBe('done');
});
