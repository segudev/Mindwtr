import { expect, test, type Page } from '@playwright/test';
import { dismissOnboarding, localDateKey, seedAppData } from './seed';

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 438 });
    await dismissOnboarding(page);
    await page.addInitScript(() => Object.assign(window, { __MINDWTR_QA_DESKTOP__: true }));
    await seedAppData(page, {
        tasks: [
            ...['A', 'B', 'C'].map((id) => ({
                id, title: id, projectId: 'studio', status: 'next' as const,
            })),
            { id: 'samples', title: 'Order paint samples', status: 'inbox' },
            {
                id: 'plan',
                title: 'Review kitchen plans',
                status: 'next',
                isFocusedToday: true,
                projectId: 'kitchen',
            },
            { id: 'table', title: 'Measure dining table', status: 'next', startTime: localDateKey(2) },
        ],
        projects: [{ id: 'kitchen', title: 'Kitchen', areaId: 'home' }, { id: 'studio', title: 'Studio tasks' }],
        areas: [{ id: 'home', name: 'Home' }],
    });
    await page.goto('/?view=inbox');
    await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
    await expect(page.locator('[data-task-id=samples]')).toBeVisible();
});

async function seedStudioHeading(page: Page, title: string, archived = false) {
    await page.addInitScript(({ title, archived }) => {
        if (sessionStorage.getItem('studio-heading-seeded')) return;
        const data = JSON.parse(localStorage.getItem('mindwtr-data')!);
        if (archived) data.projects.find((project: { id: string }) => project.id === 'studio').status = 'archived';
        data.sections.push({ id: 'phase', projectId: 'studio', title, order: 0 });
        data.tasks.find((task: { id: string }) => task.id === 'A').sectionId = 'phase';
        localStorage.setItem('mindwtr-data', JSON.stringify(data));
        sessionStorage.setItem('studio-heading-seeded', 'true');
    }, { title, archived });
    await page.reload();
}

test('navigates at native compact width, finds lists and projects and opens sync settings', async ({
    page,
}) => {
    const nav = page.locator('.things-sidebar');
    for (const [view, name] of [
        ['agenda', 'Today'],
        ['calendar', 'Upcoming'],
        ['next', 'Anytime'],
        ['someday', 'Someday'],
        ['history', 'Logbook'],
        ['trash', 'Trash'],
    ]) {
        await nav.locator('[data-view="' + view + '"]').click();
        await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
        if (view === 'agenda') {
            await expect(page.getByText('Review kitchen plans', { exact: true })).toBeVisible();
            await expect(page.locator('[data-task-id="plan"] .things-today-mark')).toBeVisible();
        }
        if (view === 'calendar')
            await expect(page.getByText('Measure dining table', { exact: true })).toBeVisible();
    }
    await page.keyboard.press('Meta+2');
    await page.keyboard.type('kit');
    const find = page.getByRole('search', { name: 'Quick Find' });
    await expect(find).toBeVisible();
    await find.getByRole('button', { name: 'Kitchen', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Kitchen', exact: true })).toBeVisible();
    await nav.getByRole('button', { name: 'Settings', exact: true }).click();
    await nav.getByRole('button', { name: 'Sync…' }).click();
    await expect(page.locator('[data-things-view=settings]')).toBeVisible();
    await expect(page.getByText(/WebDAV/i).first()).toBeVisible();
});

test('captures, edits, schedules and completes a task through the QA controls', async ({ page }) => {
    await page.getByRole('button', { name: 'New To-Do', exact: true }).click();
    const card = page.locator('[data-task-things-card]');
    await card.locator('[data-task-card-title]').fill('Compare tile finishes');
    await card.locator('[data-task-card-notes]').fill('Bring the paint samples.');
    await page.keyboard.press('Meta+Enter');
    const row = page.locator('[data-task-id]').filter({ hasText: 'Compare tile finishes' });
    await expect(row).toBeVisible();
    await row.locator('[data-task-view-toggle]').dblclick();
    await expect(card.locator('[data-task-card-notes]')).toHaveValue('Bring the paint samples.');
    await card.locator('[data-task-card-title]').fill('Compare tile samples');
    await page.keyboard.press('Meta+Enter');
    const edited = page.locator('[data-task-id]').filter({ hasText: 'Compare tile samples' });
    await edited.click();
    await page.getByRole('button', { name: 'When', exact: true }).click();
    await page.locator('[data-things-date-today]').click();
    await page.keyboard.press('Meta+2');
    await expect(edited).toBeVisible();
    await edited.locator('[data-task-complete]').click();
    await expect(edited).toHaveCount(0);
    await page.keyboard.press('Meta+6');
    await expect(edited).toBeVisible();
});

test('creates an area, a project and a heading from the compact sidebar', async ({ page }) => {
    const nav = page.locator('.things-sidebar');
    async function createList(kind: string, title: string) {
        await nav.getByRole('button', { name: 'New List' }).click();
        await nav.getByRole('button', { name: kind }).click();
        const input = nav.getByRole('textbox', { name: kind });
        await input.fill(title);
        await input.press('Enter');
        await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    }
    await createList('New Area', 'Studio');
    await createList('New Project', 'Workshop');
    await page.keyboard.press('Meta+Shift+n');
    const heading = page.getByRole('textbox', { name: 'New Heading' });
    await heading.fill('Furniture');
    await heading.press('Enter');
    await expect(page.getByRole('heading', { name: 'Furniture', exact: true })).toBeVisible();
    await nav.locator('[data-view=inbox]').click();
    const row = page.locator('[data-task-id=samples]');
    await row.click();
    await page.getByRole('button', { name: 'Move', exact: true }).click();
    await page.getByRole('menu').getByRole('button', { name: 'Workshop', exact: true }).click();
    await expect(row).toHaveCount(0);
    await nav.getByRole('button', { name: 'Workshop', exact: true }).click();
    await expect(row).toBeVisible();
});

test('adds tags and reorders checklist items in a new task before saving', async ({ page }) => {
    await page.keyboard.press('Meta+n');
    const card = page.locator('[data-task-things-card]');
    await card.locator('[data-task-card-title]').fill('Compare tile finishes');
    await page.keyboard.press('Meta+Shift+t');
    const tags = card.getByRole('combobox', { name: 'Tags' });
    await expect(card.getByRole('option')).toHaveText([
        'Courses',
        'Personnel',
        'Bureau',
        'Important',
        'En cours',
    ]);
    await tags.fill('samples');
    await tags.press('Enter');
    await expect(card.getByRole('button', { name: 'Remove samples' })).toHaveCount(0);
    await card.getByRole('option', { name: /New tag.*samples/ }).click();
    await expect(card.getByRole('button', { name: 'Remove samples' })).toBeVisible();

    await page.keyboard.press('Meta+Shift+c');
    const items = card.locator('.things-checklist input');
    await items.first().fill('Check the finish');
    await items.first().press('Enter');
    await items.nth(1).fill('Check the size');
    const drag = card.getByRole('button', { name: 'Drag checklist item' }).first();
    await drag.press('Alt+ArrowDown');
    await expect(items.first()).toHaveValue('Check the size');
    const from = (await drag.boundingBox())!;
    const to = (await items.nth(1).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 12 });
    await page.mouse.up();
    await expect(items.first()).toHaveValue('Check the finish');
    await drag.press('Alt+ArrowDown');
    await expect(items.first()).toHaveValue('Check the size');
    await expect(card.getByRole('button', { name: 'Add Item' })).toHaveCount(0);
    await items.nth(1).press('Enter');
    await items.nth(2).fill('Discard this line');
    await items.nth(2).press('Delete');
    await expect(items).toHaveCount(2);
    await items.nth(1).press('Meta+Enter');

    const row = page.locator('[data-task-id]').filter({ hasText: 'Compare tile finishes' });
    await row.locator('[data-task-view-toggle]').dblclick();
    await expect(items.first()).toHaveValue('Check the size');
    await expect(items.nth(1)).toHaveValue('Check the finish');
    await expect(card.getByRole('button', { name: 'Remove samples' })).toBeVisible();
    await page.keyboard.press('Meta+Enter');
    await row.click();
    await page.keyboard.press('Meta+Shift+d');
    await expect(page.locator('[data-things-date-popover=deadline]')).toBeVisible();
    await page.locator('[data-things-date][data-things-date-autofocus]').click();
    await expect(row.locator('.things-row-due')).toHaveText('Today');
    await expect(row.locator('.things-row-due .things-deadline-mark')).toBeVisible();
    const filters = page.getByRole('group', { name: 'Tags' });
    await filters.getByRole('button', { name: 'samples', exact: true }).click();
    await expect(row).toBeVisible();
    await expect(page.locator('[data-task-id=samples]')).toHaveCount(0);
    await filters.getByRole('button', { name: 'All', exact: true }).click();
    await expect(page.locator('[data-task-id=samples]')).toBeVisible();
});

test('drags project headings and persists the order', async ({ page }) => {
    await page.locator('[data-view="project:kitchen"]').click();
    for (const name of ['Preparation', 'Finishes']) {
        await page.getByRole('button', { name: 'New Heading', exact: true }).click();
        const heading = page.getByRole('textbox', { name: 'New Heading' });
        await heading.fill(name);
        await heading.press('Enter');
        await expect(page.getByRole('heading', { name: new RegExp(name) })).toBeVisible();
    }
    const headings = page.locator('[data-heading-id]');
    const preparation = headings.filter({ hasText: 'Preparation' });
    await preparation
        .getByRole('button', { name: 'Reorder Preparation' })
        .dragTo(headings.filter({ hasText: 'Finishes' }));
    await expect(headings.first()).toContainText('Finishes');
    await page.getByRole('button', { name: 'Reorder Preparation' }).press('Alt+ArrowUp');
    await expect(headings.first()).toContainText('Preparation');
    await page.locator('[data-view=inbox]').click();
    await page.locator('[data-view="project:kitchen"]').click();
    await expect(headings.first()).toContainText('Preparation');
    await page.getByRole('button', { name: 'Reorder Finishes' }).click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('button')).toHaveText(['Archive', 'Move…', 'Convert to Project', 'Delete']);
    await menu.getByRole('button', { name: 'Convert to Project' }).click();
    await expect(headings.filter({ hasText: 'Finishes' })).toHaveCount(0);
    await expect(page.locator('.things-sidebar').getByRole('button', { name: 'Finishes', exact: true })).toBeVisible();

});

test('a duplicate project name keeps the heading intact and allows a different move', async ({ page }) => {
    await seedStudioHeading(page, 'Studio tasks');
    await page.locator('[data-view="project:studio"]').click();
    await page.getByRole('button', { name: 'Reorder Studio tasks' }).click();
    const menu = page.getByRole('menu');
    await menu.getByRole('button', { name: 'Convert to Project' }).click();
    await expect(page.locator('[data-toast-host]')).toContainText('Rename the heading first');
    await expect(page.locator('[data-heading-id=phase] [data-task-id=A]')).toBeVisible();
    await menu.getByRole('button', { name: 'Move…' }).click();
    await menu.getByRole('button', { name: 'Kitchen' }).click();
    await expect(page.locator('[data-heading-id=phase]')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => {
        const data = JSON.parse(localStorage.getItem('mindwtr-data')!);
        return data.tasks.find((task: { id: string }) => task.id === 'A').projectId;
    })).toBe('kitchen');
    await page.reload();
    await page.locator('[data-view="project:kitchen"]').click();
    await expect(page.locator('[data-heading-id] [data-task-id=A]')).toBeVisible();
});

test('sidebar drag schedules exactly the selected rows and keeps their project', async ({ page }) => {
    const studio = page.locator('[data-view="project:studio"]');
    const today = page.locator('[data-view=agenda]');
    const row = (id: string) => page.locator('[data-task-id="' + id + '"]');
    await studio.click();
    await row('A').locator('[data-task-view-toggle]').click();
    await row('C').locator('[data-task-view-toggle]').click({ modifiers: ['Shift'] });
    await expect(page.locator('[data-things-selected=true]')).toHaveCount(3);
    await row('B').locator('[data-task-view-toggle]').click({ modifiers: ['ControlOrMeta'] });
    await expect(page.locator('[data-things-selected=true]')).toHaveCount(2);
    await row('C').dragTo(today);
    await today.click();
    await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    await expect(row('C')).toBeVisible();
    await expect(row('A')).toBeVisible();
    await expect(row('B')).toHaveCount(0);
    await studio.click();
    await expect(row('A').locator('.things-today-mark')).toBeVisible();
    await expect(row('C').locator('.things-today-mark')).toBeVisible();

    await row('A').click();
    await row('C').locator('[data-task-view-toggle]').click({ modifiers: ['ControlOrMeta'] });
    const someday = page.locator('[data-view=someday]');
    await row('B').dragTo(someday);
    await someday.click();
    await expect(page.getByRole('heading', { name: 'Someday', exact: true })).toBeVisible();
    await expect(row('B')).toBeVisible();
    await expect(row('A')).toHaveCount(0);
    await expect(row('C')).toHaveCount(0);
});

test('project drops keep the dragged order across headings, empty headings and the unheaded region', async ({ page }) => {
    const studio = page.locator('[data-view="project:studio"]');
    await studio.click();
    for (const name of ['First stage', 'Second stage']) {
        await page.getByRole('button', { name: 'New Heading', exact: true }).click();
        const field = page.getByRole('textbox', { name: 'New Heading' });
        await field.fill(name);
        await field.press('Enter');
        await expect(page.getByRole('heading', { name })).toBeVisible();
    }
    const group = (name: string) => page.locator('[data-heading-id]').filter({ has: page.getByRole('heading', { name }) });
    const first = group('First stage');
    const second = group('Second stage');
    const row = (id: string) => page.locator('[data-task-id="' + id + '"]');
    const titles = (scope: typeof first) => scope.locator('[data-task-view-toggle]');
    await row('B').dragTo(first.getByRole('heading'));
    await expect(titles(first)).toHaveText(['B']);
    await row('A').dragTo(first.locator('[data-task-id=B]'), { targetPosition: { x: 8, y: 2 } });
    await expect(titles(first)).toHaveText(['A', 'B']);
    await row('C').dragTo(first.locator('[data-task-id=B]'), { targetPosition: { x: 8, y: 22 } });
    await expect(titles(first)).toHaveText(['A', 'B', 'C']);

    await row('A').click();
    await row('B').locator('[data-task-view-toggle]').click({ modifiers: ['Shift'] });
    await row('B').dragTo(second.getByRole('heading'));
    await expect(titles(second)).toHaveText(['A', 'B']);
    await expect(titles(first)).toHaveText(['C']);
    const unheaded = page.locator('[data-things-unheaded]');
    await row('C').dragTo(unheaded);
    await expect(titles(unheaded)).toHaveText(['C']);
    const secondId = await second.getAttribute('data-heading-id');
    await expect.poll(() => page.evaluate(() => {
        const { tasks } = JSON.parse(localStorage.getItem('mindwtr-data')!);
        return ['A', 'B', 'C'].map(id => tasks.find((task: { id: string }) => task.id === id)?.sectionId ?? null);
    })).toEqual([secondId, secondId, null]);
    await page.reload();
    await studio.click();
    await expect(titles(unheaded)).toHaveText(['C']);
    await expect(titles(second)).toHaveText(['A', 'B']);
    await expect(titles(first)).toHaveCount(0);
});

test('compact context menu follows the clicked row and keeps multiple selections intact', async ({ page }) => {
    await page.locator('[data-view="project:studio"]').click();
    const row = (id: string) => page.locator('[data-task-id="' + id + '"]');
    const menu = page.getByRole('menu');
    await row('A').click();
    await row('C').locator('[data-task-view-toggle]').click({ modifiers: ['ControlOrMeta'] });
    await row('A').click({ button: 'right' });
    await expect(page.locator('[data-things-selected=true]')).toHaveCount(2);
    await expect(menu.getByRole('menuitem')).toHaveText(['When…', 'Deadline…', 'Move…', 'Delete']);
    await menu.getByText('When…').click();
    await page.locator('[data-things-date-today]').click();
    await expect(page.locator('.things-today-mark')).toHaveCount(2);
    await row('A').click({ button: 'right' });
    await menu.getByText('Delete').click();
    await expect(page.locator('[data-task-id]')).toHaveCount(1);
    await expect(row('B')).toBeVisible();
    await page.locator('[data-toast-host]').getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('[data-task-id]')).toHaveCount(3);
    await row('B').click({ button: 'right' });
    await expect(page.locator('[data-things-selected=true]')).toHaveCount(1);
    await expect(menu.getByRole('menuitem')).toHaveText(['Edit', 'When…', 'Deadline…', 'Move…', 'Duplicate task', 'Delete']);
    await page.keyboard.press('End');
    await expect(menu.getByText('Delete')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(row('B')).toBeFocused();
    await row('B').click({ button: 'right' });
    await menu.getByText('Move…').click();
    await menu.getByText('Kitchen').click();
    await expect(row('B')).toHaveCount(0);
    await expect(row('C')).toBeVisible();
});

test('editor options preserve the draft and keep advanced fields behind an explicit action', async ({ page }) => {
    const row = page.locator('[data-task-id=samples]');
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const title = page.locator('[data-task-card-title]');
    await title.fill('Recheck paint samples');
    const more = page.locator('[data-things-edit-toolbar]').getByRole('button', { name: 'More options' });
    await more.click();
    await expect(page.getByRole('menuitem')).toHaveText(['Duplicate task', 'Copy link', 'Advanced…']);
    await page.keyboard.press('Escape');
    await expect(title).toHaveValue('Recheck paint samples');
    await more.click();
    await page.getByRole('menuitem', { name: 'Advanced…' }).click();
    await expect(row.locator('form')).toBeVisible();
    await expect(row.locator('form')).toContainText('Save');
    await more.click();
    await page.getByRole('menuitem', { name: 'Compact' }).click();
    await expect(title).toHaveValue('Recheck paint samples');
});

test('quick capture keeps help folded and the save action reachable in a small window', async ({ page }) => {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('mindwtr:quick-add')));
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveClass(/things-quick-add/);
    await expect(dialog.locator('details')).not.toHaveAttribute('open', '');
    await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
});

test('opening an archived project stays in the compact layout and protects the finished tasks', async ({ page }) => {
    await seedStudioHeading(page, 'Phase one', true);
    await page.locator('[data-view=history]').click();
    await page.locator('.things-project-link').filter({ hasText: 'Studio tasks' }).click();
    const project = page.locator('[data-things-list=projects]');
    await expect(project.locator('[data-task-id=A]')).toBeVisible();
    await expect(project.locator('[data-heading-id=phase] [data-task-id=A]')).toBeVisible();
    await expect(project.locator('[data-task-id]')).toHaveCount(3);
    await expect(project.locator('[data-task-complete]')).toHaveCount(0);
    await page.keyboard.press('Meta+n');
    await expect(project.locator('[data-task-things-card]')).toHaveCount(0);
    await project.getByRole('button', { name: 'Reactivate' }).click();
    await expect(project.locator('[data-task-id=B] [data-task-complete]')).toBeVisible();
});
