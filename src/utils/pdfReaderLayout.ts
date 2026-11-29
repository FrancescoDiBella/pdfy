export type ReaderLayoutMode = 'single' | 'spread';

export const SPREAD_MIN_VIEWPORT_WIDTH = 680;

export function buildPageSpreads(
  numPages: number,
  layoutMode: ReaderLayoutMode,
  coverSolo = true,
): number[][] {
  if (!Number.isFinite(numPages) || numPages <= 0) return [];
  const total = Math.floor(numPages);
  if (layoutMode === 'single' || total === 1) {
    return Array.from({ length: total }, (_, index) => [index + 1]);
  }

  const rows: number[][] = [];
  let cursor = 1;
  if (coverSolo) {
    rows.push([1]);
    cursor = 2;
  }
  while (cursor <= total) {
    if (cursor + 1 <= total) {
      rows.push([cursor, cursor + 1]);
      cursor += 2;
    } else {
      rows.push([cursor]);
      cursor += 1;
    }
  }
  return rows;
}

export function computePageRenderWidth(
  viewportWidth: number,
  scale: number,
  pagesInRow: number,
): number {
  const safeViewport = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 600;
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  if (pagesInRow >= 2) {
    const perPage = Math.floor((safeViewport - 56) / 2);
    return Math.max(140, Math.min(520, perPage)) * safeScale;
  }
  return Math.max(100, Math.min(900, safeViewport)) * safeScale;
}

export function computeScrollProgress(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): number {
  const scrollable = scrollHeight - clientHeight;
  if (!Number.isFinite(scrollable) || scrollable <= 0) return 0;
  if (!Number.isFinite(scrollTop) || scrollTop <= 0) return 0;
  return Math.min(1, Math.max(0, scrollTop / scrollable));
}

export interface PageVerticalBounds {
  pageNumber: number;
  top: number;
  bottom: number;
}

export function findMostVisiblePage(
  pages: readonly PageVerticalBounds[],
  viewportTop: number,
  viewportHeight: number,
  fallbackPage = 1,
): number {
  if (!pages.length || !Number.isFinite(viewportTop) || !Number.isFinite(viewportHeight) || viewportHeight <= 0) {
    return fallbackPage;
  }

  const viewportBottom = viewportTop + viewportHeight;
  const viewportCenter = viewportTop + viewportHeight / 2;
  let bestOverlap = 0;
  let bestOverlapPage: number | null = null;
  let closestDistance = Infinity;
  let closestPage: number | null = null;

  for (const page of pages) {
    if (!Number.isFinite(page.pageNumber) || !Number.isFinite(page.top) || !Number.isFinite(page.bottom)) {
      continue;
    }
    const top = Math.min(page.top, page.bottom);
    const bottom = Math.max(page.top, page.bottom);
    const overlap = Math.max(0, Math.min(bottom, viewportBottom) - Math.max(top, viewportTop));

    if (
      overlap > bestOverlap + 1e-6
      || (overlap > 0 && Math.abs(overlap - bestOverlap) <= 1e-6 && (bestOverlapPage === null || page.pageNumber < bestOverlapPage))
    ) {
      bestOverlap = overlap;
      bestOverlapPage = page.pageNumber;
    }

    const midpoint = (top + bottom) / 2;
    const distance = Math.abs(midpoint - viewportCenter);
    if (
      distance < closestDistance - 1e-6
      || (Math.abs(distance - closestDistance) <= 1e-6 && (closestPage === null || page.pageNumber < closestPage))
    ) {
      closestDistance = distance;
      closestPage = page.pageNumber;
    }
  }

  if (bestOverlapPage !== null) return bestOverlapPage;
  return closestPage ?? fallbackPage;
}

export function parsePageJumpInput(raw: string, numPages: number): number | null {
  if (!Number.isFinite(numPages) || numPages < 1) return null;
  const trimmed = raw.trim();
  if (!/^[+-]?\d+$/.test(trimmed)) return null;
  const maxPage = Math.floor(numPages);
  if (trimmed.startsWith('-')) return 1;
  const digits = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
  if (digits.length > 15) return maxPage;
  const parsed = Number.parseInt(digits, 10);
  return Math.min(maxPage, Math.max(1, parsed));
}
