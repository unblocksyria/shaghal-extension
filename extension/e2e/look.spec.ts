import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { stubFor, TEST_PAGE_ORIGIN } from './stubs';

/** Checks of the drawn panel that jsdom cannot make: the stylesheet's cascade, hover and alignment. */

async function show(page: Page, panel: Page, language: 'en' | 'ar' | 'ku' = 'en'): Promise<void> {
  // The width a side panel opens at.
  await panel.setViewportSize({ width: 360, height: 800 });
  await panel.evaluate((value) => chrome.storage.local.set({ language: value, firstRunSeen: true }), language);
  await panel.reload();
  // Measured at rest: a card still rising in is a pixel off where it lands.
  await panel.addStyleTag({ content: '* { animation: none !important; transition: none !important; }' });
  await page.goto(`${TEST_PAGE_ORIGIN}/`);
  await page.bringToFront();
  await expect(panel.getByRole('heading', { name: 'Netflix' })).toBeVisible({ timeout: 15_000 });
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('Not drawn');
  return found;
}

const background = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).backgroundColor);

test('a button lights up under the pointer, but not while it is disabled', async ({ page, panel }) => {
  await show(page, panel);
  const report = panel.getByRole('button', { name: 'Report what works' });
  const rest = await background(report);
  await report.hover();
  expect(await background(report)).not.toBe(rest);
  // Disabled under the pointer, it settles at once rather than staying lit.
  await report.evaluate((element: HTMLButtonElement) => (element.disabled = true));
  expect(await background(report)).toBe(rest);
});

test('the logo and Settings line up with the edges of the card', async ({ page, panel }) => {
  await show(page, panel);
  const card = await box(panel.locator('main section').first());
  const logo = await box(panel.locator('header svg g').first());
  const settings = await box(panel.getByRole('button', { name: 'Settings' }));
  expect(Math.abs(logo.x - card.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(settings.x + settings.width - (card.x + card.width))).toBeLessThanOrEqual(1);
});

test('a long vote label wraps at the narrowest width without breaking the count', async ({ page, panel }) => {
  await show(page, panel, 'ku');
  await panel.setViewportSize({ width: 320, height: 800 });
  const count = panel.locator('main button[aria-pressed] > span').last();
  // One 16px line and its padding.
  expect((await box(count)).height).toBe(20);
});

test('a form keeps one gap around its callout, and its screenshot buttons on one row', async ({ page, panel }) => {
  await show(page, panel);
  await panel.getByRole('button', { name: 'Suggest correction' }).click();
  const callout = panel.locator('.us-callout');
  const above = await box(panel.locator('h1 + p'));
  const drawn = await box(callout);
  expect(Math.round(drawn.y - (above.y + above.height))).toBe(20);
  const add = await box(panel.getByRole('button', { name: 'Add screenshot' }));
  const upload = await box(panel.locator('button', { hasText: 'Upload images' }));
  expect(upload.y).toBe(add.y);
});

test('a refused email is explained in the danger colour', async ({ page, panel }) => {
  await show(page, panel);
  await panel.getByRole('button', { name: 'Settings' }).click();
  await panel.getByRole('textbox', { name: 'Your email' }).fill('nobody');
  await panel.getByRole('button', { name: 'Save email' }).click();
  const alert = panel.getByRole('alert');
  const danger = await alert.evaluate((element) => {
    const probe = document.createElement('i');
    probe.style.color = 'var(--us-danger)';
    element.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  await expect(alert).toHaveCSS('color', danger);
});

test('an Arabic placeholder reads from the right, and typed Latin keeps its own direction', async ({ page, panel }) => {
  await show(page, panel, 'ar');
  await panel.getByRole('button', { name: 'أبلغ عمّا يعمل' }).click();
  await panel.locator('.us-chip').first().click();
  await panel.getByRole('radiogroup').first().getByRole('radio').first().click();
  const note = panel.locator('textarea').first();
  await expect(note).toHaveCSS('direction', 'rtl');
  await note.fill('Not available in your region');
  await expect(note).toHaveCSS('direction', 'ltr');
});

const ENGLISH = {
  vote: 'I need this',
  test: 'Test it from Syria',
  report: 'Report what works',
  abroad: 'Tests only count from a Syrian connection.',
};
const ARABIC = {
  vote: 'أحتاج إلى هذه الخدمة',
  test: 'افحصها من سوريا',
  report: 'أبلغ عمّا يعمل',
  abroad: 'لا تُحتسب الفحوص إلا من اتصال سوري.',
};

// Longer text and a narrower panel both change how tall the notices are.
for (const { name, language, width, text } of [
  { name: 'English', language: 'en', width: 360, text: ENGLISH },
  { name: 'Arabic', language: 'ar', width: 360, text: ARABIC },
  { name: 'English at 320px', language: 'en', width: 320, text: ENGLISH },
] as const) {
  test(`the fresh-check notice arrives without moving the vote and report buttons, ${name}`, async ({
    page,
    panel,
  }) => {
    const stubbed = (method: string, path: string) =>
      (JSON.parse(stubFor(method, path)?.body ?? '') as { data: Record<string, unknown> }).data;
    const match = stubbed('POST', '/services/match');
    const service = { ...(match.service as Record<string, unknown>), needsRetesting: true };
    const checked = '2026-02-10T09:00:00.000Z';
    const payment = { slug: 'payment', name: 'Payment', level: 'failing', description: null };
    const record = {
      ...stubbed('GET', '/services/netflix'),
      needsRetesting: true,
      functionalities: [{ ...payment, changedAt: checked, lastObservedAt: checked }],
    };
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.context().route(
      (url) => url.pathname === '/services/match',
      (route) => route.fulfill({ json: { data: { ...match, service } } }),
    );
    await page.context().route(
      (url) => url.pathname === '/services/netflix',
      async (route) => {
        await held;
        await route.fulfill({ json: { data: record } });
      },
    );

    await show(page, panel, language);
    await panel.setViewportSize({ width, height: 800 });
    const vote = panel.getByRole('button', { name: text.vote });
    const report = panel.getByRole('button', { name: text.report });
    const notice = panel.getByRole('note');
    await expect(notice).toHaveCount(0);
    const before = [await box(vote), await box(report)];

    release();
    await expect(notice).toContainText('Payment');
    expect([await box(vote), await box(report)]).toEqual(before);
  });

  test(`the Syrian-connection notice arrives without moving or swapping the buttons, ${name}`, async ({
    page,
    panel,
  }) => {
    const match = (JSON.parse(stubFor('POST', '/services/match')?.body ?? '') as { data: Record<string, unknown> })
      .data;
    // Untested, so the button asks for a test until the card learns that one can't count from here.
    const service = { ...(match.service as Record<string, unknown>), availability: 'unknown' };
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.context().route(
      (url) => url.pathname === '/services/match',
      (route) => route.fulfill({ json: { data: { ...match, service } } }),
    );
    await page.context().route(
      (url) => url.pathname === '/cdn-cgi/trace',
      async (route) => {
        await held;
        await route.fulfill({ contentType: 'text/plain', body: 'loc=DE\n' });
      },
    );

    await show(page, panel, language);
    await panel.setViewportSize({ width, height: 800 });
    const vote = panel.getByRole('button', { name: text.vote });
    const report = panel.getByRole('button', { name: new RegExp(`${text.test}|${text.report}`) });
    const notice = panel.getByText(text.abroad);
    await expect(notice).toHaveCount(0);
    const before = [await box(vote), await box(report)];

    release();
    await expect(notice).toBeVisible();
    await expect(report).toHaveText(text.report);
    expect([await box(vote), await box(report)]).toEqual(before);
  });
}
