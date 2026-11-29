import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

function extractInitialAssetPaths(html) {
  const paths = new Set();
  const scriptRe = /<script\b[^>]*\bsrc="([^"]+)"/g;
  const linkRe = /<link\b[^>]*\brel="(?:modulepreload|stylesheet)"[^>]*\bhref="([^"]+)"/g;
  const linkHrefFirstRe = /<link\b[^>]*\bhref="([^"]+)"[^>]*\brel="(?:modulepreload|stylesheet)"/g;

  for (const re of [scriptRe, linkRe, linkHrefFirstRe]) {
    for (const match of html.matchAll(re)) {
      const url = match[1];
      const assetsIdx = url.indexOf('assets/');
      if (assetsIdx !== -1) {
        paths.add(url.slice(assetsIdx));
      }
    }
  }
  return [...paths];
}

test('initial index.html defers PDF.js and pdf-lib off the critical startup path', async () => {
  const html = await readFile('dist/index.html', 'utf8');
  const initialAssets = extractInitialAssetPaths(html);

  assert.ok(initialAssets.length > 0, 'Expected initial script/style assets in dist/index.html');
  assert.ok(
    !initialAssets.some(asset => asset.includes('vendor-pdfjs')),
    `Expected vendor-pdfjs to be deferred off index.html, found: ${initialAssets.join(', ')}`,
  );
  assert.ok(
    !initialAssets.some(asset => asset.includes('vendor-pdflib')),
    `Expected vendor-pdflib to be deferred off index.html, found: ${initialAssets.join(', ')}`,
  );

  let totalRawBytes = 0;
  let totalGzipBytes = 0;
  for (const asset of initialAssets) {
    const content = await readFile(`dist/${asset}`);
    totalRawBytes += content.length;
    totalGzipBytes += gzipSync(content).length;
  }

  assert.ok(
    totalGzipBytes <= 260 * 1024,
    `Initial gzipped bundle budget exceeded: ${(totalGzipBytes / 1024).toFixed(1)} KB > 260 KB (${(totalRawBytes / 1024).toFixed(1)} KB raw)`,
  );
});

test('service worker still precaches deferred PDF engines and lazy viewer chunk for offline use', async () => {
  const sw = await readFile('dist/sw.js', 'utf8');
  const assetFiles = await readdir('dist/assets');

  for (const prefix of ['vendor-pdfjs', 'vendor-pdflib', 'PDFViewerDocument']) {
    const matching = assetFiles.filter(name => name.startsWith(prefix) && /\.(js|css)$/.test(name));
    assert.ok(matching.length > 0, `Expected built asset(s) starting with ${prefix}`);
    for (const file of matching) {
      assert.ok(sw.includes(JSON.stringify(`assets/${file}`)), `Missing precache entry for ${file}`);
    }
  }
});
