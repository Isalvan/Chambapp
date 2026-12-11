import { REPOSITORY_URL } from '../../lib/project.ts';
import { compareVersions } from './extensionSidebarState.ts';

/**
 * Published versions of the browser extension: one immutable GitHub release
 * "extension-vX.Y.Z" each (.github/workflows/release.yml), so a user can go back to a
 * previous one when a new one breaks. Pure functions plus one fetch.
 */
export type ExtensionVersion = {
  version: string;
  /** ISO date of the release, or null when GitHub does not give it. */
  publishedAt: string | null;
  /** Chrome/Edge package (absent in releases older than 0.9.0). */
  zipUrl: string | null;
  /** Firefox package signed by Mozilla. */
  xpiUrl: string | null;
  pageUrl: string;
};

/** Every version release, listed on GitHub (the fallback when the API is not reachable). */
export const EXTENSION_VERSIONS_URL = `${REPOSITORY_URL}/releases?q=extension-v&expanded=true`;
export const EXTENSION_VERSIONS_API = `${REPOSITORY_URL.replace(
  'https://github.com/',
  'https://api.github.com/repos/',
)}/releases?per_page=100`;

const TAG = /^extension-v(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Download address of an asset, only when it is one of this release's own files. */
function assetUrl(assets: unknown[], tag: string, extension: '.zip' | '.xpi'): string | null {
  const prefix = `${REPOSITORY_URL}/releases/download/${tag}/`;
  for (const asset of assets) {
    if (!isRecord(asset)) continue;
    const url = asset.browser_download_url;
    if (typeof url !== 'string' || !url.startsWith(prefix)) continue;
    const name = url.slice(prefix.length);
    if (/^[\w.-]+$/.test(name) && name.endsWith(extension)) return url;
  }
  return null;
}

/** The answer of GitHub's releases API, reduced to the extension versions, newest first. */
export function parseExtensionReleases(value: unknown): ExtensionVersion[] {
  if (!Array.isArray(value)) return [];
  const versions = new Map<string, ExtensionVersion>();
  for (const release of value) {
    if (!isRecord(release) || release.draft === true) continue;
    const tag = typeof release.tag_name === 'string' ? release.tag_name : '';
    const match = TAG.exec(tag);
    if (!match) continue;
    const version = match.slice(1).map(Number).join('.');
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const zipUrl = assetUrl(assets, tag, '.zip');
    const xpiUrl = assetUrl(assets, tag, '.xpi');
    if (!zipUrl && !xpiUrl) continue;
    const date = typeof release.published_at === 'string' ? release.published_at : '';
    versions.set(version, {
      version,
      publishedAt: date && !Number.isNaN(Date.parse(date)) ? date : null,
      zipUrl,
      xpiUrl,
      pageUrl: `${REPOSITORY_URL}/releases/tag/${tag}`,
    });
  }
  return [...versions.values()].sort((a, b) => compareVersions(b.version, a.version));
}

/**
 * Versions published on GitHub; null when GitHub cannot be reached (restricted network,
 * rate limit, timeout): the caller then offers EXTENSION_VERSIONS_URL.
 */
export async function loadExtensionVersions(
  fetcher: typeof fetch = fetch,
  timeoutMs = 8000,
): Promise<ExtensionVersion[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(EXTENSION_VERSIONS_API, {
      headers: { Accept: 'application/vnd.github+json' },
      credentials: 'omit',
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return parseExtensionReleases(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
