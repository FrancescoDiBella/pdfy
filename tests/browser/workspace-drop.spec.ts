import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { PDFDocument } from 'pdf-lib';

async function pdfBytes(pageCount = 1) {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) pdf.addPage([320, 420]);
  return await pdf.save();
}

async function pdfFile(name: string, pageCount = 1) {
  return { name, mimeType: 'application/pdf', bytes: Array.from(await pdfBytes(pageCount)) };
}

async function navigate(page: Page, label: string) {
  const menu = page.getByRole('button', { name: 'Open tools menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation', { name: 'PDF tools' }).getByRole('button', { name: label, exact: true }).click();
}

async function dispatchDragEnter(page: Page, files: Array<{ name: string; mimeType: string; bytes: number[] }>) {
  await page.evaluate(items => {
    const dt = new DataTransfer();
    for (const item of items) {
      dt.items.add(new File([new Uint8Array(item.bytes)], item.name, { type: item.mimeType }));
    }
    (window as unknown as { __pdfyTestDT?: DataTransfer }).__pdfyTestDT = dt;
    window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
    window.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, files);
}

async function dispatchDropFromSavedDT(page: Page) {
  await page.evaluate(() => {
    const dt = (window as unknown as { __pdfyTestDT?: DataTransfer }).__pdfyTestDT;
    window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
}

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations).toEqual([]);
}

test('global drag-and-drop opens PDFs in active tool, appends to Merge, protects active sessions, and warns on non-PDF drops', async ({ page }) => {
  await page.goto('/');

  // Dropping while Read is empty opens immediately without confirmation
  await dispatchDragEnter(page, [await pdfFile('dropped-read.pdf', 2)]);
  await expect(page.getByTestId('global-pdf-drop-overlay')).toContainText('Drop PDF to open in Read');
  await dispatchDropFromSavedDT(page);
  await expect(page.getByTestId('global-pdf-drop-overlay')).toHaveCount(0);
  await expect(page.getByText('dropped-read.pdf', { exact: true })).toBeVisible();

  // Dropping non-PDF warns without discarding the active Read document
  await dispatchDragEnter(page, [{ name: 'notes.txt', mimeType: 'text/plain', bytes: Array.from(Buffer.from('hello')) }]);
  await dispatchDropFromSavedDT(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Drop a PDF file (.pdf)' })).toBeVisible();
  await expect(page.getByText('dropped-read.pdf', { exact: true })).toBeVisible();

  // Dropping another PDF while Read has an active document asks confirmation
  await dispatchDragEnter(page, [await pdfFile('second-read.pdf', 1)]);
  await dispatchDropFromSavedDT(page);
  await expect(page.getByRole('dialog', { name: 'Replace the Read document?' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Replace the Read document?' })).toBeHidden();
  await expect(page.getByText('dropped-read.pdf', { exact: true })).toBeVisible();

  await dispatchDragEnter(page, [await pdfFile('second-read.pdf', 1)]);
  await dispatchDropFromSavedDT(page);
  await page.getByRole('button', { name: 'Replace document', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Replace the Read document?' })).toBeHidden();
  await expect(page.getByText('second-read.pdf', { exact: true })).toBeVisible();

  // Dropping multiple PDFs in Merge appends directly to queue
  await navigate(page, 'Merge');
  await dispatchDragEnter(page, [await pdfFile('part-a.pdf', 1), await pdfFile('part-b.pdf', 2)]);
  await expect(page.getByTestId('global-pdf-drop-overlay')).toContainText('Drop PDF(s) to add to Merge');
  await dispatchDropFromSavedDT(page);
  await expect(page.getByText('Your files (2 files · 3 pages)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download merged PDF', exact: true })).toBeEnabled();
});

test('cross-tool handoffs connect Read, Compress, Organize, Forms, and Edit with session protection', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');

  await page.getByLabel('PDF to read', { exact: true }).setInputFiles({
    name: 'chain-source.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await pdfBytes(2)),
  });
  await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();

  // Read -> Compress
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
  const compressTool = page.locator('[data-tool="compress"]');
  await expect(compressTool.getByRole('heading', { name: 'chain-source.pdf', exact: true })).toBeVisible();

  await compressTool.getByRole('button', { name: 'Lossless Cleanup', exact: true }).click();
  await compressTool.getByRole('button', { name: 'Compress PDF', exact: true }).click();
  await expect(compressTool.getByRole('button', { name: 'Organize…', exact: true })).toBeVisible();

  // Compress -> Organize
  await compressTool.getByRole('button', { name: 'Organize…', exact: true }).click();
  const organizeTool = page.locator('[data-tool="organize"]');
  await expect(organizeTool.getByRole('heading', { name: 'compressed_chain-source.pdf', exact: true })).toBeVisible();
  await expect(organizeTool.getByText('2 pages', { exact: true })).toBeVisible();

  // Organize -> Compress (asks confirmation because Compress already has an active doc)
  await organizeTool.getByRole('button', { name: 'Add blank after page 1', exact: true }).click();
  await organizeTool.getByRole('button', { name: 'Compress…', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Replace the Compress document?' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Replace the Compress document?' })).toBeHidden();
  await expect(organizeTool.getByRole('button', { name: 'Compress…', exact: true })).toBeFocused();

  await organizeTool.getByRole('button', { name: 'Compress…', exact: true }).click();
  await page.getByRole('button', { name: 'Replace document', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Replace the Compress document?' })).toBeHidden();
  await expect(compressTool.getByRole('heading', { name: 'organized_compressed_chain-source.pdf', exact: true })).toBeVisible();

  // Back to Organize -> Edit, then check Document actions menu includes Organize pages… & Compress PDF…
  await navigate(page, 'Organize');
  await organizeTool.getByRole('button', { name: 'Edit…', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document title' })).toHaveValue('organized_compressed_chain-source');
  await page.getByRole('button', { name: 'Document actions', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Organize pages…', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Compress PDF…', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Organize pages…', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Replace the Organize document?' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Return to workspace', exact: true }).click();

  // Forms -> Compress handoff on sample form (Forms preloads sharedFile from Read, so confirm sample replacement)
  await navigate(page, 'Forms');
  const formsTool = page.locator('[data-tool="forms"]');
  await formsTool.getByRole('button', { name: 'Try a sample PDF', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Replace the Forms document?' })).toBeVisible();
  await page.getByRole('button', { name: 'Replace document', exact: true }).click();
  await expect(formsTool.getByRole('button', { name: 'Compress…', exact: true })).toBeVisible();
  await expectAccessible(page);
});

test('PWA launchQueue opens OS-launched PDF files into Read', async ({ page }) => {
  await page.addInitScript(() => {
    const fakeSetConsumer = (cb: (params: { files: Array<{ getFile: () => Promise<File> }> }) => void) => {
      (window as unknown as { __launchConsumer?: typeof cb }).__launchConsumer = cb;
    };
    const w = window as unknown as { launchQueue?: { setConsumer: typeof fakeSetConsumer } };
    if (w.launchQueue) {
      Object.defineProperty(w.launchQueue, 'setConsumer', { configurable: true, writable: true, value: fakeSetConsumer });
    } else {
      Object.defineProperty(window, 'launchQueue', { configurable: true, value: { setConsumer: fakeSetConsumer } });
    }
  });

  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as unknown as { __launchConsumer?: unknown }).__launchConsumer));
  const sample = await pdfFile('os-opened.pdf', 1);
  await page.evaluate(fileInfo => {
    const consumer = (window as unknown as {
      __launchConsumer?: (params: { files: Array<{ getFile: () => Promise<File> }> }) => void;
    }).__launchConsumer;
    if (!consumer) throw new Error('launchQueue consumer was not registered');
    const file = new File([new Uint8Array(fileInfo.bytes)], fileInfo.name, { type: fileInfo.mimeType });
    consumer({ files: [{ getFile: async () => file }] });
  }, sample);

  await expect(page.getByText('os-opened.pdf', { exact: true })).toBeVisible();
  await expectAccessible(page);
});

test('global drag-and-drop in Convert routes images to Images to PDF and PDFs to PDF to Images or PDF to Tables', async ({ page }) => {
  await page.goto('/');
  await navigate(page, 'Convert');

  const convertTool = page.locator('[data-tool="convert"]');
  const tinyPng = [
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82,
    0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222,
    0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 248, 207, 192, 0, 0,
    3, 1, 1, 0, 24, 221, 141, 176, 0, 0, 0, 0, 73, 69, 78, 68,
    174, 66, 96, 130,
  ];

  await dispatchDragEnter(page, [{ name: 'scan.png', mimeType: 'image/png', bytes: tinyPng }]);
  await expect(page.getByTestId('global-pdf-drop-overlay')).toContainText('Drop images or a PDF to use in Convert');
  await dispatchDropFromSavedDT(page);
  await expect(convertTool.getByText('Image queue (1)')).toBeVisible();
  await expect(convertTool.getByText('1. scan.png', { exact: true })).toBeVisible();
  await expect(convertTool.getByRole('alert').filter({ hasText: 'Added 1 image to the PDF builder.' })).toBeVisible();
  await expectAccessible(page);

  await dispatchDragEnter(page, [{ name: 'notes.txt', mimeType: 'text/plain', bytes: Array.from(Buffer.from('hello')) }]);
  await dispatchDropFromSavedDT(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Drop PNG, JPEG, WebP images or a PDF file to use in Convert.' })).toBeVisible();

  // Corrupt PDF dropped while on Images to PDF stays on Images to PDF and shows error notice
  await dispatchDragEnter(page, [{ name: 'broken.pdf', mimeType: 'application/pdf', bytes: Array.from(Buffer.from('not-a-pdf')) }]);
  await dispatchDropFromSavedDT(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Could not open “broken.pdf”.' })).toBeVisible();
  await expect(convertTool.getByRole('tab', { name: 'Images to PDF', exact: true })).toHaveAttribute('aria-selected', 'true');

  // Valid PDF dropped while on Images to PDF switches to PDF to Images
  await dispatchDragEnter(page, [await pdfFile('convert-source.pdf', 2)]);
  await dispatchDropFromSavedDT(page);
  await expect(convertTool.getByRole('tab', { name: 'PDF to Images', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(convertTool.getByRole('heading', { name: 'convert-source.pdf', exact: true })).toBeVisible();
  await expect(convertTool.getByText('2 source pages · 2 selected to render')).toBeVisible();

  // Dropping a second PDF onto PDF to Images triggers replacement confirmation & restores focus
  await dispatchDragEnter(page, [await pdfFile('convert-next.pdf', 3)]);
  await dispatchDropFromSavedDT(page);
  await expect(page.getByRole('dialog', { name: 'Replace the Convert document?' })).toBeVisible();
  await expect(page.locator('.MuiDialog-container')).toHaveCSS('opacity', '1');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Replace the Convert document?' })).toBeHidden();
  await expect(convertTool.getByRole('button', { name: 'Open another PDF', exact: true })).toBeFocused();
  await expect(convertTool.getByRole('heading', { name: 'convert-source.pdf', exact: true })).toBeVisible();

  await dispatchDragEnter(page, [await pdfFile('convert-next.pdf', 3)]);
  await dispatchDropFromSavedDT(page);
  await page.getByRole('button', { name: 'Replace document', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Replace the Convert document?' })).toBeHidden();
  await expect(convertTool.getByRole('heading', { name: 'convert-next.pdf', exact: true })).toBeVisible();
  await expect(convertTool.getByText('3 source pages · 3 selected to render')).toBeVisible();

  // Dropping an image while on PDF to Images switches back to Images to PDF and preserves the queue
  await dispatchDragEnter(page, [{ name: 'second.png', mimeType: 'image/png', bytes: tinyPng }]);
  await dispatchDropFromSavedDT(page);
  await expect(convertTool.getByRole('tab', { name: 'Images to PDF', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(convertTool.getByText('Image queue (2)')).toBeVisible();
  await expect(convertTool.getByText('2. second.png', { exact: true })).toBeVisible();

  // Dropping while CommandPalette is open ignores the drop and keeps palette untouched
  await page.getByRole('button', { name: 'Quick jump' }).click();
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await dispatchDragEnter(page, [{ name: 'ignored.png', mimeType: 'image/png', bytes: tinyPng }]);
  await expect(page.getByTestId('global-pdf-drop-overlay')).toHaveCount(0);
  await dispatchDropFromSavedDT(page);
  await page.keyboard.press('Escape');
  await expect(convertTool.getByText('Image queue (2)')).toBeVisible();

  // Dropping a PDF on PDF to Tables loads it there
  await convertTool.getByRole('tab', { name: 'PDF to Tables', exact: true }).click();
  await expect(convertTool.getByRole('tab', { name: 'PDF to Tables', exact: true })).toHaveAttribute('aria-selected', 'true');
  await dispatchDragEnter(page, [await pdfFile('tables-source.pdf', 1)]);
  await dispatchDropFromSavedDT(page);
  await expect(convertTool.getByRole('heading', { name: 'tables-source.pdf', exact: true })).toBeVisible();
  await expect(convertTool.getByTestId('extracted-tables-summary')).toContainText('1 page · 0 tables detected');
  await expectAccessible(page);
});
