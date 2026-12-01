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

test('a preview template opens the unified canvas with its original module reference', async ({ page }) => {
  await page.goto('/app/#/scenarios/templates');
  const template = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Low stock → reorder', exact: true }) });
  await template.getByRole('button', { name: 'Use template' }).click();
  await expect(page.getByRole('heading', { name: 'Runspell Canvas', exact: true })).toBeVisible();
  await page.locator('.studio-workflow-settings > summary').click();
  await expect(page.getByRole('textbox', { name: 'Workflow name' })).toHaveValue('Low stock → reorder');
  await page.getByText('Previous preview workflow · rebuild with supported nodes').click();
  await expect(page.getByText('Schedule → Sheets → Filter → Mail')).toBeVisible();
  await expect(page.locator('#builder')).toHaveCount(0);
  await page.getByRole('link', { name: /Back/ }).click();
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
  await expect(page.getByRole('heading', { name: 'Billing', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add 5,000 · ₹999', exact: true })).toBeVisible();
  await expect(page.locator('#learn-development-cover')).toBeHidden();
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

test('billing remains accessible with consistent INR plan prices and invoice downloads', async ({ page }) => {
  await page.goto('/app/#/billing/plan');
  await expect(page.locator('#learn-development-cover')).toBeHidden();
  const planOptions = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Plan options', exact: true }) });
  for (const [name, price] of [['Free', '₹0'], ['Starter', '₹499'], ['Core', '₹1,499'], ['Scale', '₹3,999']]) {
    const row = planOptions.locator('.settings-row').filter({ has: page.getByText(name, { exact: true }) });
    await expect(row.getByText(price + ' / month', { exact: true })).toBeVisible();
    if (name !== 'Core') {
      await row.getByRole('button', { name: 'View', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText(price + ' per month.', { exact: false })).toBeVisible();
      await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    }
  }
  await expect(page.getByText('Core · ₹1,499 / month', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Payment', exact: true }).click();
  await expect(page.getByText('Billing currency: Indian rupee (INR · ₹)', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Invoices', exact: true }).click();
  const invoices = page.getByRole('table');
  await expect(invoices.getByText('₹1,499.00', { exact: true })).toHaveCount(3);
  await expect(invoices).not.toContainText('€');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    invoices.getByRole('button', { name: 'Download sample' }).first().click(),
  ]);
  const stream = await download.createReadStream();
  expect(stream).not.toBeNull();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks).toString('utf8')).toContain('Amount: ₹1,499.00');
});

test('only Learn routes have a translucent development cover and usable navigation', async ({ page }) => {
  for (const route of ['academy', 'community', 'partners', 'blog', 'usecases']) {
    await page.goto('/app/#/learn/' + route);
    const cover = page.getByRole('region', { name: 'Under Development' });
    await expect(cover).toBeVisible();
    await expect(cover).toHaveCSS('background-color', 'rgba(233, 236, 229, 0.26)');
    await expect(cover).toHaveCSS('backdrop-filter', 'blur(2px)');
    await expect(page.locator('#page h1')).toHaveText('Learn');
    await expect(page.locator('#page')).toHaveAttribute('inert', '');
    await expect(page.locator('.topbar')).toHaveAttribute('inert', '');
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.rail')).not.toHaveAttribute('inert', '');
  }
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(page.locator('.rail')).toHaveClass(/expanded/);
  await page.getByRole('link', { name: 'Billing', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Billing', exact: true })).toBeVisible();
  await expect(page.locator('#learn-development-cover')).toBeHidden();
  await expect(page.locator('#page')).not.toHaveAttribute('inert', '');
  await expect(page.locator('.topbar')).not.toHaveAttribute('inert', '');
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(page.getByText('Good morning, Harshit', { exact: true })).toBeVisible();
});

test('overview text maintains readable contrast when switching themes', async ({ page }) => {
  await page.goto('/app/#/overview');
  const theme = page.getByRole('button', { name: 'Switch theme', exact: true });
  const pairs = [
    ['.overview-hero .limebtn', '.overview-hero .limebtn'],
    ['.overview-hero .people i:first-child', '.overview-hero .people i:first-child'],
    ['.overview-side .usage:not(.lime) .top', '.overview-side .usage:not(.lime)'],
    ['.overview-side .usage:not(.lime) strong', '.overview-side .usage:not(.lime)'],
    ['.overview-side .usage:not(.lime) small', '.overview-side .usage:not(.lime)'],
    ['.overview-side .usage.lime .top', '.overview-side .usage.lime'],
    ['.overview-side .usage.lime strong', '.overview-side .usage.lime'],
    ['.overview-side .usage.lime small', '.overview-side .usage.lime'],
    ['.overview-grid .allowance-value', '.overview-grid .mini-stat:has(.allowance-value)'],
  ];
  const contrast = async (foreground: string, background: string) => page.evaluate(([fg, bg]) => {
    const luminance = (color: string) => {
      const channels = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(c => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    };
    const a = luminance(getComputedStyle(document.querySelector(fg)!).color);
    const b = luminance(getComputedStyle(document.querySelector(bg)!).backgroundColor);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }, [foreground, background]);
  const check = async (entries: string[][]) => {
    for (const [fg, bg] of entries) {
      await expect.poll(() => contrast(fg, bg), { message: fg + ' should meet 4.5:1 text contrast' }).toBeGreaterThanOrEqual(4.5);
    }
  };
  await expect(page.locator('body')).not.toHaveClass(/darkmode/);
  await check(pairs);
  await theme.click();
  await expect(page.locator('body')).toHaveClass(/darkmode/);
  await check([...pairs,
    ['.overview-grid .mini-stat:not(.dark) small', '.overview-grid .mini-stat:not(.dark)'],
    ['.overview-grid .mini-stat.dark small', '.overview-grid .mini-stat.dark'],
    ['.overview-grid .axis', '.overview-grid .ops-card'],
    ['.overview-grid .listrow time', '.overview-grid .list-card'],
    ['.overview-grid .sectiontitle a', '.overview-grid .list-card'],
    ['.overview-grid .daily-limit span', '.overview-grid .daily-limit span'],
    ['.overview-grid .segmented button.active', '.overview-grid .segmented button.active'],
    ['.overview-grid .segmented button:not(.active)', '.overview-grid .segmented'],
  ]);
  await theme.click();
  await expect(page.locator('body')).not.toHaveClass(/darkmode/);
  await check(pairs);
});
