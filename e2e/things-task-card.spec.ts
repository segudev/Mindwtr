import { expect, test } from '@playwright/test';
import { dismissOnboarding, localDateKey, seedAppData } from './seed';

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
            { id: 'card-c', title: 'Préparer la réunion', status: 'inbox', dueDate: localDateKey(3) },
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

test('the When and Deadline popovers set dates from a mini calendar', async ({ page }) => {
    await page.getByText('Acheter du pain', { exact: true }).dblclick();
    const card = page.locator('[data-task-things-card]');

    await card.locator('[data-task-card-add="startTime"]').click();
    const when = page.locator('[data-things-date-popover="when"]');
    await expect(when).toBeVisible();
    await when.locator('[data-things-date-today]').click();
    await expect(when).toHaveCount(0);
    await expect(card.locator('[data-task-card-when]')).toBeVisible();

    await card.locator('[data-task-card-add="dueDate"]').click();
    const deadline = page.locator('[data-things-date-popover="deadline"]');
    const target = deadline.locator('[data-things-date]').nth(5);
    const dateKey = await target.getAttribute('data-things-date');
    await target.click();
    await expect(card.locator('[data-task-card-deadline]')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await expect.poll(async () => (await readTask(page, 'card-b'))?.dueDate?.slice(0, 10)).toBe(dateKey);
    expect((await readTask(page, 'card-b')).startTime).toBeTruthy();
});

test('the date picker includes the last Sunday on each page', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 10, 30, 12));
    await page.getByText('Acheter du pain', { exact: true }).dblclick();
    const card = page.locator('[data-task-things-card]');
    await card.locator('[data-task-card-add="dueDate"]').click();

    const deadline = page.locator('[data-things-date-popover="deadline"]');
    const dates = deadline.locator('[data-things-date]');
    await expect(dates.last()).toHaveAttribute('data-things-date', '2026-12-27');
    await deadline.getByRole('button', { name: 'Next month' }).click();
    await expect(dates.first()).toHaveAttribute('data-things-date', '2026-12-28');
    await deadline.getByRole('button', { name: 'Previous month' }).click();
    await dates.last().click();
    await page.keyboard.press('Escape');

    await expect.poll(async () => (await readTask(page, 'card-b'))?.dueDate?.slice(0, 10)).toBe('2026-12-27');
});

test('a task row shows its deadline as a flag and a relative distance', async ({ page }) => {
    const deadline = page.locator('[data-task-id="card-c"] [data-task-row-deadline]');
    await expect(deadline).toBeVisible();
    await expect(deadline).toHaveText(/3/);
    await expect(page.locator('[data-task-id="card-a"] [data-task-row-deadline]')).toHaveCount(0);
});
