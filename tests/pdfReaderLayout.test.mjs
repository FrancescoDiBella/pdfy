import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPageSpreads,
  computePageRenderWidth,
  computeScrollProgress,
  findMostVisiblePage,
  parsePageJumpInput,
} from '../src/utils/pdfReaderLayout.ts';

test('buildPageSpreads pairs facing pages with solo cover and handles single-page and edge counts', () => {
  assert.deepEqual(buildPageSpreads(0, 'spread'), []);
  assert.deepEqual(buildPageSpreads(1, 'spread'), [[1]]);
  assert.deepEqual(buildPageSpreads(4, 'single'), [[1], [2], [3], [4]]);
  assert.deepEqual(buildPageSpreads(4, 'spread', true), [[1], [2, 3], [4]]);
  assert.deepEqual(buildPageSpreads(5, 'spread', true), [[1], [2, 3], [4, 5]]);
  assert.deepEqual(buildPageSpreads(4, 'spread', false), [[1, 2], [3, 4]]);
});

test('computePageRenderWidth sizes single and facing pages safely within bounds', () => {
  assert.equal(computePageRenderWidth(800, 1, 1), 800);
  assert.equal(computePageRenderWidth(1400, 1, 1), 900);
  assert.equal(computePageRenderWidth(800, 1, 2), 372);
  assert.equal(computePageRenderWidth(1400, 1.25, 2), 650);
  assert.equal(computePageRenderWidth(260, 1, 2), 140);
});

test('computeScrollProgress clamps scroll ratios between 0 and 1 safely', () => {
  assert.equal(computeScrollProgress(0, 500, 500), 0);
  assert.equal(computeScrollProgress(0, 1500, 500), 0);
  assert.equal(computeScrollProgress(500, 1500, 500), 0.5);
  assert.equal(computeScrollProgress(1000, 1500, 500), 1);
  assert.equal(computeScrollProgress(1400, 1500, 500), 1);
  assert.equal(computeScrollProgress(-40, 1500, 500), 0);
});

test('findMostVisiblePage selects the page with greatest viewport overlap and breaks ties cleanly', () => {
  const pages = [
    { pageNumber: 1, top: 0, bottom: 500 },
    { pageNumber: 2, top: 520, bottom: 1020 },
    { pageNumber: 3, top: 1040, bottom: 1540 },
  ];
  assert.equal(findMostVisiblePage([], 0, 500, 2), 2);
  assert.equal(findMostVisiblePage(pages, 0, 500), 1);
  assert.equal(findMostVisiblePage(pages, 300, 500), 2); // 200px of p1 vs 280px of p2
  assert.equal(findMostVisiblePage(pages, 900, 500), 3); // 120px of p2 vs 360px of p3

  // Spread tie-breaking picks smaller pageNumber
  const spreadPages = [
    { pageNumber: 2, top: 10, bottom: 510 },
    { pageNumber: 3, top: 10, bottom: 510 },
  ];
  assert.equal(findMostVisiblePage(spreadPages, 0, 500), 2);

  // Gap fallback picks closest page to viewport center
  const gappedPages = [
    { pageNumber: 1, top: 0, bottom: 100 },
    { pageNumber: 2, top: 500, bottom: 600 },
  ];
  assert.equal(findMostVisiblePage(gappedPages, 340, 40), 2);

  // Handles zero/negative viewport height, NaN/Infinity bounds, inverted top/bottom, and tall pages covering viewport
  assert.equal(findMostVisiblePage(pages, 0, 0, 3), 3);
  assert.equal(findMostVisiblePage([
    { pageNumber: 1, top: Number.NaN, bottom: 200 },
    { pageNumber: 2, top: 600, bottom: 100 }, // inverted bounds
  ], 150, 100, 1), 2);
  assert.equal(findMostVisiblePage([
    { pageNumber: 1, top: -200, bottom: 800 },
    { pageNumber: 2, top: 820, bottom: 1400 },
  ], 0, 400), 1);
});

test('parsePageJumpInput validates numeric strings and clamps to document bounds', () => {
  assert.equal(parsePageJumpInput('2', 5), 2);
  assert.equal(parsePageJumpInput('+2', 5), 2);
  assert.equal(parsePageJumpInput('  4 ', 5), 4);
  assert.equal(parsePageJumpInput('0', 5), 1);
  assert.equal(parsePageJumpInput('-3', 5), 1);
  assert.equal(parsePageJumpInput('99', 5), 5);
  assert.equal(parsePageJumpInput('99999999999999999999', 5), 5);
  assert.equal(parsePageJumpInput('', 5), null);
  assert.equal(parsePageJumpInput('   ', 5), null);
  assert.equal(parsePageJumpInput('2a', 5), null);
  assert.equal(parsePageJumpInput('2.5', 5), null);
  assert.equal(parsePageJumpInput('1e2', 5), null);
  assert.equal(parsePageJumpInput('1', 0), null);
  assert.equal(parsePageJumpInput('1', Number.NaN), null);
});
