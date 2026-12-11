import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EXTENSION_VERSIONS_API,
  loadExtensionVersions,
  parseExtensionReleases,
} from '../src/features/extension/extensionVersions.ts';

const base = 'https://github.com/HERRERA99/Chambapp/releases/download';
const release = (tag: string, files: string[], extra: Record<string, unknown> = {}) => ({
  tag_name: tag,
  published_at: '2026-12-10T18:54:24Z',
  draft: false,
  assets: files.map((name) => ({ name, browser_download_url: `${base}/${tag}/${name}` })),
  ...extra,
});

test('parseExtensionReleases lists the version releases, newest first, with their files', () => {
  const versions = parseExtensionReleases([
    release('extension-v0.9.1', ['chambapp-extension-0.9.1.zip', 'chambapp-firefox-0.9.1.xpi']),
    release('extension-latest', ['chambapp-extension.zip']),
    release('extension-firmadas', ['chambapp-firefox-0.9.1.xpi']),
    release('v1.4.0', []),
    release('extension-v0.13.1', ['chambapp-extension-0.13.1.zip', 'chambapp-firefox-0.13.1.xpi']),
    release('extension-v0.5.0', ['chambapp-firefox-0.5.0.xpi']),
  ]);
  assert.deepEqual(
    versions.map((item) => item.version),
    ['0.13.1', '0.9.1', '0.5.0'],
  );
  assert.deepEqual(versions[0], {
    version: '0.13.1',
    publishedAt: '2026-12-10T18:54:24Z',
    zipUrl: `${base}/extension-v0.13.1/chambapp-extension-0.13.1.zip`,
    xpiUrl: `${base}/extension-v0.13.1/chambapp-firefox-0.13.1.xpi`,
    pageUrl: 'https://github.com/HERRERA99/Chambapp/releases/tag/extension-v0.13.1',
  });
  // Releases before 0.9.0 only kept the Firefox file.
  assert.equal(versions[2]!.zipUrl, null);
});

test('parseExtensionReleases ignores drafts, foreign links, releases without files and junk', () => {
  const foreign = release('extension-v0.12.0', []);
  foreign.assets = [
    { name: 'x.zip', browser_download_url: 'https://evil.example/extension-v0.12.0/x.zip' },
  ];
  assert.deepEqual(
    parseExtensionReleases([
      release('extension-v0.14.0', ['chambapp-extension-0.14.0.zip'], { draft: true }),
      foreign,
      release('extension-v0.11.0', []),
      release('extension-v0.10.0', ['notes.txt']),
      null,
      'release',
      { tag_name: 7 },
    ]),
    [],
  );
  assert.deepEqual(parseExtensionReleases({ message: 'API rate limit exceeded' }), []);
  const [noDate] = parseExtensionReleases([
    release('extension-v0.9.0', ['chambapp-firefox-0.9.0.xpi'], { published_at: 'mañana' }),
  ]);
  assert.equal(noDate!.publishedAt, null);
});

test('loadExtensionVersions asks GitHub without credentials and gives null when it cannot', async () => {
  let asked: { url: string; init: RequestInit | undefined } | null = null;
  const ok = (async (url: string, init?: RequestInit) => {
    asked = { url, init };
    return new Response(
      JSON.stringify([release('extension-v0.9.1', ['chambapp-firefox-0.9.1.xpi'])]),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
  const versions = await loadExtensionVersions(ok);
  assert.equal(versions?.[0]?.version, '0.9.1');
  assert.equal(asked!.url, EXTENSION_VERSIONS_API);
  assert.equal(asked!.init?.credentials, 'omit');

  const blocked = (async () => {
    throw new TypeError('Failed to fetch');
  }) as unknown as typeof fetch;
  assert.equal(await loadExtensionVersions(blocked), null);
  const limited = (async () => new Response('{}', { status: 403 })) as unknown as typeof fetch;
  assert.equal(await loadExtensionVersions(limited), null);
  const html = (async () =>
    new Response('<html>proxy</html>', { status: 200 })) as unknown as typeof fetch;
  assert.equal(await loadExtensionVersions(html), null);
  const hanging = ((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) =>
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
    )) as unknown as typeof fetch;
  assert.equal(await loadExtensionVersions(hanging, 10), null);
});
