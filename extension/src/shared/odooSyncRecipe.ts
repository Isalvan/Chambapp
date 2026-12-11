import { isOdooUrl } from '../../../src/domain/odoo.ts';
import { foldText, parseFingerprint } from './elementFingerprint.ts';
import type { ElementFingerprint } from './elementFingerprint.ts';
import { parseOdooTaskUrl } from './odooTask.ts';

export const MAX_FILTER_STEPS = 10;

export type SyncTarget = {
  selector: string;
  text: string;
  fingerprint: ElementFingerprint;
  /** From html to the target, with every stable class and no sibling positions. */
  fullPath: string[];
};

export type AssignedRecipe = {
  listUrl: string;
  steps: SyncTarget[];
  taskLink: SyncTarget;
  nextPage?: SyncTarget;
};

export type ClosedRecipe = {
  status: SyncTarget;
  closedTexts: string[];
};

export type SyncRecipes = { assigned: AssignedRecipe | null; closed: ClosedRecipe | null };
export type SyncRecipeKind = keyof SyncRecipes;

type PathElement<T> = {
  tagName: string;
  parentElement: T | null;
};

// Escape separators in class names so a class such as "menu.item" stays one token.
const escapeClass = (name: string) => name.replace(/[.\\]/g, '\\$&');
const LEVEL = /^(?:[a-z][a-z0-9-]*)(?:\.(?:\\[.\\]|[^.\\\s\p{Cc}])+)*$/u;

export function fullElementPath<T extends PathElement<T>>(
  element: T,
  classes: (element: T) => string[],
): string[] {
  const path: string[] = [];
  for (let node: T | null = element; node; node = node.parentElement) {
    path.push(
      [node.tagName.toLowerCase(), ...[...classes(node)].sort().map(escapeClass)].join('.'),
    );
  }
  return path.reverse();
}

function levelParts(level: string): string[] {
  return level.match(/(?:\\[.\\]|[^.\\])+/gu) ?? [];
}

export function matchesFullPath(
  recorded: readonly string[],
  actual: readonly string[],
  ignoreClass?: (name: string) => boolean,
): boolean {
  if (!recorded.length || recorded.length !== actual.length) return false;
  return recorded.every((level, index) => {
    const [tag, ...classes] = levelParts(level);
    const [actualTag, ...actualClasses] = levelParts(actual[index] ?? '');
    const present = new Set(actualClasses);
    return tag === actualTag && classes.every((name) => present.has(name) || ignoreClass?.(name));
  });
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;

function parseTarget(value: unknown): SyncTarget | null {
  if (!record(value)) return null;
  const { selector, text: label, fullPath } = value;
  const fingerprint = parseFingerprint(value.fingerprint);
  if (
    !text(selector, 4096) ||
    !selector.trim() ||
    !text(label, 200) ||
    !fingerprint ||
    !Array.isArray(fullPath) ||
    fullPath.length < 2 ||
    ![...fullPath].every((level) => text(level, 8192) && LEVEL.test(level)) ||
    levelParts(fullPath[0])[0] !== 'html'
  )
    return null;
  if (levelParts(fullPath.at(-1)!)[0] !== fingerprint.tag) return null;
  return { selector, text: label, fingerprint, fullPath: [...fullPath] };
}

export function parseAssignedRecipe(value: unknown, origin: string): AssignedRecipe | null {
  if (
    !record(value) ||
    !isOdooUrl(value.listUrl) ||
    new URL(value.listUrl).origin !== origin ||
    isOdooLogin(value.listUrl) ||
    parseOdooTaskUrl(value.listUrl) ||
    !Array.isArray(value.steps) ||
    value.steps.length > MAX_FILTER_STEPS
  )
    return null;
  const steps: SyncTarget[] = [];
  for (const raw of value.steps) {
    const step = parseTarget(raw);
    if (!step) return null;
    steps.push(step);
  }
  const taskLink = parseTarget(value.taskLink);
  const nextPage = parseTarget(value.nextPage);
  if (!taskLink || (value.nextPage !== undefined && !nextPage)) return null;
  return { listUrl: value.listUrl, steps, taskLink, ...(nextPage ? { nextPage } : {}) };
}

export function parseClosedRecipe(value: unknown): ClosedRecipe | null {
  if (!record(value) || !Array.isArray(value.closedTexts)) return null;
  const { closedTexts } = value;
  const status = parseTarget(value.status);
  if (
    !status ||
    !closedTexts.length ||
    closedTexts.length > 30 ||
    ![...closedTexts].every((label) => text(label, 200) && !!foldText(label))
  )
    return null;
  return { status, closedTexts: [...new Set<string>(closedTexts.map((label) => label.trim()))] };
}

export function isOdooLogin(url: string): boolean {
  return /^\/(?:web|odoo)\/login\/?$/.test(new URL(url).pathname);
}
