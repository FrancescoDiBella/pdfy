export const VIRTUALIZE_PAGE_THRESHOLD = 6;
export const DEFAULT_VIEWPORT_OVERSCAN_PX = 900;
export const DEFAULT_TILE_OVERSCAN_PX = 450;
export const DEFAULT_PAGE_ASPECT_RATIO = 842 / 595;

export function shouldVirtualizePdfDocument(totalPages: number): boolean {
  return Number.isFinite(totalPages) && totalPages > VIRTUALIZE_PAGE_THRESHOLD;
}

export function estimatePageHeight(
  renderWidth: number,
  aspectRatio = DEFAULT_PAGE_ASPECT_RATIO,
  rotation = 0,
): number {
  const safeWidth = Number.isFinite(renderWidth) && renderWidth > 0 ? renderWidth : 160;
  const safeRatio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : DEFAULT_PAGE_ASPECT_RATIO;
  const normalizedRotation = Number.isFinite(rotation) ? ((Math.round(rotation) % 360) + 360) % 360 : 0;
  const rotatedRatio = normalizedRotation === 90 || normalizedRotation === 270 ? 1 / safeRatio : safeRatio;
  return Math.max(1, Math.round(safeWidth * rotatedRatio));
}

export function shouldForceMountPage(
  pageNumber: number,
  activePage: number,
  activeMatchPage?: number | null,
): boolean {
  if (!Number.isFinite(pageNumber) || !Number.isFinite(activePage)) {
    return false;
  }
  if (Math.abs(pageNumber - activePage) <= 1) {
    return true;
  }
  return typeof activeMatchPage === 'number' && Number.isFinite(activeMatchPage) && pageNumber === activeMatchPage;
}
