import { expect, test } from '@playwright/test';

test('a scenario folder stays selected and list rows open scenarios', async ({ page }) => {
  await page.goto('/app/#/scenarios/folders');
  await page.getByText('Orders', { exact: true }).click();
  await expect(page).toHaveURL(/#\/scenarios\/all\?folder=Orders$/);
  await expect(page.locator('.scenario-card')).toHaveCount(4);

  await page.reload();
  await expect(page.locator('.scenario-card')).toHaveCount(4);
  await page.getByRole('button', { name: 'List', exact: true }).click();
  const table = page.getByRole('table');
  await expect(table.locator('tbody tr')).toHaveCount(4);
  await table.getByRole('link', { name: 'New order → packing slip', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'New order → packing slip', exact: true })).toBeVisible();
});

test('a template opens a named draft with editable steps', async ({ page }) => {
  await page.goto('/app/#/scenarios/templates');
  const template = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Low stock → reorder', exact: true }) });
  await template.getByRole('button', { name: 'Use template' }).click();
  await expect(page.locator('#workflow-name')).toHaveValue('Low stock → reorder');
  await expect(page.locator('#builder [data-action="workflow-edit"]').first()).toBeVisible();
  await page.getByRole('button', { name: /Back/ }).click();
  await expect(page.getByRole('heading', { name: 'Scenarios', exact: true })).toBeVisible();
});

test('global search links to matching dashboard content', async ({ page }) => {
  await page.goto('/app/#/overview');
  await page.getByRole('button', { name: /Search scenarios/ }).click();
  const search = page.getByRole('dialog');
  await expect(search.getByRole('heading', { name: 'Search Runspell' })).toBeVisible();
  await search.getByRole('searchbox').fill('packing slip');
  await search.getByRole('link', { name: 'New order → packing slip', exact: true }).click();
  await expect(search).toBeHidden();
  await expect(page.getByRole('heading', { name: 'New order → packing slip', exact: true })).toBeVisible();

  await page.getByRole('button', { name: /Search scenarios/ }).click();
  await search.getByRole('searchbox').fill('packing slip');
  await search.getByRole('link', { name: 'New order → packing slip', exact: true }).click();
  await expect(search).toBeHidden();
});

test('run history filters rows by their start source', async ({ page }) => {
  await page.goto('/app/#/runs/history');
  const source = page.getByLabel('Started by');
  const rows = page.getByRole('table').locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  const all = await rows.count();
  await source.selectOption({ label: 'Schedules' });
  await expect(source).toHaveValue(/schedule/i);
  await expect.poll(() => rows.count()).toBeLessThan(all);
  const selected = await rows.allTextContents();
  expect(selected.length).toBeGreaterThan(0);
  expect(selected.every(row => row.includes('Schedule'))).toBe(true);
  await source.selectOption({ label: 'Any start' });
  await expect(rows).toHaveCount(all);
});

test('workspace, notifications, and scenario controls open their own menus', async ({ page }) => {
  await page.goto('/app/#/scenarios');
  await page.getByRole('button', { name: /Tallow & Fern/ }).click();
  await expect(page.getByRole('button', { name: 'Workspace settings' })).toBeVisible();
  await page.getByRole('button', { name: 'Notifications' }).click();
  await expect(page.getByRole('button', { name: 'Workspace settings' })).toBeHidden();
  await page.getByRole('button', { name: 'Mark all read' }).click();
  await expect(page.getByText('All caught up')).toBeVisible();

  await page.getByRole('button', { name: 'More for New order → packing slip' }).click();
  await page.getByRole('button', { name: 'Scenario details' }).click();
  await expect(page.getByRole('heading', { name: 'New order → packing slip', exact: true })).toBeVisible();
});

test('overview forecast actions align and open distinct destinations', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app/#/overview');
  await expect(page.getByText('Good morning, Harshit', { exact: true })).toBeVisible();
  const add = page.getByRole('button', { name: 'Add 5,000 · ₹999', exact: true });
  const plans = page.getByRole('button', { name: 'Plans →', exact: true });
  await expect(add).toBeVisible();
  await expect(plans).toBeVisible();
  await expect.poll(async () => {
    const first = await add.boundingBox();
    const second = await plans.boundingBox();
    return !!first && !!second && Math.abs(first.y - second.y) < 1 && Math.abs(first.height - second.height) < 1;
  }).toBe(true);
  await add.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Extra operations' })).toBeVisible();
  await expect(dialog.getByText('5,000 additional operations · ₹999 (sample price).')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();
  await plans.click();
  await expect(page).toHaveURL(/#\/billing\/plan$/);
  await expect(page.getByRole('heading', { name: 'Under Development', exact: true })).toBeVisible();
  await expect(page.locator('#page')).toHaveAttribute('inert', '');
  await expect(page.locator('#page')).toContainText('Add 5,000 · ₹999');
});

test('overview usage cards lift on hover and respect reduced motion', async ({ page }) => {
  await page.goto('/app/#/overview');
  await page.mouse.move(1, 1);
  const cards = page.locator('.overview-side .usage');
  await expect(cards).toHaveCount(2);
  for (const card of await cards.all()) {
    await expect(card).toHaveCSS('transform', 'none');
    await card.hover();
    await expect(card).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, -5)');
    await page.mouse.move(1, 1);
    await expect(card).toHaveCSS('transform', 'none');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await cards.first().hover();
  await expect(cards.first()).toHaveCSS('transform', 'none');
});

test('all billing routes display the development cover while preserving INR preview content', async ({ page }) => {
  for (const route of ['plan', 'payment', 'invoices']) {
    await page.goto('/app/#/billing/' + route);
    const cover = page.getByRole('region', { name: 'Under Development' });
    await expect(cover).toBeVisible();
    await expect(cover.getByRole('heading', { name: 'Under Development' })).toBeVisible();
    await expect(page.locator('#page')).toHaveAttribute('inert', '');
    await expect(page.locator('.topbar')).toHaveAttribute('inert', '');
    await expect(page.locator('#page')).not.toContainText('€');
    if (route === 'plan') {
      const plans = page.locator('.card').filter({ hasText: 'Plan options' });
      for (const price of ['₹0', '₹499', '₹1,499', '₹3,999']) {
        await expect(plans).toContainText(price + ' / month');
      }
      await expect(page.locator('#page')).toContainText('Core · ₹1,499 / month');
    } else if (route === 'payment') {
      await expect(page.locator('#page')).toContainText('Billing currency: Indian rupee (INR · ₹)');
    } else {
      await expect(page.locator('table tbody tr').filter({ hasText: '₹1,499.00' })).toHaveCount(3);
    }
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.rail')).not.toHaveAttribute('inert', '');
  }
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(page.locator('.rail')).toHaveClass(/expanded/);
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(page).toHaveURL(/#\/overview$/);
  await expect(page.locator('#billing-development-cover')).toBeHidden();
  await expect(page.locator('#page')).not.toHaveAttribute('inert', '');
  await expect(page.locator('.topbar')).not.toHaveAttribute('inert', '');
  await expect(page.getByText('Good morning, Harshit', { exact: true })).toBeVisible();
});
