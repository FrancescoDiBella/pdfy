import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PAGE_ASPECT_RATIO,
  VIRTUALIZE_PAGE_THRESHOLD,
  estimatePageHeight,
  shouldForceMountPage,
  shouldVirtualizePdfDocument,
} from '../src/utils/pdfViewportWindow.ts';

test('shouldVirtualizePdfDocument keeps small PDFs eager and virtualizes larger documents', () => {
  assert.equal(VIRTUALIZE_PAGE_THRESHOLD, 6);
  for (let count = 0; count <= 6; count++) {
    assert.equal(shouldVirtualizePdfDocument(count), false);
  }
  assert.equal(shouldVirtualizePdfDocument(7), true);
  assert.equal(shouldVirtualizePdfDocument(24), true);
  assert.equal(shouldVirtualizePdfDocument(Number.NaN), false);
  assert.equal(shouldVirtualizePdfDocument(Number.POSITIVE_INFINITY), false);
});

test('estimatePageHeight computes portrait and rotated landscape dimensions safely', () => {
  const portrait = estimatePageHeight(595, DEFAULT_PAGE_ASPECT_RATIO, 0);
  assert.equal(portrait, 842);

  const rotated90 = estimatePageHeight(595, DEFAULT_PAGE_ASPECT_RATIO, 90);
  assert.equal(rotated90, Math.round(595 / DEFAULT_PAGE_ASPECT_RATIO));

  const rotated270 = estimatePageHeight(595, DEFAULT_PAGE_ASPECT_RATIO, -90);
  assert.equal(rotated270, rotated90);

  const rotated180 = estimatePageHeight(595, DEFAULT_PAGE_ASPECT_RATIO, 180);
  assert.equal(rotated180, 842);

  assert.ok(estimatePageHeight(Number.NaN, -5, Number.NaN) >= 1);
});

test('shouldForceMountPage keeps active neighbor pages and active search match mounted', () => {
  assert.equal(shouldForceMountPage(1, 5), false);
  assert.equal(shouldForceMountPage(4, 5), true);
  assert.equal(shouldForceMountPage(5, 5), true);
  assert.equal(shouldForceMountPage(6, 5), true);
  assert.equal(shouldForceMountPage(7, 5), false);
  assert.equal(shouldForceMountPage(18, 5, 18), true);
  assert.equal(shouldForceMountPage(Number.NaN, 1), false);
});
