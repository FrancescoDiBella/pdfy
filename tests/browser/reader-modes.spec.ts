import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { PDFDocument, StandardFonts } from 'pdf-lib';

async function multiPagePDF(pageCount = 4) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < pageCount; index++) {
    const page = doc.addPage([400, 520]);
    page.drawText(`Chapter ${index + 1}`, { x: 40, y: 460, size: 22, font });
    page.drawText(`Readable body copy for page ${index + 1}.`, { x: 40, y: 420, size: 12, font });
  }
  return { name: 'reader-modes-sample.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
}

async function dismissOfflineNotice(page: Page) {
  const notice = page.getByRole('alert').filter({ hasText: 'PDFy is ready for offline use.' });
  await expect(notice).toBeVisible({ timeout: 30000 });
  await notice.getByRole('button', { name: 'Close' }).click();
}

async function expectAccessible(page: Page) {
  await page.evaluate(async () => {
    const timed = document.getAnimations().filter(animation => animation.timeline === document.timeline);
    await Promise.all(timed.map(animation => animation.finished.catch(() => {})));
  });
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .exclude('.MuiSnackbar-root')
    .analyze();
  expect(results.violations).toEqual([]);
}

test('Read supports scroll-driven progress bar, two-page spread layout, and fullscreen focus mode', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto('/');
  await dismissOfflineNotice(page);

  await page.getByLabel('PDF to read').setInputFiles(await multiPagePDF(4));
  const pagesRegion = page.getByRole('region', { name: 'PDF pages', exact: true });
  await expect(pagesRegion.locator('.react-pdf__Page__canvas')).toHaveCount(4);

  const progressBar = page.getByTestId('reader-progress-bar');
  await expect(progressBar).toHaveAttribute('aria-hidden', 'true');
  await expect(pagesRegion).toHaveAttribute('data-layout-mode', 'single');

  // Enable two-page spread: page 1 solo cover, pages 2 and 3 side by side.
  const spreadToggle = page.getByRole('button', { name: 'Two-page spread', exact: true });
  await spreadToggle.click();
  await expect(spreadToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(pagesRegion).toHaveAttribute('data-layout-mode', 'spread');

  const page2Box = await page.locator('#viewer-page-2').boundingBox();
  const page3Box = await page.locator('#viewer-page-3').boundingBox();
  expect(page2Box).not.toBeNull();
  expect(page3Box).not.toBeNull();
  expect(Math.abs(page2Box!.y - page3Box!.y)).toBeLessThan(8);
  expect(page3Box!.x).toBeGreaterThan(page2Box!.x + page2Box!.width - 2);

  // Enter focus reading mode and verify floating Liquid Glass controls & Escape exit.
  const focusToggle = page.getByRole('button', { name: 'Focus reading mode', exact: true });
  await focusToggle.click();
  const focusControls = page.getByRole('toolbar', { name: 'Focus reading controls', exact: true });
  await expect(focusControls).toBeVisible();
  await expect(focusControls).toContainText('Page 1 / 4');

  await expectAccessible(page);

  await page.keyboard.press('Escape');
  await expect(focusControls).toHaveCount(0);
  await expect(focusToggle).toBeFocused();

  // Re-enter focus mode and exit via explicit button.
  await focusToggle.click();
  await expect(focusControls).toBeVisible();
  await focusControls.getByRole('button', { name: 'Exit focus', exact: true }).click();
  await expect(focusControls).toHaveCount(0);

  // Resizing to a narrow phone collapses two-page spread cleanly without overflow.
  await page.setViewportSize({ width: 320, height: 740 });
  await expect(pagesRegion).toHaveAttribute('data-layout-mode', 'single');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [320, 1280]) {
    test(`reader spread and focus controls stay accessible at ${width}px in ${colorScheme} mode`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.goto('/');
      await dismissOfflineNotice(page);

      await page.getByLabel('PDF to read').setInputFiles(await multiPagePDF(3));
      await expect(page.locator('.react-pdf__Page__canvas')).toHaveCount(3);

      if (width >= 1000) {
        await page.getByRole('button', { name: 'Two-page spread', exact: true }).click();
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await expectAccessible(page);

      await page.getByRole('button', { name: 'Focus reading mode', exact: true }).click();
      await expect(page.getByRole('toolbar', { name: 'Focus reading controls', exact: true })).toBeVisible();
      await expectAccessible(page);
      await page.getByRole('button', { name: 'Exit focus', exact: true }).click();
    });
  }
}

test('Read tracks active page on scroll and supports Prev/Next and direct page jump controls', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto('/');
  await dismissOfflineNotice(page);

  await page.getByLabel('PDF to read').setInputFiles(await multiPagePDF(5));
  const pagesRegion = page.getByRole('region', { name: 'PDF pages', exact: true });
  await expect(pagesRegion.locator('.react-pdf__Page__canvas')).toHaveCount(5);

  const prevBtn = page.getByRole('button', { name: 'Previous page', exact: true });
  const nextBtn = page.getByRole('button', { name: 'Next page', exact: true });
  const pageInput = page.getByRole('textbox', { name: 'Current page', exact: true });

  await expect(prevBtn).toBeDisabled();
  await expect(nextBtn).toBeEnabled();
  await expect(pageInput).toHaveValue('1');

  // Open thumbnails sidebar and verify aria-current tracks active page
  await page.getByRole('button', { name: 'Page thumbnails', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Go to page 1', exact: true })).toHaveAttribute('aria-current', 'page');

  // Scroll down inside the PDF pages region so page 3 is the most visible page
  await pagesRegion.evaluate(el => {
    const p3 = document.getElementById('viewer-page-3');
    if (!p3) throw new Error('Page 3 missing');
    const delta = p3.getBoundingClientRect().top - el.getBoundingClientRect().top;
    el.scrollTop += delta;
  });
  await expect(pageInput).toHaveValue('3');
  await expect(page.getByRole('button', { name: 'Go to page 3', exact: true })).toHaveAttribute('aria-current', 'page');

  // Focus Current page without editing, scroll to page 2, then blur: must stay on page 2
  await pageInput.focus();
  await pagesRegion.evaluate(el => {
    const p2 = document.getElementById('viewer-page-2');
    if (!p2) throw new Error('Page 2 missing');
    el.scrollTop += p2.getBoundingClientRect().top - el.getBoundingClientRect().top;
  });
  await expect(pageInput).toHaveValue('2');
  await pageInput.blur();
  await expect(pageInput).toHaveValue('2');

  // Typing an unsubmitted edit then clicking Next page advances from active page (2 -> 3), not from stale edit
  await pageInput.fill('5');
  await nextBtn.click();
  await expect(pageInput).toHaveValue('3');

  // Next / Previous page buttons update active page and scroll viewport
  await nextBtn.click();
  await expect(pageInput).toHaveValue('4');
  await expect.poll(async () => page.evaluate(() => {
    const vp = document.querySelector('[aria-label="PDF pages"]');
    const p4 = document.getElementById('viewer-page-4');
    return vp && p4 ? Math.abs(p4.getBoundingClientRect().top - vp.getBoundingClientRect().top) : 999;
  })).toBeLessThan(40);

  // Reaching page 5 via focused Next button preserves focus inside Page navigation
  await nextBtn.focus();
  await nextBtn.click();
  await expect(pageInput).toHaveValue('5');
  await expect(nextBtn).toBeDisabled();
  await expect(prevBtn).toBeFocused();

  await prevBtn.click();
  await expect(pageInput).toHaveValue('4');

  // Direct page jump with Enter, immediate follow-up typing while focused, clamping, and Escape revert
  await pageInput.fill('99');
  await pageInput.press('Enter');
  await expect(pageInput).toHaveValue('5');
  await expect(nextBtn).toBeDisabled();

  await pageInput.fill('2');
  await expect(pageInput).toHaveValue('2');
  await pageInput.press('Enter');
  await expect(pageInput).toHaveValue('2');
  await expect.poll(async () => page.evaluate(() => {
    const vp = document.querySelector('[aria-label="PDF pages"]');
    const p2 = document.getElementById('viewer-page-2');
    return vp && p2 ? Math.abs(p2.getBoundingClientRect().top - vp.getBoundingClientRect().top) : 999;
  })).toBeLessThan(40);

  await pageInput.fill('invalid');
  await pageInput.press('Escape');
  await expect(pageInput).toHaveValue('2');

  await expectAccessible(page);

  await page.setViewportSize({ width: 320, height: 740 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await expectAccessible(page);

  // Single-page PDF hides Page navigation group
  await page.getByLabel('PDF to read').setInputFiles(await multiPagePDF(1));
  await expect(pagesRegion.locator('.react-pdf__Page__canvas')).toHaveCount(1);
  await expect(page.getByRole('group', { name: 'Page navigation', exact: true })).toHaveCount(0);
});

test('Read virtualizes far off-screen pages in multi-page PDFs while keeping direct page jump responsive', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto('/');
  await dismissOfflineNotice(page);

  await page.getByLabel('PDF to read').setInputFiles(await multiPagePDF(24));
  const pagesRegion = page.getByRole('region', { name: 'PDF pages', exact: true });
  await expect(page.locator('#viewer-page-1 .react-pdf__Page__canvas')).toBeVisible();

  const initialCanvasCount = await pagesRegion.locator('.react-pdf__Page__canvas').count();
  expect(initialCanvasCount).toBeLessThan(12);

  const pageInput = page.getByRole('textbox', { name: 'Current page', exact: true });
  await pageInput.fill('20');
  await pageInput.press('Enter');
  await expect(pageInput).toHaveValue('20');
  await expect(page.locator('#viewer-page-20 .react-pdf__Page__canvas')).toBeVisible();

  const jumpedCanvasCount = await pagesRegion.locator('.react-pdf__Page__canvas').count();
  expect(jumpedCanvasCount).toBeLessThan(12);

  await page.getByRole('button', { name: 'Page thumbnails', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Go to page 20', exact: true })).toHaveAttribute('aria-current', 'page');
  const thumbCanvasCount = await page.locator('.reader-thumbnails .react-pdf__Page__canvas').count();
  expect(thumbCanvasCount).toBeLessThan(16);
});
