import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Box, type SxProps, type Theme } from '@mui/material';
import { DEFAULT_VIEWPORT_OVERSCAN_PX } from '../utils/pdfViewportWindow';

export interface LazyPDFPageProps {
  virtualize: boolean;
  forceMount?: boolean;
  estimatedWidth: number;
  estimatedHeight: number;
  rootRef?: RefObject<Element | null>;
  rootMargin?: string;
  resetKey?: string | number;
  children: ReactNode;
  sx?: SxProps<Theme>;
}

export default function LazyPDFPage({
  virtualize,
  forceMount = false,
  estimatedWidth,
  estimatedHeight,
  rootRef,
  rootMargin = `${DEFAULT_VIEWPORT_OVERSCAN_PX}px 0px`,
  resetKey,
  children,
  sx,
}: LazyPDFPageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isNearViewport, setIsNearViewport] = useState(() => Boolean(forceMount));
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);
  const [prevResetKey, setPrevResetKey] = useState(resetKey);

  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    if (measuredHeight !== null) {
      setMeasuredHeight(null);
    }
  }

  const shouldMount = !virtualize || Boolean(forceMount) || isNearViewport;
  const reservedHeight = measuredHeight ?? estimatedHeight;

  useEffect(() => {
    if (!virtualize) return;
    const node = containerRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const root = rootRef?.current ?? null;
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          setIsNearViewport(entry.isIntersecting);
        }
      },
      { root, rootMargin },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [virtualize, rootRef, rootMargin]);

  useEffect(() => {
    if (!virtualize || !shouldMount) return;
    const node = containerRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const nextHeight = Math.round(entry.contentRect.height);
        if (nextHeight > 0) {
          setMeasuredHeight(current => (current === nextHeight ? current : nextHeight));
        }
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [virtualize, shouldMount]);

  if (!virtualize) {
    return <>{children}</>;
  }

  return (
    <Box
      ref={containerRef}
      sx={[
        {
          width: estimatedWidth,
          minHeight: reservedHeight,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {shouldMount ? (
        children
      ) : (
        <Box
          aria-hidden="true"
          sx={{
            width: estimatedWidth,
            height: reservedHeight,
          }}
        />
      )}
    </Box>
  );
}
