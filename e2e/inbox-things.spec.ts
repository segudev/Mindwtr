import { expect, test } from '@playwright/test';
import { dismissOnboarding, seedAppData } from './seed';

test('the Inbox header stays minimal and filters by area pills', async ({ page }) => {
    await dismissOnboarding(page);
    await seedAppData(page, {
        areas: [{ id: 'home', name: 'Home' }],
        tasks: [
            { id: 'home-task', title: 'Fix the shelf', status: 'inbox', areaId: 'home' },
            { id: 'loose-task', title: 'Call the bank', status: 'inbox' },
        ],
        settings: { language: 'en' },
    });
    await page.goto('/?view=inbox');
    const main = page.locator('[data-main-content]');
    await expect(main.getByRole('button', { name: 'Process Inbox (2)', exact: true })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Mind Sweep', exact: true })).toBeVisible();
    await expect(main.getByRole('combobox', { name: 'Add Task', exact: true })).toHaveCount(0);
    await expect(main.getByRole('combobox', { name: 'Group', exact: true })).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Select', exact: true })).toHaveCount(0);

    await main.getByRole('radio', { name: 'Home', exact: true }).click();
    await expect(page.locator('[data-task-id="home-task"]')).toBeVisible();
    await expect(page.locator('[data-task-id="loose-task"]')).toHaveCount(0);
    await main.getByRole('radio', { name: 'All', exact: true }).click();
    await expect(page.locator('[data-task-id="loose-task"]')).toBeVisible();

    await main.getByRole('radio', { name: 'Oldest', exact: true }).click();
    await expect(main.getByRole('radio', { name: 'Oldest', exact: true })).toHaveAttribute('aria-checked', 'true');
    await expect(main.getByRole('radio', { name: 'Newest', exact: true })).toHaveAttribute('aria-checked', 'false');
});

test('typing @ in the task card offers recent contexts and Enter applies one', async ({ page }) => {
    await dismissOnboarding(page);
    await seedAppData(page, {
        tasks: [
            { id: 'tagged', title: 'Old tagged', status: 'next', contexts: ['@reading'] },
            { id: 'target', title: 'Read chapter four', status: 'inbox' },
        ],
        settings: { language: 'en', gtd: { taskEditor: { presentation: 'card' } } },
    });
    await page.goto('/?view=inbox');
    await page.locator('[data-task-id="target"]').getByText('Read chapter four').dblclick();
    const title = page.locator('[data-task-card-title]');
    await expect(title).toBeFocused();
    await title.press('End');
    await title.pressSequentially(' @rea');
    const option = page.getByRole('option', { name: '@reading', exact: true });
    await expect(option).toBeVisible();
    await title.press('Enter');
    await expect(title).toHaveValue('Read chapter four');
    await title.press('Escape');
    await expect.poll(() => page.evaluate(() => {
        const data = JSON.parse(localStorage.getItem('mindwtr-data') ?? '{}');
        return data.tasks?.find((task: { id: string }) => task.id === 'target')?.contexts;
    })).toEqual(['@reading']);
});
