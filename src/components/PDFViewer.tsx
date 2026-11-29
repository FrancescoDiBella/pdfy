import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import {
  Box, Button, Typography, CircularProgress, IconButton, Tooltip, Divider, Alert, TextField, InputAdornment,
  Menu, MenuItem, ListItemIcon, ListItemText, useMediaQuery,
} from '@mui/material';
import {
  FolderOpenOutlined, ZoomIn, ZoomOut, RotateRight, ViewSidebarOutlined, EditOutlined,
  DashboardCustomizeOutlined, DescriptionOutlined, PrintOutlined, CompressOutlined, CompareArrowsOutlined,
  AssignmentOutlined, CallSplit, BookmarksOutlined, InfoOutlined,
  SearchOutlined, TocOutlined, KeyboardArrowUp, KeyboardArrowDown, Close, ContentCopy, DownloadOutlined,
  MenuBookOutlined, FullscreenOutlined, FullscreenExitOutlined, MoreHoriz, NavigateBefore, NavigateNext,
} from '@mui/icons-material';
import { Document, Page, pdfjs } from 'react-pdf';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';
import { generateSamplePDF } from '../utils/pdfSamples';
import { preparePDFs } from '../utils/pdfMerge';
import { pdfDocumentOptions } from '../utils/pdfRendering';
import {
  buildDocumentPlainText,
  flattenOutlineItems,
  normalizePageTextItems,
  searchDocumentPages,
  type ExtractedPageText,
  type FlattenedOutlineItem,
} from '../utils/pdfTextSearch';
import {
  buildPageSpreads,
  computePageRenderWidth,
  computeScrollProgress,
  findMostVisiblePage,
  parsePageJumpInput,
  SPREAD_MIN_VIEWPORT_WIDTH,
  type PageVerticalBounds,
  type ReaderLayoutMode,
} from '../utils/pdfReaderLayout';
import ToolIntro from './ToolIntro';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

type PdfProxyLike = Parameters<NonNullable<ComponentProps<typeof Document>['onLoadSuccess']>>[0];

interface Props {
  activeFile: File | null;
  active?: boolean;
  onFileLoaded: (file: File) => void;
  onOpenInEditor: (file: File) => void;
  onOpenInForms?: (file: File) => void;
  onOpenInOrganizer: (file: File) => void;
  onOpenInSplit?: (file: File) => void;
  onOpenInBookmarks?: (file: File) => void;
  onOpenInPrint?: (file: File) => void;
  onOpenInCompress?: (file: File) => void;
  onOpenInCompare?: (file: File) => void;
  onOpenInInspect?: (file: File) => void;
}

const fileKeys = new WeakMap<File, number>();
let nextFileKey = 1;
function getStableFileKey(file: File): number {
  let id = fileKeys.get(file);
  if (id === undefined) {
    id = nextFileKey++;
    fileKeys.set(file, id);
  }
  return id;
}

function ViewerPage({ viewRotation, ...props }: ComponentProps<typeof Page> & { viewRotation: number }) {
  const [originalRotation, setOriginalRotation] = useState<number>();
  return <Page {...props} rotate={originalRotation === undefined ? undefined : (originalRotation + viewRotation) % 360} onLoadSuccess={page => setOriginalRotation(page.rotate)} />;
}

function clearReaderHighlights() {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  registry?.delete('pdfy-search-matches');
  registry?.delete('pdfy-search-active');
}

export default function PDFViewer({
  activeFile: file,
  active = true,
  onFileLoaded,
  onOpenInEditor,
  onOpenInForms,
  onOpenInOrganizer,
  onOpenInSplit,
  onOpenInBookmarks,
  onOpenInPrint,
  onOpenInCompress,
  onOpenInCompare,
  onOpenInInspect,
}: Props) {
  const compactToolbar = useMediaQuery('(max-width:639.95px)');
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<'thumbnails' | 'outline'>('thumbnails');
  const [activePage, setActivePage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [isEditingPage, setIsEditingPage] = useState(false);
  const [spreadMode, setSpreadMode] = useState<ReaderLayoutMode>('single');
  const [focusMode, setFocusMode] = useState(false);
  const [moreActionsAnchor, setMoreActionsAnchor] = useState<HTMLElement | null>(null);
  const [isOpening, setIsOpening] = useState(false);
  const [error, setError] = useState('');
  const [viewportWidth, setViewportWidth] = useState(600);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [extractingForFile, setExtractingForFile] = useState<File | null>(null);
  const [docData, setDocData] = useState<{ file: File; pages: ExtractedPageText[]; outline: FlattenedOutlineItem[] } | null>(null);
  const [statusMessage, setStatusMessage] = useState('');

  const extractedPages = useMemo(() => (docData?.file === file ? docData.pages : []), [docData, file]);
  const outlineItems = useMemo(() => (docData?.file === file ? docData.outline : []), [docData, file]);
  const isExtractingText = extractingForFile !== null && extractingForFile === file;
  const isFocusActive = focusMode && active && Boolean(file);
  const canSpread = numPages >= 2 && viewportWidth >= SPREAD_MIN_VIEWPORT_WIDTH;
  const effectiveSpreadMode: ReaderLayoutMode = spreadMode === 'spread' && canSpread ? 'spread' : 'single';
  const pageSpreads = useMemo(
    () => buildPageSpreads(numPages, effectiveSpreadMode, true),
    [numPages, effectiveSpreadMode],
  );

  const fileInput = useRef<HTMLInputElement>(null);
  const readerStageRef = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const findToggleRef = useRef<HTMLButtonElement>(null);
  const focusToggleRef = useRef<HTMLButtonElement>(null);
  const wasFocusActiveRef = useRef(false);
  const busy = useRef(false);
  const activeDocIdRef = useRef(0);
  const activePageRef = useRef(activePage);
  const suppressScrollSyncRef = useRef(false);
  const scrollSyncTokenRef = useRef(0);
  const scrollUnblockRafsRef = useRef<[number, number]>([0, 0]);
  const skipBlurCommitRef = useRef(false);
  const prevPageButtonRef = useRef<HTMLButtonElement>(null);
  const nextPageButtonRef = useRef<HTMLButtonElement>(null);
  const displayedPageInput = isEditingPage ? pageInput : String(activePage);

  useEffect(() => {
    activePageRef.current = activePage;
  });

  const exitFocusMode = useCallback(() => {
    setFocusMode(false);
    if (document.fullscreenElement && document.exitFullscreen) {
      void document.exitFullscreen()
        .catch(() => {})
        .finally(() => {
          requestAnimationFrame(() => focusToggleRef.current?.focus());
        });
    }
  }, []);

  const enterFocusMode = useCallback(() => {
    setFocusMode(true);
    const stage = readerStageRef.current;
    if (stage?.requestFullscreen) {
      void stage.requestFullscreen().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (wasFocusActiveRef.current && !isFocusActive) {
      focusToggleRef.current?.focus();
    }
    wasFocusActiveRef.current = isFocusActive;
  }, [isFocusActive]);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement && focusMode) {
        setFocusMode(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [focusMode]);

  useEffect(() => {
    if (!isFocusActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !searchOpen) {
        event.preventDefault();
        exitFocusMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFocusActive, searchOpen, exitFocusMode]);

  useEffect(() => {
    const container = viewport.current;
    const bar = progressBarRef.current;
    if (!container || !bar || !file) return;
    const supportsScrollTimeline = typeof CSS !== 'undefined' && Boolean(CSS.supports?.('animation-timeline', 'scroll()'));
    if (supportsScrollTimeline) return;

    const updateProgress = () => {
      const ratio = computeScrollProgress(container.scrollTop, container.scrollHeight, container.clientHeight);
      bar.style.transform = `scaleX(${ratio})`;
    };
    updateProgress();
    container.addEventListener('scroll', updateProgress, { passive: true });
    return () => container.removeEventListener('scroll', updateProgress);
  }, [file, numPages, effectiveSpreadMode, isFocusActive]);

  useEffect(() => {
    const container = viewport.current;
    if (!active || !container || !file || numPages <= 0) return;

    let rafId = 0;
    const syncActivePage = () => {
      rafId = 0;
      if (suppressScrollSyncRef.current) return;
      const containerRect = container.getBoundingClientRect();
      if (containerRect.width === 0 && containerRect.height === 0) return;
      const pages: PageVerticalBounds[] = [];
      for (let pageNumber = 1; pageNumber <= numPages; pageNumber++) {
        const el = container.querySelector<HTMLElement>(`[id="viewer-page-${pageNumber}"]`);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        pages.push({
          pageNumber,
          top: rect.top - containerRect.top,
          bottom: rect.bottom - containerRect.top,
        });
      }
      if (!pages.length) return;
      const isScrollableContainer = container.scrollHeight > container.clientHeight + 1;
      const visibleTop = isScrollableContainer ? 0 : Math.max(0, -containerRect.top);
      const visibleBottom = isScrollableContainer
        ? container.clientHeight
        : Math.min(containerRect.height, window.innerHeight - containerRect.top);
      const nextPage = findMostVisiblePage(pages, visibleTop, visibleBottom - visibleTop, activePageRef.current);
      if (nextPage !== activePageRef.current) {
        setActivePage(nextPage);
      }
    };

    const scheduleSync = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(syncActivePage);
    };

    const releaseSuppressionOnUserScroll = () => {
      if (suppressScrollSyncRef.current) {
        suppressScrollSyncRef.current = false;
        scrollSyncTokenRef.current += 1;
      }
    };

    scheduleSync();
    const mainContainer = container.closest('main');
    const resizeObserver = new ResizeObserver(scheduleSync);
    resizeObserver.observe(container);
    container.addEventListener('scroll', scheduleSync, { passive: true });
    container.addEventListener('wheel', releaseSuppressionOnUserScroll, { passive: true });
    container.addEventListener('touchstart', releaseSuppressionOnUserScroll, { passive: true });
    container.addEventListener('pointerdown', releaseSuppressionOnUserScroll, { passive: true });
    mainContainer?.addEventListener('scroll', scheduleSync, { passive: true });
    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      container.removeEventListener('scroll', scheduleSync);
      container.removeEventListener('wheel', releaseSuppressionOnUserScroll);
      container.removeEventListener('touchstart', releaseSuppressionOnUserScroll);
      container.removeEventListener('pointerdown', releaseSuppressionOnUserScroll);
      mainContainer?.removeEventListener('scroll', scheduleSync);
    };
  }, [active, file, numPages, effectiveSpreadMode, isFocusActive, scale, rotation]);

  useEffect(() => {
    if (!viewport.current) return;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width;
      if (width > 0) setViewportWidth(width);
    });
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [file]);

  useEffect(() => {
    clearReaderHighlights();
    activeDocIdRef.current += 1;
    suppressScrollSyncRef.current = false;
    scrollSyncTokenRef.current += 1;
    const [raf1, raf2] = scrollUnblockRafsRef.current;
    if (raf1) window.cancelAnimationFrame(raf1);
    if (raf2) window.cancelAnimationFrame(raf2);
    scrollUnblockRafsRef.current = [0, 0];
    if (viewport.current) viewport.current.scrollTop = 0;
    return () => {
      clearReaderHighlights();
      const [pending1, pending2] = scrollUnblockRafsRef.current;
      if (pending1) window.cancelAnimationFrame(pending1);
      if (pending2) window.cancelAnimationFrame(pending2);
      scrollUnblockRafsRef.current = [0, 0];
    };
  }, [file]);

  const scrollToPage = useCallback((page: number, focusTarget = true) => {
    const [prev1, prev2] = scrollUnblockRafsRef.current;
    if (prev1) window.cancelAnimationFrame(prev1);
    if (prev2) window.cancelAnimationFrame(prev2);
    const token = ++scrollSyncTokenRef.current;
    suppressScrollSyncRef.current = true;
    setActivePage(page);
    const container = viewport.current;
    const target = container?.querySelector<HTMLElement>(`[id="viewer-page-${page}"]`) ?? document.getElementById(`viewer-page-${page}`);
    target?.scrollIntoView({ block: 'start', behavior: 'instant' });
    if (focusTarget) target?.focus({ preventScroll: true });
    const raf1 = window.requestAnimationFrame(() => {
      const raf2 = window.requestAnimationFrame(() => {
        if (scrollSyncTokenRef.current === token) {
          suppressScrollSyncRef.current = false;
          scrollUnblockRafsRef.current = [0, 0];
        }
      });
      scrollUnblockRafsRef.current = [0, raf2];
    });
    scrollUnblockRafsRef.current = [raf1, 0];
  }, []);

  const jumpToPageAndAnnounce = useCallback((page: number) => {
    scrollToPage(page, false);
    setStatusMessage(`Page ${page} of ${numPages}.`);
  }, [numPages, scrollToPage]);

  const commitPageJump = useCallback(() => {
    if (!isEditingPage) return;
    const parsed = parsePageJumpInput(pageInput, numPages);
    setIsEditingPage(false);
    if (parsed !== null) {
      jumpToPageAndAnnounce(parsed);
    }
  }, [isEditingPage, pageInput, numPages, jumpToPageAndAnnounce]);

  const searchMatches = useMemo(
    () => searchDocumentPages(extractedPages, searchQuery),
    [extractedPages, searchQuery],
  );

  const boundedMatchIndex = searchMatches.length > 0 ? Math.min(activeMatchIndex, searchMatches.length - 1) : 0;
  const activeMatch = searchMatches[boundedMatchIndex] ?? null;

  const openSearchBar = useCallback(() => {
    setSearchOpen(true);
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }, []);

  const closeSearchBar = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery('');
    setActiveMatchIndex(0);
    clearReaderHighlights();
    requestAnimationFrame(() => findToggleRef.current?.focus());
  }, []);

  const stepMatch = useCallback((delta: number) => {
    if (searchMatches.length === 0) return;
    const nextIndex = (boundedMatchIndex + delta + searchMatches.length) % searchMatches.length;
    setActiveMatchIndex(nextIndex);
    const targetMatch = searchMatches[nextIndex];
    if (targetMatch) {
      scrollToPage(targetMatch.pageNumber, false);
    }
  }, [boundedMatchIndex, searchMatches, scrollToPage]);

  useEffect(() => {
    if (!active || !file) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        openSearchBar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, file, openSearchBar]);

  // Keep highlights synced via the CSS Custom Highlight API across rendered text layers.
  useEffect(() => {
    const syncHighlights = () => {
      clearReaderHighlights();
      const query = searchQuery.trim();
      const HighlightCtor = typeof globalThis !== 'undefined' ? (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => { priority?: number } }).Highlight : undefined;
      const registry = typeof CSS !== 'undefined' && 'highlights' in CSS ? (CSS as unknown as { highlights?: Map<string, unknown> }).highlights : undefined;
      if (!searchOpen || !query || !HighlightCtor || !registry || !viewport.current) return;

      const lowerQuery = query.toLowerCase();
      const allRanges: Range[] = [];
      const activeRanges: Range[] = [];

      for (let pageNumber = 1; pageNumber <= numPages; pageNumber++) {
        const pageEl = document.getElementById(`viewer-page-${pageNumber}`);
        const textLayer = pageEl?.querySelector('.react-pdf__Page__textContent');
        if (!textLayer) continue;

        const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
        let node: Node | null = walker.nextNode();
        const textNodes: Text[] = [];
        let fullText = '';
        const starts: number[] = [];

        while (node) {
          if (node instanceof Text && node.data.length > 0) {
            starts.push(fullText.length);
            textNodes.push(node);
            fullText += node.data;
          }
          node = walker.nextNode();
        }

        if (!fullText) continue;
        const lowerText = fullText.toLowerCase();
        let searchPos = 0;

        const findNodeOffset = (charOffset: number): { node: Text; offset: number } | null => {
          for (let i = 0; i < textNodes.length; i++) {
            const start = starts[i];
            const end = start + textNodes[i].data.length;
            if (charOffset >= start && charOffset <= end) {
              return { node: textNodes[i], offset: charOffset - start };
            }
          }
          return null;
        };

        let matchIndexInDomPage = 0;
        while (searchPos <= lowerText.length - lowerQuery.length) {
          const idx = lowerText.indexOf(lowerQuery, searchPos);
          if (idx === -1) break;
          const startPos = findNodeOffset(idx);
          const endPos = findNodeOffset(idx + lowerQuery.length);
          if (startPos && endPos) {
            const range = new Range();
            range.setStart(startPos.node, startPos.offset);
            range.setEnd(endPos.node, endPos.offset);
            if (activeMatch && activeMatch.pageNumber === pageNumber && matchIndexInDomPage === activeMatch.matchIndexInPage) {
              activeRanges.push(range);
            } else {
              allRanges.push(range);
            }
          }
          matchIndexInDomPage += 1;
          searchPos = idx + Math.max(1, lowerQuery.length);
        }
      }

      if (allRanges.length > 0) {
        const matchesHighlight = new HighlightCtor(...allRanges);
        matchesHighlight.priority = 0;
        registry.set('pdfy-search-matches', matchesHighlight);
      }
      if (activeRanges.length > 0) {
        const activeHighlight = new HighlightCtor(...activeRanges);
        activeHighlight.priority = 1;
        registry.set('pdfy-search-active', activeHighlight);
      }
    };

    syncHighlights();
    if (!searchOpen || !searchQuery.trim() || !viewport.current) return;
    const observer = new MutationObserver(() => syncHighlights());
    observer.observe(viewport.current, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [searchOpen, searchQuery, activeMatch, numPages]);

  const handleDocumentLoad = (pdf: PdfProxyLike) => {
    setNumPages(pdf.numPages);
    if (!file) return;
    const loadedFile = file;
    const currentDocId = ++activeDocIdRef.current;
    setExtractingForFile(loadedFile);

    void (async () => {
      try {
        const outline = await pdf.getOutline().catch(() => null);
        const flatOutline = await flattenOutlineItems(outline, async dest => {
          const resolved = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
          if (!Array.isArray(resolved) || !resolved[0]) return null;
          const pageIndex = await pdf.getPageIndex(resolved[0]);
          return pageIndex + 1;
        });
        if (currentDocId !== activeDocIdRef.current) return;

        const pages: ExtractedPageText[] = [];
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
          if (currentDocId !== activeDocIdRef.current) return;
          const page = await pdf.getPage(pageNumber);
          const content = await page.getTextContent();
          const items = content.items.filter((item): item is TextItem => 'str' in item);
          pages.push({ pageNumber, text: normalizePageTextItems(items) });
        }
        if (currentDocId !== activeDocIdRef.current) return;
        setDocData({ file: loadedFile, pages, outline: flatOutline });
      } catch {
        // Keep viewer usable even if outline or text extraction fails for a malformed PDF.
      } finally {
        if (currentDocId === activeDocIdRef.current) {
          setExtractingForFile(current => (current === loadedFile ? null : current));
        }
      }
    })();
  };

  const fullPlainText = useMemo(() => buildDocumentPlainText(extractedPages), [extractedPages]);

  const handleCopyText = async () => {
    if (!fullPlainText) {
      setStatusMessage('No selectable text found in this document.');
      return;
    }
    try {
      await navigator.clipboard.writeText(fullPlainText);
      setStatusMessage(`Copied text from ${extractedPages.length} ${extractedPages.length === 1 ? 'page' : 'pages'}.`);
    } catch {
      setStatusMessage('Clipboard copy failed.');
    }
  };

  const handleDownloadText = () => {
    if (!file || !fullPlainText) return;
    const baseName = file.name.replace(/\.pdf$/i, '') || 'document';
    const blob = new Blob([fullPlainText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${baseName}.txt`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 250);
    setStatusMessage(`Downloaded ${baseName}.txt.`);
  };

  const openFile = async (getFile: () => Promise<File>) => {
    if (busy.current) return;
    busy.current = true;
    setIsOpening(true);
    setError('');
    try {
      const candidate = await getFile();
      const { accepted } = await preparePDFs([candidate]);
      if (!accepted.length) {
        setError(`Could not open “${candidate.name}”. Choose a readable PDF with at least one page and no password protection.`);
        return;
      }
      setNumPages(accepted[0].pageCount);
      setActivePage(1);
      setPageInput('1');
      setIsEditingPage(false);
      setRotation(0);
      setScale(1);
      setFocusMode(false);
      setSearchOpen(false);
      setSearchQuery('');
      setActiveMatchIndex(0);
      setStatusMessage('');
      onFileLoaded(candidate);
    } catch {
      setError('Could not open the document. Please try another PDF.');
    } finally {
      busy.current = false;
      setIsOpening(false);
    }
  };

  const toggleSidebar = (tab: 'thumbnails' | 'outline') => {
    if (sidebarOpen && sidebarTab === tab) {
      setSidebarOpen(false);
    } else {
      setSidebarTab(tab);
      setSidebarOpen(true);
    }
  };

  return (
    <Box aria-busy={isOpening} sx={{ width: '100%', flex: 1, minHeight: file ? 480 : undefined, display: 'flex', flexDirection: 'column', gap: 2 }}>
      <input ref={fileInput} aria-label="PDF to read" type="file" hidden accept="application/pdf,.pdf" disabled={isOpening} onChange={event => {
        const selected = event.target.files?.[0];
        event.target.value = '';
        if (selected) void openFile(async () => selected);
      }} />
      {error && <Alert severity="error" onClose={() => setError('')} sx={{ overflowWrap: 'anywhere' }}>{error}</Alert>}
      {!file ? (
        <Box sx={{ width: '100%', maxWidth: 800, mx: 'auto', mt: { xs: 0, md: 1.5 } }}>
          <ToolIntro icon={<DescriptionOutlined fontSize="large" />} title="Open a PDF to get started" description="Read, annotate, organize, or convert files right on your device.">
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.25, width: '100%' }}>
              <Button variant="contained" size="large" startIcon={isOpening ? <CircularProgress size={20} color="inherit" /> : <FolderOpenOutlined />} disabled={isOpening} onClick={() => fileInput.current?.click()}>
                {isOpening ? 'Opening PDF…' : 'Open PDF'}
              </Button>
              <Button variant="outlined" size="large" disabled={isOpening} onClick={() => void openFile(() => generateSamplePDF('executive-brief'))}>Try a sample PDF</Button>
            </Box>
          </ToolIntro>
          <Box component="ol" aria-label="How it works" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' }, gap: 1, p: 0, mt: 1.5, listStyle: 'none' }}>
            {[
              ['Open', 'Pick any PDF on your device'],
              ['Edit', 'Choose any tool or quick action'],
              ['Save', 'Download your updated PDF'],
            ].map(([title, description], index) => (
              <Box
                component="li"
                key={title}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.25,
                  px: 1.5,
                  py: 1.25,
                  borderRadius: '16px',
                  bgcolor: 'background.paper',
                  border: 1,
                  borderColor: 'var(--pdfy-glass-hairline)',
                }}
              >
                <Box
                  aria-hidden="true"
                  className="tabular-nums"
                  sx={{
                    width: 24,
                    height: 24,
                    borderRadius: '8px',
                    bgcolor: 'var(--pdfy-glass-active-bg)',
                    color: 'primary.main',
                    fontWeight: 700,
                    fontSize: '0.78rem',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  {index + 1}
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 700, lineHeight: 1.25 }}>{title}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.3 }}>{description}</Typography>
                </Box>
              </Box>
            ))}
          </Box>
        </Box>
      ) : (
        <>
          <Box
            className="lg-surface lg-panel"
            sx={{
              p: compactToolbar ? 1.125 : 1.5,
              borderRadius: '20px',
              display: isFocusActive ? 'none' : 'flex',
              flexDirection: 'column',
              gap: compactToolbar ? 0.875 : 1.125,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: compactToolbar ? 'nowrap' : 'wrap', minWidth: 0 }}>
              <Box
                aria-hidden="true"
                sx={{
                  width: compactToolbar ? 30 : 34,
                  height: compactToolbar ? 30 : 34,
                  borderRadius: '10px',
                  bgcolor: 'var(--pdfy-glass-active-bg)',
                  color: 'primary.main',
                  display: 'grid',
                  placeItems: 'center',
                  flexShrink: 0,
                }}
              >
                <DescriptionOutlined fontSize="small" />
              </Box>
              <Box sx={{ flex: 1, minWidth: compactToolbar ? 0 : 110, overflow: compactToolbar ? 'hidden' : 'visible', overflowWrap: compactToolbar ? 'normal' : 'anywhere' }}>
                <Typography
                  variant="body2"
                  noWrap={compactToolbar}
                  title={file.name}
                  sx={{
                    fontWeight: 700,
                    fontSize: compactToolbar ? '0.8125rem' : '0.875rem',
                    lineHeight: 1.28,
                    ...(compactToolbar && { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }),
                  }}
                >
                  {file.name}
                </Typography>
                <Typography variant="caption" color="text.secondary" className="tabular-nums">
                  {numPages} {numPages === 1 ? 'page' : 'pages'}
                </Typography>
              </Box>
              {compactToolbar ? (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
                  <Button variant="contained" size="small" startIcon={<EditOutlined />} onClick={() => onOpenInEditor(file)} sx={{ px: 1.5 }}>Edit PDF</Button>
                  <IconButton
                    aria-label="More document actions"
                    aria-haspopup="menu"
                    aria-expanded={Boolean(moreActionsAnchor)}
                    onClick={event => setMoreActionsAnchor(event.currentTarget)}
                  >
                    <MoreHoriz />
                  </IconButton>
                  <Menu
                    anchorEl={moreActionsAnchor}
                    open={Boolean(moreActionsAnchor)}
                    onClose={() => setMoreActionsAnchor(null)}
                  >
                    <MenuItem disabled={isOpening} onClick={() => { setMoreActionsAnchor(null); fileInput.current?.click(); }}>
                      <ListItemIcon><FolderOpenOutlined fontSize="small" /></ListItemIcon>
                      <ListItemText>Open another PDF</ListItemText>
                    </MenuItem>
                    <MenuItem onClick={() => { setMoreActionsAnchor(null); setRotation(value => (value + 90) % 360); }}>
                      <ListItemIcon><RotateRight fontSize="small" /></ListItemIcon>
                      <ListItemText>Rotate view clockwise</ListItemText>
                    </MenuItem>
                    <MenuItem disabled={isExtractingText || !fullPlainText} onClick={() => { setMoreActionsAnchor(null); void handleCopyText(); }}>
                      <ListItemIcon><ContentCopy fontSize="small" /></ListItemIcon>
                      <ListItemText>Copy text</ListItemText>
                    </MenuItem>
                    <MenuItem disabled={isExtractingText || !fullPlainText} onClick={() => { setMoreActionsAnchor(null); handleDownloadText(); }}>
                      <ListItemIcon><DownloadOutlined fontSize="small" /></ListItemIcon>
                      <ListItemText>Download .txt</ListItemText>
                    </MenuItem>
                    {onOpenInForms && (
                      <MenuItem onClick={() => { setMoreActionsAnchor(null); onOpenInForms(file); }}>
                        <ListItemIcon><AssignmentOutlined fontSize="small" /></ListItemIcon>
                        <ListItemText>Fill forms</ListItemText>
                      </MenuItem>
                    )}
                    {onOpenInPrint && (
                      <MenuItem onClick={() => { setMoreActionsAnchor(null); onOpenInPrint(file); }}>
                        <ListItemIcon><PrintOutlined fontSize="small" /></ListItemIcon>
                        <ListItemText>Print PDF</ListItemText>
                      </MenuItem>
                    )}
                    {onOpenInSplit && (
                      <MenuItem onClick={() => { setMoreActionsAnchor(null); onOpenInSplit(file); }}>
                        <ListItemIcon><CallSplit fontSize="small" /></ListItemIcon>
                        <ListItemText>Split PDF</ListItemText>
                      </MenuItem>
                    )}
                    {onOpenInCompress && (
                      <MenuItem onClick={() => { setMoreActionsAnchor(null); onOpenInCompress(file); }}>
                        <ListItemIcon><CompressOutlined fontSize="small" /></ListItemIcon>
                        <ListItemText>Compress PDF</ListItemText>
                      </MenuItem>
                    )}
                    {onOpenInBookmarks && (
                      <MenuItem onClick={() => { setMoreActionsAnchor(null); onOpenInBookmarks(file); }}>
                        <ListItemIcon><BookmarksOutlined fontSize="small" /></ListItemIcon>
                        <ListItemText>Edit bookmarks</ListItemText>
                      </MenuItem>
                    )}
                    {onOpenInCompare && (
                      <MenuItem onClick={() => { setMoreActionsAnchor(null); onOpenInCompare(file); }}>
                        <ListItemIcon><CompareArrowsOutlined fontSize="small" /></ListItemIcon>
                        <ListItemText>Compare PDF</ListItemText>
                      </MenuItem>
                    )}
                    <MenuItem onClick={() => { setMoreActionsAnchor(null); onOpenInOrganizer(file); }}>
                      <ListItemIcon><DashboardCustomizeOutlined fontSize="small" /></ListItemIcon>
                      <ListItemText>Organize pages</ListItemText>
                    </MenuItem>
                    {onOpenInInspect && (
                      <MenuItem onClick={() => { setMoreActionsAnchor(null); onOpenInInspect(file); }}>
                        <ListItemIcon><InfoOutlined fontSize="small" /></ListItemIcon>
                        <ListItemText>PDF info</ListItemText>
                      </MenuItem>
                    )}
                  </Menu>
                </Box>
              ) : (
                <Button variant="outlined" size="small" disabled={isOpening} startIcon={<FolderOpenOutlined />} onClick={() => fileInput.current?.click()}>Open another PDF</Button>
              )}
            </Box>
            <Divider sx={{ borderColor: 'var(--pdfy-glass-hairline)' }} />
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, flexWrap: compactToolbar ? 'nowrap' : 'wrap', flexDirection: compactToolbar ? 'column' : 'row' }}>
              <Box
                role="group"
                aria-label="View controls"
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.25,
                  width: compactToolbar ? '100%' : 'auto',
                  py: 0.5,
                  flexWrap: compactToolbar ? 'nowrap' : 'wrap',
                  overflowX: compactToolbar ? 'auto' : 'visible',
                  scrollbarWidth: 'none',
                  '&::-webkit-scrollbar': { display: 'none' },
                }}
              >
                <Tooltip title="Page thumbnails">
                  <IconButton
                    aria-label="Page thumbnails"
                    aria-pressed={sidebarOpen && sidebarTab === 'thumbnails'}
                    onClick={() => toggleSidebar('thumbnails')}
                    color={sidebarOpen && sidebarTab === 'thumbnails' ? 'primary' : 'default'}
                    sx={{
                      flexShrink: 0,
                      bgcolor: sidebarOpen && sidebarTab === 'thumbnails' ? 'var(--pdfy-glass-active-bg)' : 'transparent',
                      boxShadow: sidebarOpen && sidebarTab === 'thumbnails' ? 'var(--pdfy-glass-active-shadow)' : 'none',
                    }}
                  >
                    <ViewSidebarOutlined />
                  </IconButton>
                </Tooltip>
                <Tooltip title="Document outline">
                  <IconButton
                    aria-label="Document outline"
                    aria-pressed={sidebarOpen && sidebarTab === 'outline'}
                    onClick={() => toggleSidebar('outline')}
                    color={sidebarOpen && sidebarTab === 'outline' ? 'primary' : 'default'}
                    sx={{
                      flexShrink: 0,
                      bgcolor: sidebarOpen && sidebarTab === 'outline' ? 'var(--pdfy-glass-active-bg)' : 'transparent',
                      boxShadow: sidebarOpen && sidebarTab === 'outline' ? 'var(--pdfy-glass-active-shadow)' : 'none',
                    }}
                  >
                    <TocOutlined />
                  </IconButton>
                </Tooltip>
                <Tooltip title="Find in document (Ctrl+F)">
                  <IconButton
                    ref={findToggleRef}
                    aria-label="Find in document"
                    aria-pressed={searchOpen}
                    onClick={() => (searchOpen ? closeSearchBar() : openSearchBar())}
                    color={searchOpen ? 'primary' : 'default'}
                    sx={{
                      flexShrink: 0,
                      bgcolor: searchOpen ? 'var(--pdfy-glass-active-bg)' : 'transparent',
                      boxShadow: searchOpen ? 'var(--pdfy-glass-active-shadow)' : 'none',
                    }}
                  >
                    <SearchOutlined />
                  </IconButton>
                </Tooltip>
                <Box
                  role="group"
                  aria-label="Zoom controls"
                  className="lg-segmented"
                  sx={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, mx: 0.375 }}
                >
                  <IconButton
                    aria-label="Zoom out"
                    size="small"
                    disabled={scale <= 0.5}
                    onClick={() => setScale(value => Math.max(0.5, value - 0.25))}
                    sx={{ minWidth: 36, minHeight: 36, '@media (pointer: coarse)': { minWidth: 44, minHeight: 44 } }}
                  >
                    <ZoomOut fontSize="small" />
                  </IconButton>
                  <Button
                    size="small"
                    aria-label={`${Math.round(scale * 100)}% zoom, fit page width`}
                    onClick={() => setScale(1)}
                    className="tabular-nums"
                    sx={{
                      minWidth: 50,
                      minHeight: 36,
                      px: 0.75,
                      flexShrink: 0,
                      borderRadius: 999,
                      color: 'text.primary',
                      fontWeight: 600,
                      '@media (pointer: coarse)': { minHeight: 44 },
                    }}
                  >
                    {Math.round(scale * 100)}%
                  </Button>
                  <IconButton
                    aria-label="Zoom in"
                    size="small"
                    disabled={scale >= 2.5}
                    onClick={() => setScale(value => Math.min(2.5, value + 0.25))}
                    sx={{ minWidth: 36, minHeight: 36, '@media (pointer: coarse)': { minWidth: 44, minHeight: 44 } }}
                  >
                    <ZoomIn fontSize="small" />
                  </IconButton>
                </Box>
                <IconButton aria-label="Rotate view clockwise" onClick={() => setRotation(value => (value + 90) % 360)} sx={{ flexShrink: 0 }}>
                  <RotateRight />
                </IconButton>
                {!compactToolbar && (
                  <Tooltip title={canSpread ? 'Two-page spread' : 'Two-page spread requires 2+ pages on a wider screen'}>
                    <span>
                      <IconButton
                        aria-label="Two-page spread"
                        aria-pressed={effectiveSpreadMode === 'spread'}
                        disabled={!canSpread}
                        color={effectiveSpreadMode === 'spread' ? 'primary' : 'default'}
                        onClick={() => setSpreadMode(current => (current === 'spread' ? 'single' : 'spread'))}
                        sx={{
                          flexShrink: 0,
                          bgcolor: effectiveSpreadMode === 'spread' ? 'var(--pdfy-glass-active-bg)' : 'transparent',
                          boxShadow: effectiveSpreadMode === 'spread' ? 'var(--pdfy-glass-active-shadow)' : 'none',
                        }}
                      >
                        <MenuBookOutlined />
                      </IconButton>
                    </span>
                  </Tooltip>
                )}
                <Tooltip title="Focus reading mode">
                  <IconButton
                    ref={focusToggleRef}
                    aria-label="Focus reading mode"
                    aria-pressed={isFocusActive}
                    color={isFocusActive ? 'primary' : 'default'}
                    onClick={enterFocusMode}
                    sx={{ flexShrink: 0 }}
                  >
                    <FullscreenOutlined />
                  </IconButton>
                </Tooltip>
                {numPages > 1 && (
                  <Box
                    role="group"
                    aria-label="Page navigation"
                    className="lg-segmented"
                    sx={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, mx: 0.375, pr: 0.25 }}
                  >
                    <Tooltip title="Previous page">
                      <span>
                        <IconButton
                          ref={prevPageButtonRef}
                          aria-label="Previous page"
                          size="small"
                          disabled={activePage <= 1}
                          onPointerDown={() => {
                            skipBlurCommitRef.current = true;
                          }}
                          onClick={() => {
                            const nextPage = Math.max(1, activePage - 1);
                            const wasFocused = document.activeElement === prevPageButtonRef.current;
                            setIsEditingPage(false);
                            jumpToPageAndAnnounce(nextPage);
                            if (wasFocused && nextPage <= 1) {
                              requestAnimationFrame(() => nextPageButtonRef.current?.focus());
                            }
                          }}
                          sx={{ minWidth: 36, minHeight: 36, '@media (pointer: coarse)': { minWidth: 44, minHeight: 44 } }}
                        >
                          <NavigateBefore fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                    <Box
                      component="input"
                      type="text"
                      inputMode="numeric"
                      aria-label="Current page"
                      value={displayedPageInput}
                      onFocus={event => {
                        skipBlurCommitRef.current = false;
                        setPageInput(String(activePage));
                        setIsEditingPage(false);
                        event.currentTarget.select();
                      }}
                      onChange={event => {
                        setPageInput(event.target.value);
                        setIsEditingPage(true);
                      }}
                      onBlur={() => {
                        if (skipBlurCommitRef.current) {
                          skipBlurCommitRef.current = false;
                          setIsEditingPage(false);
                          return;
                        }
                        commitPageJump();
                      }}
                      onKeyDown={event => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          commitPageJump();
                        } else if (event.key === 'Escape') {
                          event.preventDefault();
                          skipBlurCommitRef.current = true;
                          setPageInput(String(activePage));
                          setIsEditingPage(false);
                          event.currentTarget.blur();
                        }
                      }}
                      className="tabular-nums"
                      sx={{
                        width: `${Math.max(2.8, String(numPages).length + 1.5)}ch`,
                        minWidth: 36,
                        minHeight: 32,
                        px: 0.5,
                        py: 0.25,
                        border: '1px solid',
                        borderColor: 'text.secondary',
                        borderRadius: '8px',
                        bgcolor: 'background.paper',
                        color: 'text.primary',
                        font: 'inherit',
                        fontSize: '0.8125rem',
                        fontWeight: 600,
                        textAlign: 'center',
                        outlineOffset: '2px',
                        '@media (pointer: coarse)': { minHeight: 44 },
                        '@media (forced-colors: active)': { borderColor: 'CanvasText' },
                      }}
                    />
                    <Typography
                      variant="caption"
                      className="tabular-nums"
                      sx={{ px: 0.5, fontWeight: 600, color: 'text.secondary', whiteSpace: 'nowrap', userSelect: 'none' }}
                    >
                      / {numPages}
                    </Typography>
                    <Tooltip title="Next page">
                      <span>
                        <IconButton
                          ref={nextPageButtonRef}
                          aria-label="Next page"
                          size="small"
                          disabled={activePage >= numPages}
                          onPointerDown={() => {
                            skipBlurCommitRef.current = true;
                          }}
                          onClick={() => {
                            const nextPage = Math.min(numPages, activePage + 1);
                            const wasFocused = document.activeElement === nextPageButtonRef.current;
                            setIsEditingPage(false);
                            jumpToPageAndAnnounce(nextPage);
                            if (wasFocused && nextPage >= numPages) {
                              requestAnimationFrame(() => prevPageButtonRef.current?.focus());
                            }
                          }}
                          sx={{ minWidth: 36, minHeight: 36, '@media (pointer: coarse)': { minWidth: 44, minHeight: 44 } }}
                        >
                          <NavigateNext fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                  </Box>
                )}
              </Box>
              <Box
                sx={{
                  display: 'flex',
                  gap: 0.75,
                  width: compactToolbar ? '100%' : 'auto',
                  py: 0.5,
                  flexWrap: compactToolbar ? 'nowrap' : 'wrap',
                  overflowX: compactToolbar ? 'auto' : 'visible',
                  pr: compactToolbar ? 2 : 0,
                  ...(compactToolbar && {
                    WebkitMaskImage: 'linear-gradient(to right, #000 0%, #000 90%, transparent 100%)',
                    maskImage: 'linear-gradient(to right, #000 0%, #000 90%, transparent 100%)',
                  }),
                  scrollbarWidth: 'none',
                  '&::-webkit-scrollbar': { display: 'none' },
                  '& > button': { flexShrink: 0, whiteSpace: 'nowrap' },
                }}
              >
                {!compactToolbar && (
                  <>
                    <Button variant="outlined" size="small" startIcon={<ContentCopy />} disabled={isExtractingText || !fullPlainText} onClick={() => void handleCopyText()}>Copy text</Button>
                    <Button variant="outlined" size="small" startIcon={<DownloadOutlined />} disabled={isExtractingText || !fullPlainText} onClick={handleDownloadText}>Download .txt</Button>
                  </>
                )}
                {onOpenInForms && <Button variant="outlined" size="small" startIcon={<AssignmentOutlined />} onClick={() => onOpenInForms(file)}>Fill forms</Button>}
                {onOpenInSplit && <Button variant="outlined" size="small" startIcon={<CallSplit />} onClick={() => onOpenInSplit(file)}>Split PDF</Button>}
                {onOpenInBookmarks && <Button variant="outlined" size="small" startIcon={<BookmarksOutlined />} onClick={() => onOpenInBookmarks(file)}>Edit bookmarks</Button>}
                {onOpenInCompare && <Button variant="outlined" size="small" startIcon={<CompareArrowsOutlined />} onClick={() => onOpenInCompare(file)}>Compare PDF</Button>}
                <Button variant="outlined" size="small" startIcon={<DashboardCustomizeOutlined />} onClick={() => onOpenInOrganizer(file)}>Organize pages</Button>
                {onOpenInCompress && <Button variant="outlined" size="small" startIcon={<CompressOutlined />} onClick={() => onOpenInCompress(file)}>Compress PDF</Button>}
                {onOpenInPrint && <Button variant="outlined" size="small" startIcon={<PrintOutlined />} onClick={() => onOpenInPrint(file)}>Print PDF</Button>}
                {onOpenInInspect && <Button variant="outlined" size="small" startIcon={<InfoOutlined />} onClick={() => onOpenInInspect(file)}>PDF info</Button>}
                {!compactToolbar && (
                  <Button variant="contained" size="small" startIcon={<EditOutlined />} onClick={() => onOpenInEditor(file)}>Edit PDF</Button>
                )}
              </Box>
            </Box>
            {searchOpen && (
              <>
                <Divider sx={{ borderColor: 'var(--pdfy-glass-hairline)' }} />
                <Box role="search" aria-label="Find in document" sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <TextField
                      inputRef={searchInputRef}
                      size="small"
                      label="Find in document"
                      placeholder="Search text…"
                      value={searchQuery}
                      onChange={event => {
                        const value = event.target.value;
                        setSearchQuery(value);
                        setActiveMatchIndex(0);
                        const nextMatches = searchDocumentPages(extractedPages, value);
                        if (nextMatches[0]) {
                          scrollToPage(nextMatches[0].pageNumber, false);
                        }
                      }}
                      onKeyDown={event => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          stepMatch(event.shiftKey ? -1 : 1);
                        } else if (event.key === 'Escape') {
                          event.preventDefault();
                          closeSearchBar();
                        }
                      }}
                      slotProps={{
                        input: {
                          startAdornment: (
                            <InputAdornment position="start">
                              <SearchOutlined fontSize="small" />
                            </InputAdornment>
                          ),
                        },
                      }}
                      sx={{ flex: '1 1 200px', minWidth: 0, '& .MuiOutlinedInput-root': { borderRadius: '14px', bgcolor: 'var(--pdfy-glass-subtle)' } }}
                    />
                    <Typography variant="body2" color="text.secondary" className="tabular-nums" sx={{ minWidth: 88, textAlign: 'center' }}>
                      {isExtractingText
                        ? 'Indexing…'
                        : !searchQuery.trim()
                          ? 'Type to find'
                          : searchMatches.length === 0
                            ? '0 matches'
                            : `${boundedMatchIndex + 1} / ${searchMatches.length}`}
                    </Typography>
                    <Box sx={{ display: 'flex', alignItems: 'center' }}>
                      <IconButton aria-label="Previous match" disabled={searchMatches.length === 0} onClick={() => stepMatch(-1)}>
                        <KeyboardArrowUp />
                      </IconButton>
                      <IconButton aria-label="Next match" disabled={searchMatches.length === 0} onClick={() => stepMatch(1)}>
                        <KeyboardArrowDown />
                      </IconButton>
                      <IconButton aria-label="Close find bar" onClick={closeSearchBar}>
                        <Close />
                      </IconButton>
                    </Box>
                  </Box>
                  {activeMatch && (
                    <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                      <Box component="span" className="tabular-nums" sx={{ fontWeight: 700, color: 'text.primary', mr: 0.75 }}>
                        Page {activeMatch.pageNumber}:
                      </Box>
                      {activeMatch.snippetPrefix}
                      <mark className="pdfy-search-snippet-mark">{activeMatch.snippetMatch}</mark>
                      {activeMatch.snippetSuffix}
                    </Typography>
                  )}
                </Box>
              </>
            )}
          </Box>
          <Typography role="status" className="sr-only">
            {statusMessage || (searchOpen && searchQuery.trim() ? (searchMatches.length === 0 ? `No matches for ${searchQuery.trim()}` : `Match ${boundedMatchIndex + 1} of ${searchMatches.length} on page ${activeMatch?.pageNumber}`) : '')}
          </Typography>
          <Box
            ref={readerStageRef}
            className={isFocusActive ? 'pdfy-reader-focus' : undefined}
            data-focus-mode={isFocusActive ? 'true' : 'false'}
            sx={{ flex: 1, minHeight: 320, display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 2 }}
          >
            {sidebarOpen && !isFocusActive && (
              <Box
                className="lg-surface lg-panel"
                sx={{
                  width: { xs: '100%', sm: 216 },
                  flexShrink: 0,
                  maxHeight: { xs: 240, sm: 600 },
                  borderRadius: '18px',
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                }}
              >
                <Box sx={{ p: 1.25, pb: 1, flexShrink: 0 }}>
                  <Box role="group" aria-label="Sidebar view" className="lg-segmented" sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0.375 }}>
                    <Button
                      size="small"
                      aria-pressed={sidebarTab === 'thumbnails'}
                      variant="text"
                      onClick={() => setSidebarTab('thumbnails')}
                      sx={{
                        minWidth: 0,
                        minHeight: 34,
                        px: 1,
                        borderRadius: 999,
                        color: sidebarTab === 'thumbnails' ? 'primary.main' : 'text.primary',
                        fontWeight: sidebarTab === 'thumbnails' ? 650 : 500,
                        '@media (pointer: coarse)': { minHeight: 44 },
                      }}
                    >
                      Pages
                    </Button>
                    <Button
                      size="small"
                      aria-pressed={sidebarTab === 'outline'}
                      variant="text"
                      onClick={() => setSidebarTab('outline')}
                      sx={{
                        minWidth: 0,
                        minHeight: 34,
                        px: 1,
                        borderRadius: 999,
                        color: sidebarTab === 'outline' ? 'primary.main' : 'text.primary',
                        fontWeight: sidebarTab === 'outline' ? 650 : 500,
                        '@media (pointer: coarse)': { minHeight: 44 },
                      }}
                    >
                      Outline
                    </Button>
                  </Box>
                </Box>
                <Box className="pdfy-scroll-region" sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 1.25, pb: 1.25 }}>
                  {sidebarTab === 'thumbnails' ? (
                    <Document key={getStableFileKey(file)} options={pdfDocumentOptions} file={file} loading="" error="" className="reader-thumbnails">
                      <Box sx={{ display: 'flex', flexDirection: { xs: 'row', sm: 'column' }, gap: 1.5 }}>
                        {Array.from({ length: numPages }, (_, index) => (
                          <Box
                            component="button"
                            type="button"
                            key={index}
                            aria-label={`Go to page ${index + 1}`}
                            aria-current={activePage === index + 1 ? 'page' : undefined}
                            onPointerDown={() => {
                              skipBlurCommitRef.current = true;
                            }}
                            onClick={() => scrollToPage(index + 1)}
                            sx={{
                              p: 0.625,
                              borderRadius: '12px',
                              border: '2px solid',
                              borderColor: activePage === index + 1 ? 'primary.main' : 'var(--pdfy-glass-hairline)',
                              bgcolor: 'background.paper',
                              color: 'text.primary',
                              cursor: 'pointer',
                              flexShrink: 0,
                              boxShadow: activePage === index + 1
                                ? 'var(--pdfy-glass-active-shadow)'
                                : '0 2px 8px -2px rgba(15, 23, 42, 0.12)',
                            }}
                          >
                            <ViewerPage pageNumber={index + 1} width={110} viewRotation={rotation} renderTextLayer={false} renderAnnotationLayer={false} />
                            <Typography variant="caption" component="span" className="tabular-nums">Page {index + 1}</Typography>
                          </Box>
                        ))}
                      </Box>
                    </Document>
                  ) : outlineItems.length === 0 ? (
                    <Typography variant="caption" color="text.secondary">
                      This PDF has no embedded bookmarks. Use Pages or Find to navigate.
                    </Typography>
                  ) : (
                    <Box component="ul" aria-label="Document outline" sx={{ m: 0, p: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                      {outlineItems.map(item => (
                        <Box component="li" key={item.id}>
                          <Button
                            size="small"
                            disabled={item.pageNumber === null}
                            onPointerDown={() => {
                              skipBlurCommitRef.current = true;
                            }}
                            onClick={() => item.pageNumber !== null && scrollToPage(item.pageNumber)}
                            sx={{
                              width: '100%',
                              justifyContent: 'space-between',
                              textAlign: 'left',
                              borderRadius: '10px',
                              pl: `${8 + Math.min(item.depth, 3) * 10}px`,
                              pr: 1,
                              py: 0.75,
                              minHeight: 36,
                              color: 'text.primary',
                              fontWeight: item.depth === 0 ? 600 : 400,
                            }}
                          >
                            <Box component="span" sx={{ overflowWrap: 'anywhere', mr: 1 }}>{item.title}</Box>
                            {item.pageNumber !== null && (
                              <Box component="span" className="tabular-nums" sx={{ color: 'text.secondary', fontSize: '0.75rem', flexShrink: 0 }}>
                                p.{item.pageNumber}
                              </Box>
                            )}
                          </Button>
                        </Box>
                      ))}
                    </Box>
                  )}
                </Box>
              </Box>
            )}
            <Box
              ref={viewport}
              role="region"
              aria-label="PDF pages"
              tabIndex={0}
              className="pdfy-workbench-mat pdfy-scroll-region"
              data-layout-mode={effectiveSpreadMode}
              sx={{
                flex: 1,
                minWidth: 0,
                overflow: 'auto',
                maxHeight: isFocusActive ? '100%' : 'calc(100dvh - 220px)',
                minHeight: 360,
                p: 2,
                pb: isFocusActive ? 10 : 2,
                borderRadius: '18px',
                position: 'relative',
              }}
            >
              <div className="pdfy-reader-progress-track" aria-hidden="true">
                <div
                  ref={progressBarRef}
                  className="pdfy-reader-progress-bar"
                  data-testid="reader-progress-bar"
                  aria-hidden="true"
                />
              </div>
              <Document key={getStableFileKey(file)} options={pdfDocumentOptions} file={file} onLoadSuccess={handleDocumentLoad} onLoadError={() => setError('This PDF could not be displayed. Try opening another PDF.')} loading={<CircularProgress aria-label="Loading PDF pages" />} error="">
                {pageSpreads.map((row, rowIndex) => (
                  <Box
                    key={row.join('-')}
                    data-spread-row={rowIndex}
                    sx={{
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'flex-start',
                      gap: row.length > 1 ? 2 : 0,
                      width: 'max-content',
                      mx: 'auto',
                      mb: 3,
                    }}
                  >
                    {row.map(pageNumber => (
                      <Box
                        id={`viewer-page-${pageNumber}`}
                        role="group"
                        tabIndex={-1}
                        aria-label={`Page ${pageNumber}`}
                        key={pageNumber}
                        onClick={() => setActivePage(pageNumber)}
                        sx={{
                          width: 'max-content',
                          boxShadow: 'var(--lg-page-shadow)',
                          borderRadius: '3px',
                          overflow: 'hidden',
                          bgcolor: '#FFFFFF',
                        }}
                      >
                        <ViewerPage
                          pageNumber={pageNumber}
                          width={computePageRenderWidth(viewportWidth, scale, row.length)}
                          viewRotation={rotation}
                          renderTextLayer
                          renderAnnotationLayer
                        />
                      </Box>
                    ))}
                  </Box>
                ))}
              </Document>
            </Box>
            {isFocusActive && (
              <Box
                sx={{
                  position: 'fixed',
                  left: 0,
                  right: 0,
                  bottom: 'max(16px, env(safe-area-inset-bottom, 0px))',
                  zIndex: 1260,
                  display: 'flex',
                  justifyContent: 'center',
                  px: 1.5,
                  pointerEvents: 'none',
                }}
              >
                <Box
                  role="toolbar"
                  aria-label="Focus reading controls"
                  className="lg-surface lg-pill lg-interactive"
                  sx={{
                    pointerEvents: 'auto',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.375,
                    maxWidth: '100%',
                    p: '4px 5px 4px 12px',
                  }}
                >
                  <Typography variant="caption" className="tabular-nums" sx={{ pr: 0.5, fontWeight: 700, color: 'text.primary', whiteSpace: 'nowrap' }}>
                    Page {activePage} / {numPages}
                  </Typography>
                  <IconButton aria-label="Zoom out" size="small" disabled={scale <= 0.5} onClick={() => setScale(value => Math.max(0.5, value - 0.25))}>
                    <ZoomOut fontSize="small" />
                  </IconButton>
                  <IconButton aria-label="Zoom in" size="small" disabled={scale >= 2.5} onClick={() => setScale(value => Math.min(2.5, value + 0.25))}>
                    <ZoomIn fontSize="small" />
                  </IconButton>
                  {canSpread && (
                    <IconButton
                      aria-label="Two-page spread"
                      aria-pressed={effectiveSpreadMode === 'spread'}
                      size="small"
                      color={effectiveSpreadMode === 'spread' ? 'primary' : 'default'}
                      onClick={() => setSpreadMode(current => (current === 'spread' ? 'single' : 'spread'))}
                    >
                      <MenuBookOutlined fontSize="small" />
                    </IconButton>
                  )}
                  <Button
                    size="small"
                    variant="contained"
                    startIcon={<FullscreenExitOutlined fontSize="small" />}
                    onClick={exitFocusMode}
                    sx={{ borderRadius: 999, px: { xs: 1.25, sm: 1.75 }, whiteSpace: 'nowrap', flexShrink: 0 }}
                  >
                    Exit focus
                  </Button>
                </Box>
              </Box>
            )}
          </Box>
        </>
      )}
    </Box>
  );
}
