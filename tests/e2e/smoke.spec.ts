import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('../fixtures/synthetic-scan.glb', import.meta.url));

const state = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).planform.store;
    const d = s.doc.value;
    return { walls: d.walls.length, rooms: d.rooms.length, furniture: d.furniture.length, openings: d.openings.length };
  });

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => { throw e; });
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('planform.prefs', JSON.stringify({ viewMode: '2d' })));
  await page.reload();
});

test('loads the start screen and the sample apartment', async ({ page }) => {
  await expect(page.getByText('Drop a 3D scan (.glb) here, or start drawing')).toBeVisible();
  await page.getByText('Load sample apartment').click();
  await expect(page.getByText('Interior', { exact: true }).first()).toBeVisible();
  const s = await state(page);
  expect(s.rooms).toBe(6);
  expect(s.walls).toBeGreaterThan(10);
  await expect(page.locator('.statusbar')).toContainText('77.5 m²');
});

test('draws a wall, undoes and redoes it', async ({ page }) => {
  await page.getByText('Blank plan').click();
  const svg = page.locator('.plan-wrap svg').first();
  await expect(svg).toBeVisible();
  const box = (await svg.boundingBox())!;
  await page.getByRole('button', { name: 'Draw wall (W)' }).click();
  const y = box.y + box.height / 2;
  await page.mouse.click(box.x + box.width * 0.3, y);
  await page.mouse.click(box.x + box.width * 0.6, y);
  await page.keyboard.press('Escape');
  expect((await state(page)).walls).toBe(1);
  await page.keyboard.press('Control+z');
  expect((await state(page)).walls).toBe(0);
  await page.keyboard.press('Control+Shift+z');
  expect((await state(page)).walls).toBe(1);
});

test('exports Planform JSON', async ({ page }) => {
  await page.getByText('Load sample apartment').click();
  await page.getByRole('button', { name: 'Export' }).first().click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Planform JSON' }).click()]);
  expect(dl.suggestedFilename()).toMatch(/\.planform\.json$/);
  const text = await (await dl.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
  const json = JSON.parse(text);
  expect(json.schemaVersion).toBe(1);
  expect(json.units).toBe('m');
  expect(json.rooms.length).toBe(6);
});

test('imports a scan through the worker', async ({ page }) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('Choose a file…').click()]);
  await chooser.setFiles(fixture);
  await expect(page.getByText('Scan imported')).toBeVisible();
  const s = await state(page);
  expect(s.rooms).toBe(2);
  expect(s.walls).toBe(7);
  expect(s.furniture).toBe(4);
});
