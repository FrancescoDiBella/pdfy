import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const INITIAL_GZIP_BUDGET_BYTES = 260 * 1024;
const FORBIDDEN_INITIAL_CHUNKS = [
  'vendor-pdfjs',
  'vendor-pdflib',
  'PDFViewerDocument',
  'pdfMerge',
  'pdfSamples',
];

function extractAttribute(tag, attrName) {
  const match = new RegExp(`\\b${attrName}=(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : '';
}

function toDistAssetRelativePath(rawUrl) {
  const url = new URL(rawUrl, 'https://example.invalid/');
  if (url.origin !== 'https://example.invalid') return null;
  const pathname = url.pathname.replace(/^\/+/, '');
  const assetsMarker = 'assets/';
  const idx = pathname.indexOf(assetsMarker);
  if (idx !== -1) {
    return pathname.slice(idx);
  }
  return pathname;
}

function extractInitialAssetPaths(html) {
  const paths = new Set();

  for (const match of html.matchAll(/<script\b[^>]*>/gi)) {
    const src = extractAttribute(match[0], 'src');
    if (!src) continue;
    const rel = toDistAssetRelativePath(src);
    if (!rel) continue;
    assert.match(rel, /^assets\//, `Unexpected initial local script outside assets/: ${src}`);
    paths.add(rel);
  }

  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const relAttr = extractAttribute(match[0], 'rel').toLowerCase();
    const tokens = relAttr.split(/\s+/).filter(Boolean);
    if (!tokens.some(token => token === 'preload' || token === 'modulepreload' || token === 'stylesheet')) {
      continue;
    }
    const href = extractAttribute(match[0], 'href');
    if (!href) continue;
    const rel = toDistAssetRelativePath(href);
    if (!rel || !rel.startsWith('assets/')) continue;
    paths.add(rel);
  }

  return [...paths];
}

function extractStaticModuleSpecifiers(jsCode) {
  const specifiers = [];
  const staticImportExportRe = /(?:^|[\n;])\s*(?:import|export)\b[\s\S]*?\bfrom\s*["']([^"']+)["']|(?:^|[\n;])\s*import\s*["']([^"']+)["']/g;
  for (const match of jsCode.matchAll(staticImportExportRe)) {
    specifiers.push(match[1] ?? match[2]);
  }
  return specifiers;
}

test('initial index.html defers PDF.js and pdf-lib off the critical startup path', async () => {
  const html = await readFile('dist/index.html', 'utf8');
  const initialAssets = extractInitialAssetPaths(html);
  assert.ok(initialAssets.length > 0, 'Expected at least one initial bundled asset in dist/index.html');

  const visited = new Set();
  const queue = initialAssets.filter(asset => asset.endsWith('.js'));
  while (queue.length > 0) {
    const rel = queue.shift();
    if (!rel || visited.has(rel)) continue;
    visited.add(rel);

    for (const forbidden of FORBIDDEN_INITIAL_CHUNKS) {
      assert.ok(!rel.includes(forbidden), `Initial static graph must not reference ${forbidden}: ${rel}`);
    }

    const code = await readFile(path.join('dist', rel), 'utf8');
    assert.ok(!code.includes('pdf.worker.min'), `PDF.js worker URL must not be in initial static chunk: ${rel}`);

    for (const spec of extractStaticModuleSpecifiers(code)) {
      if (!spec.startsWith('./') && !spec.startsWith('../')) continue;
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      assert.ok(resolved.startsWith('assets/'), `Unexpected initial static import target: ${resolved}`);
      if (resolved.endsWith('.js') && !visited.has(resolved)) {
        queue.push(resolved);
      }
    }
  }

  let totalGzipBytes = 0;
  for (const rel of new Set([...initialAssets, ...visited])) {
    const content = await readFile(path.join('dist', rel));
    totalGzipBytes += gzipSync(content).byteLength;
    for (const forbidden of FORBIDDEN_INITIAL_CHUNKS) {
      assert.ok(!rel.includes(forbidden), `Initial asset must not include ${forbidden}: ${rel}`);
    }
  }

  assert.ok(
    totalGzipBytes <= INITIAL_GZIP_BUDGET_BYTES,
    `Initial gzip asset weight ${(totalGzipBytes / 1024).toFixed(1)} KB exceeds ${(INITIAL_GZIP_BUDGET_BYTES / 1024).toFixed(0)} KB budget`,
  );
});

test('service worker still precaches deferred PDF engines and lazy viewer chunk for offline use', async () => {
  const sw = await readFile('dist/sw.js', 'utf8');
  const assetFiles = await readdir('dist/assets');

  for (const prefix of FORBIDDEN_INITIAL_CHUNKS) {
    const matching = assetFiles.filter(name => name.startsWith(prefix) && /\.(js|css)$/.test(name));
    assert.ok(matching.length > 0, `Expected split chunk for ${prefix} in dist/assets`);
    for (const file of matching) {
      assert.ok(sw.includes(file), `Service worker precache manifest must contain ${file}`);
    }
  }
});
