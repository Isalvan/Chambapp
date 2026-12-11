import { isVisible } from '../shared/elementFingerprintDom';
import { mainForm, readOdooTask } from '../shared/odooForm';
import { collectTaskLinks, isClosedStatus } from '../shared/odooSync';
import type { TaskLink } from '../shared/odooSync';
import { findSyncControl, pathMatches, statusTexts } from '../shared/odooSyncDom';
import { isOdooLogin } from '../shared/odooSyncRecipe';
import type { ClosedRecipe, SyncTarget } from '../shared/odooSyncRecipe';
import { parseOdooTaskUrl } from '../shared/odooTask';
import type { DetectedTask } from '../shared/odooTask';
import type { TaskSite } from '../shared/taskSites';

export type SyncPageAction =
  | { kind: 'filter'; target: SyncTarget }
  | { kind: 'list'; taskLink: SyncTarget }
  | { kind: 'next'; target: SyncTarget }
  | { kind: 'read-task'; recordId: number; site: TaskSite | null }
  | { kind: 'read-state'; recordId: number; recipe: ClosedRecipe | null; site: TaskSite | null };

export type SyncPageRequest = SyncPageAction & { origin: string };
export type SyncPageResponse =
  | { kind: 'error'; error: string; login: boolean }
  | { kind: 'clicked'; clicked: boolean }
  | { kind: 'links'; links: TaskLink[] }
  | { kind: 'task'; task: DetectedTask }
  | { kind: 'state'; closed: boolean };

declare global {
  var __chambappSyncPage: ((request: SyncPageRequest) => Promise<SyncPageResponse>) | undefined;
}

const BUSY =
  '.o_loading_indicator, .o_blockUI, body.o_ui_blocked, body.loading, [aria-busy="true"], .o_loading, .spinner-border';
const EMPTY_LIST = '.o_view_nocontent, .o_nocontent_help, .o_kanban_nocontent';
const STATUS_WIDGET = '.o_field_project_task_state_selection, [name="state"]';
const CURRENT_STAGE = '.o_statusbar_status .o_arrow_button_current';

function busy() {
  return [...document.querySelectorAll(BUSY)].some(
    (element) => element === document.body || isVisible(element),
  );
}

async function waitForIdle() {
  let changed = Date.now();
  const end = changed + 20_000;
  const observer = new MutationObserver(() => (changed = Date.now()));
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  try {
    while (Date.now() < end) {
      if (busy() || document.readyState !== 'complete') changed = Date.now();
      if (Date.now() - changed >= 650) return;
      await new Promise((resolve) => setTimeout(resolve, 125));
    }
    throw new Error('Odoo no terminó de cargar.');
  } finally {
    observer.disconnect();
  }
}

function taskLinks(target: SyncTarget) {
  return collectTaskLinks(
    pathMatches(target).flatMap((element) => {
      const link = element.closest<HTMLAnchorElement>('a[href]');
      return link ? [link.href] : [];
    }),
    location.href,
  );
}

function click(target: SyncTarget, kind: 'filter' | 'next', origin: string): SyncPageResponse {
  const control = findSyncControl(target, kind);
  if (
    !control ||
    control.closest(':disabled, [aria-disabled="true"], .disabled, [inert]') ||
    getComputedStyle(control).pointerEvents === 'none'
  ) {
    if (kind === 'next') return { kind: 'clicked', clicked: false };
    throw new Error(`No se encontró el filtro «${target.text || target.selector}».`);
  }
  const link = control.closest<HTMLAnchorElement>('a[href]');
  if (link && (new URL(link.href).origin !== origin || (link.target && link.target !== '_self')))
    throw new Error('El clic enseñado abre otra pestaña o sale de Odoo.');
  // Return to the worker before a real navigation can tear down this document.
  setTimeout(() => {
    if (control.isConnected && location.origin === origin) control.click();
  }, 0);
  return { kind: 'clicked', clicked: true };
}

function readState(recipe: ClosedRecipe | null, site: TaskSite | null): SyncPageResponse {
  const form = mainForm(document);
  if (!parseOdooTaskUrl(location.href) && !readOdooTask(document, location.href, site))
    throw new Error('Odoo no mostró un formulario de tarea.');
  const action = form?.closest<HTMLElement>('.o_action');
  let texts: string[];
  if (recipe) {
    // The control panel can sit outside the form. Exclude dialogs and nested forms.
    const target = findSyncControl(recipe.status, 'status', action ?? undefined);
    texts = target ? statusTexts(target) : [];
  } else {
    const root = action ?? form;
    texts = root
      ? [...root.querySelectorAll(`${STATUS_WIDGET}, ${CURRENT_STAGE}`)]
          .filter(isVisible)
          .filter(
            (element) => !element.closest('.o_field_x2many, .o_list_renderer, .modal, .o_dialog'),
          )
          .flatMap(statusTexts)
      : [];
  }
  if (!texts.length) throw new Error('No se pudo leer el estado de la tarea en Odoo.');
  return { kind: 'state', closed: texts.some((text) => isClosedStatus(text, recipe?.closedTexts)) };
}

function checkPage(origin: string, recordId?: number) {
  if (location.origin !== origin) throw new Error('La pestaña salió del Odoo configurado.');
  if (isOdooLogin(location.href)) throw new Error('Inicia sesión en Odoo y vuelve a intentarlo.');
  if (
    recordId !== undefined &&
    parseOdooTaskUrl(location.href, { assumeTask: true })?.recordId !== recordId
  )
    throw new Error('Odoo no abrió la ficha de la tarea solicitada.');
}

async function run(request: SyncPageRequest): Promise<SyncPageResponse> {
  try {
    checkPage(request.origin);
    await waitForIdle();
    checkPage(request.origin, 'recordId' in request ? request.recordId : undefined);
    switch (request.kind) {
      case 'filter':
      case 'next':
        return click(request.target, request.kind, request.origin);
      case 'list': {
        const links = taskLinks(request.taskLink);
        if (!links.length && ![...document.querySelectorAll(EMPTY_LIST)].some(isVisible))
          throw new Error('No se encontraron los enlaces enseñados en la lista de tareas de Odoo.');
        return { kind: 'links', links };
      }
      case 'read-task': {
        const task = readOdooTask(document, location.href, request.site);
        if (!task?.title) throw new Error('No se pudo leer el nombre de la tarea en Odoo.');
        return { kind: 'task', task };
      }
      case 'read-state':
        return readState(request.recipe, request.site);
    }
  } catch (cause) {
    return {
      kind: 'error',
      error: cause instanceof Error ? cause.message : String(cause),
      login: location.origin === request.origin && isOdooLogin(location.href),
    };
  }
}

globalThis.__chambappSyncPage ??= run;
