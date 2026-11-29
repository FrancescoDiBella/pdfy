import { Suspense, lazy, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Typography } from '@mui/material';
import { DescriptionOutlined, FolderOpenOutlined } from '@mui/icons-material';
import ToolIntro from './ToolIntro';
import ChunkErrorBoundary from './ChunkErrorBoundary';

const PDFViewerDocument = lazy(() => import('./PDFViewerDocument'));

function preloadViewerDocument() {
  void import('./PDFViewerDocument').catch(() => {});
}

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

const validatedCounts = new WeakMap<File, number>();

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
  const [isOpening, setIsOpening] = useState(false);
  const [error, setError] = useState('');
  const [prevFile, setPrevFile] = useState<File | null>(file);
  const fileInput = useRef<HTMLInputElement>(null);
  const busy = useRef(false);

  if (prevFile !== file) {
    setPrevFile(file);
    if (error) setError('');
  }

  const openFile = async (getFile: () => Promise<File>) => {
    if (busy.current) return;
    busy.current = true;
    setIsOpening(true);
    setError('');
    try {
      const [candidate, { preparePDFs }] = await Promise.all([
        getFile(),
        import('../utils/pdfMerge'),
      ]);
      const { accepted } = await preparePDFs([candidate]);
      if (!accepted.length) {
        setError(`Could not open “${candidate.name}”. Choose a readable PDF with at least one page and no password protection.`);
        return;
      }
      validatedCounts.set(candidate, accepted[0].pageCount);
      onFileLoaded(candidate);
    } catch {
      setError('Could not open the document. Please try another PDF.');
    } finally {
      busy.current = false;
      setIsOpening(false);
    }
  };

  const openSample = () => {
    void openFile(async () => {
      const { generateSamplePDF } = await import('../utils/pdfSamples');
      return await generateSamplePDF('executive-brief');
    });
  };

  return (
    <Box aria-busy={isOpening} sx={{ width: '100%', flex: 1, minHeight: file ? 480 : undefined, display: 'flex', flexDirection: 'column', gap: 2 }}>
      <input
        ref={fileInput}
        aria-label="PDF to read"
        type="file"
        hidden
        accept="application/pdf,.pdf"
        disabled={isOpening}
        onChange={event => {
          const selected = event.target.files?.[0];
          event.target.value = '';
          if (selected) void openFile(async () => selected);
        }}
      />
      {error && <Alert severity="error" onClose={() => setError('')} sx={{ overflowWrap: 'anywhere' }}>{error}</Alert>}
      {!file ? (
        <Box sx={{ width: '100%', maxWidth: 800, mx: 'auto', mt: { xs: 0, md: 1.5 } }}>
          <ToolIntro icon={<DescriptionOutlined fontSize="large" />} title="Open a PDF to get started" description="Read, annotate, organize, or convert files right on your device.">
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.25, width: '100%' }}>
              <Button
                variant="contained"
                size="large"
                startIcon={isOpening ? <CircularProgress size={20} color="inherit" /> : <FolderOpenOutlined />}
                disabled={isOpening}
                onPointerEnter={preloadViewerDocument}
                onFocus={preloadViewerDocument}
                onClick={() => fileInput.current?.click()}
              >
                {isOpening ? 'Opening PDF…' : 'Open PDF'}
              </Button>
              <Button
                variant="outlined"
                size="large"
                disabled={isOpening}
                onPointerEnter={preloadViewerDocument}
                onFocus={preloadViewerDocument}
                onClick={openSample}
              >
                Try a sample PDF
              </Button>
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
        <ChunkErrorBoundary fallbackMessage="Could not load the PDF reader. Please retry.">
          <Suspense
            fallback={
              <Box role="status" sx={{ py: 6, flex: 1, display: 'grid', placeItems: 'center' }}>
                <Typography className="sr-only">Loading PDF viewer…</Typography>
                <CircularProgress aria-label="Loading PDF viewer" />
              </Box>
            }
          >
            <PDFViewerDocument
              file={file}
              initialPageCount={validatedCounts.get(file)}
              active={active}
              isOpening={isOpening}
              onRequestOpenFile={() => fileInput.current?.click()}
              onReportError={setError}
              onOpenInEditor={onOpenInEditor}
              onOpenInForms={onOpenInForms}
              onOpenInOrganizer={onOpenInOrganizer}
              onOpenInSplit={onOpenInSplit}
              onOpenInBookmarks={onOpenInBookmarks}
              onOpenInPrint={onOpenInPrint}
              onOpenInCompress={onOpenInCompress}
              onOpenInCompare={onOpenInCompare}
              onOpenInInspect={onOpenInInspect}
            />
          </Suspense>
        </ChunkErrorBoundary>
      )}
    </Box>
  );
}
