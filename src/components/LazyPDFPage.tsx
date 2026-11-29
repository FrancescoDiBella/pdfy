import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Box, type SxProps, type Theme } from '@mui/material';
import { DEFAULT_VIEWPORT_OVERSCAN_PX } from '../utils/pdfViewportWindow';

export interface LazyPDFPageProps {
  virtualize: boolean;
  forceMount?: boolean;
  fillContainer?: boolean;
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
  fillContainer = false,
  estimatedWidth,
  estimatedHeight,
  rootRef,
  rootMargin = `${DEFAULT_VIEWPORT_OVERSCAN_PX}px 0px`,
  resetKey,
  children,
  sx,
}: LazyPDFPageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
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

    const root = rootRef !== undefined
      ? rootRef.current
      : node.closest<HTMLElement>('.pdfy-scroll-region, main');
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
    if (!virtualize || fillContainer || !shouldMount) return;
    const contentNode = contentRef.current;
    if (!contentNode || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const nextHeight = Math.round(entry.contentRect.height);
        if (nextHeight > 0) {
          setMeasuredHeight(current => (current === nextHeight ? current : nextHeight));
        }
      }
    });
    observer.observe(contentNode);
    return () => observer.disconnect();
  }, [virtualize, fillContainer, shouldMount]);

  if (!virtualize) {
    return <>{children}</>;
  }

  if (fillContainer) {
    return (
      <Box
        ref={containerRef}
        sx={[
          { width: '100%', height: '100%' },
          ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
        ]}
      >
        {shouldMount ? children : <Box aria-hidden="true" sx={{ width: '100%', height: '100%' }} />}
      </Box>
    );
  }

  return (
    <Box
      ref={containerRef}
      sx={[
        shouldMount
          ? { width: estimatedWidth }
          : { width: estimatedWidth, height: reservedHeight },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {shouldMount ? (
        <Box ref={contentRef} sx={{ width: estimatedWidth }}>
          {children}
        </Box>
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
