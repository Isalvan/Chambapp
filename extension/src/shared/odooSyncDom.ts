import { foldText } from './elementFingerprint';
import { findByFingerprint, fingerprintOf, isVisible } from './elementFingerprintDom';
import { selectorFor, stableClasses } from './fieldReader';
import { fullElementPath, matchesFullPath } from './odooSyncRecipe';
import type { SyncTarget } from './odooSyncRecipe';

const CLICKABLE =
  'button, a, [role="button"], [role="tab"], [role="menuitem"], [role="option"], summary, label';
const STATE_COLOR =
  /^(?:text|bg|border|badge|btn)-(?:success|danger|warning|info|secondary|primary|muted)$/;

export const clickControl = (element: Element) => element.closest<HTMLElement>(CLICKABLE);

export const pathFromHtml = (element: Element) =>
  fullElementPath(element, (node) => stableClasses(node, Infinity));

export function shownText(element: Element): string {
  if (element instanceof HTMLSelectElement)
    return element.selectedOptions[0]?.textContent?.trim() ?? '';
  return ((element as HTMLElement).innerText ?? element.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function clickLabel(element: Element): string {
  const control = clickControl(element) ?? element;
  return (
    shownText(element) ||
    shownText(control) ||
    control.getAttribute('aria-label') ||
    control.getAttribute('title') ||
    ''
  );
}

export function statusTexts(element: Element): string[] {
  const selector = 'select, button, [role="button"], .dropdown-toggle';
  const ownControl = element.matches(selector) ? element : element.querySelector(selector);
  const control = ownControl ?? element.closest(selector) ?? element;
  const text = shownText(ownControl ?? element) || shownText(control);
  if (text) return [text];
  const icon = control.querySelector('[title], [aria-label], [data-tooltip]');
  return [
    control.getAttribute('aria-label'),
    control.getAttribute('title'),
    control.getAttribute('data-tooltip'),
    element.getAttribute('aria-label'),
    element.getAttribute('title'),
    element.getAttribute('data-tooltip'),
    icon?.getAttribute('aria-label'),
    icon?.getAttribute('title'),
    icon?.getAttribute('data-tooltip'),
  ].flatMap((label) => (label?.trim() ? [label.trim()] : []));
}

export function syncTarget(element: Element, text = shownText(element)): SyncTarget {
  return {
    selector: selectorFor(element),
    text: text.slice(0, 200),
    fingerprint: fingerprintOf(element, false),
    fullPath: pathFromHtml(element),
  };
}

/** Every element of the same structure, in DOM order. The taught selector may contain nth-of-type. */
export function pathMatches(
  target: SyncTarget,
  root: ParentNode = document,
  ignoreClass?: (name: string) => boolean,
): Element[] {
  return [...root.querySelectorAll(target.fingerprint.tag)].filter((element) =>
    matchesFullPath(target.fullPath, pathFromHtml(element), ignoreClass),
  );
}

function matchesSelector(element: Element, selector: string) {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
}

export function findSyncControl(
  target: SyncTarget,
  purpose: 'filter' | 'next' | 'status',
  root?: Element,
) {
  const effective = (element: Element) =>
    purpose === 'status' ? element : (clickControl(element) ?? element);
  const matches = (element: Element): HTMLElement | null => {
    const control = effective(element);
    if (!isVisible(control) || (root && !root.contains(control))) return null;
    if (purpose === 'status' && control.closest('.modal, .o_dialog')) return null;
    if (
      purpose !== 'status' &&
      target.text &&
      foldText(clickLabel(element).slice(0, 200)) !== foldText(target.text)
    )
      return null;
    return control;
  };
  const exact = pathMatches(target, root)
    .map((element) => ({ element, control: matches(element) }))
    .filter((entry) => entry.control !== null);
  if (exact.length === 1) return exact[0]!.control;
  const bySelector = exact.filter(({ element }) => matchesSelector(element, target.selector));
  if (bySelector.length === 1) return bySelector[0]!.control;
  // State labels change between records. Match their structure without preferring the taught
  // (closed) label, and never fall back to a button in a different part of the task.
  if (purpose === 'status') {
    const sameWidget = pathMatches(target, root, (name) => STATE_COLOR.test(name))
      .map(matches)
      .filter(Boolean);
    if (sameWidget.length === 1) return sameWidget[0]!;
    const all = [...(root ?? document).querySelectorAll(target.fingerprint.tag)];
    const stable = Object.entries(target.fingerprint.attrs).filter(([name]) =>
      ['id', 'name', 'data-testid', 'data-test-id', 'data-field', 'data-name'].includes(name),
    );
    const selected = all
      .filter(
        (element) =>
          stable.length > 0 &&
          matchesSelector(element, target.selector) &&
          stable.every(([name, value]) => element.getAttribute(name) === value),
      )
      .map(matches)
      .filter(Boolean);
    return selected.length === 1 ? selected[0]! : null;
  }
  const found = findByFingerprint({ ...target, label: '' }, false, {
    resolve: (element) => {
      if (element.tagName.toLowerCase() !== target.fingerprint.tag) return null;
      if (exact.length && !exact.some((entry) => entry.element === element)) return null;
      if (!exact.length && !matchesSelector(element, target.selector)) return null;
      return matches(element) ? (element as HTMLElement) : null;
    },
    candidates: CLICKABLE,
  });
  return found ? matches(found) : null;
}
