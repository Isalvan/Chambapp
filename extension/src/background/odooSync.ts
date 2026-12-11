import { sameOrigin } from '../../../src/features/extension/protocol';
import type {
  OdooSyncProgress,
  OdooSyncRequest,
  OdooSyncResult,
} from '../../../src/features/extension/protocol';
import type {
  SyncPageAction,
  SyncPageRequest,
  SyncPageResponse,
} from '../content/odoo-sync-runner';
import type { Task } from '../../../src/domain/models';
import { existingAssignedTask, linkedTask } from '../shared/odooSync';
import type { TaskLink } from '../shared/odooSync';
import { isOdooLogin } from '../shared/odooSyncRecipe';
import type { AssignedRecipe } from '../shared/odooSyncRecipe';
import { parseOdooTaskUrl } from '../shared/odooTask';
import { askApp } from './appTabs';
import { holdFocus, openLargeWindow, whileOdooQueueIdle } from './odooQueue';
import { syncRecipes } from './odooSyncRecipes';
import { importAssigned, loadTasksForSync } from './odooTasks';
import { getSettings, hasOdooPermission, taskSiteFor } from './settings';
import { ACCOUNT_CHANGED, message, requireSession } from './supabase';
import { completeTask } from './workspace';

const WINDOW_KEY = 'chambapp_odoo_sync_window';
const MAX_PAGES = 50;
const LOGIN_REQUIRED = 'Inicia sesión en Odoo y vuelve a intentarlo.';
const MISSING_RECIPE =
  'Enseña primero a Chambapp a sincronizar tus tareas (icono de la extensión en Odoo → Tareas).';
const ORIGIN_CHANGED = 'El acceso a Odoo ha cambiado. Revisa los ajustes de la extensión.';

class SyncStopped extends Error {}

const errorText = (cause: unknown) => message(cause).slice(0, 2048) || 'Error al revisar Odoo.';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let recovery: Promise<void> | undefined;

/** If the worker was interrupted, close the window left by the previous sync. */
export function recoverSyncWindow() {
  recovery ??= (async () => {
    const id = (await chrome.storage.session.get(WINDOW_KEY))[WINDOW_KEY];
    if (typeof id !== 'number') return;
    await chrome.windows.remove(id).catch(() => undefined);
    await chrome.storage.session.remove(WINDOW_KEY);
  })().catch((cause) => {
    recovery = undefined;
    throw cause;
  });
  return recovery;
}

async function loaded(tabId: number, origin: string, blank = false) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new SyncStopped('Se cerró la pestaña de sincronización de Odoo.');
    const url = tab.url;
    if (tab.status === 'complete' && url && !tab.pendingUrl) {
      if (blank ? url === 'about:blank' : url !== 'about:blank') {
        if (!blank) {
          if (new URL(url).origin !== origin)
            throw new SyncStopped(
              'La pestaña salió del Odoo configurado. Revisa tu sesión en Odoo.',
            );
          if (isOdooLogin(url)) throw new SyncStopped(LOGIN_REQUIRED);
        }
        return;
      }
    }
    await sleep(250);
  }
  throw new Error('La página de Odoo no terminó de cargar.');
}

type PageSuccess = Exclude<SyncPageResponse, { kind: 'error' }>;

async function openOdoo(tabId: number, origin: string, url: string) {
  if (new URL(url).origin !== origin) throw new SyncStopped(ORIGIN_CHANGED);
  // Force a new document for legacy /web#… routes: changing only the hash can leave
  // the previous form displayed and would give the reader the wrong task.
  await chrome.tabs.update(tabId, { url: 'about:blank' });
  await loaded(tabId, origin, true);
  await chrome.tabs.update(tabId, { url });
}

async function onPage<K extends PageSuccess['kind']>(
  tabId: number,
  origin: string,
  request: SyncPageAction,
  kind: K,
): Promise<Extract<PageSuccess, { kind: K }>> {
  await loaded(tabId, origin);
  const target = { tabId, frameIds: [0] };
  await chrome.scripting.executeScript({ target, files: ['/content/odoo-sync-runner.js'] });
  const [response] = await chrome.scripting.executeScript({
    target,
    func: (input: SyncPageRequest) => globalThis.__chambappSyncPage?.(input),
    args: [{ ...request, origin }],
  });
  const result = response?.result;
  if (result?.kind === 'error') {
    if (result.login) throw new SyncStopped(LOGIN_REQUIRED);
    throw new Error(result.error);
  }
  if (result?.kind !== kind) throw new Error('No se pudo leer la página de Odoo.');
  return result as Extract<PageSuccess, { kind: K }>;
}

async function listAssigned(
  tabId: number,
  origin: string,
  recipe: AssignedRecipe,
  progress: (value: OdooSyncProgress) => Promise<void>,
  checkAccess: () => Promise<void>,
  summary: OdooSyncResult,
) {
  await openOdoo(tabId, origin, recipe.listUrl);
  for (const target of recipe.steps) {
    await checkAccess();
    await progress({ phase: 'preparing' });
    await onPage(tabId, origin, { kind: 'filter', target }, 'clicked');
    await sleep(250);
  }
  const links = new Map<number, TaskLink>();
  const seenPages = new Set<string>();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    await checkAccess();
    await progress({ phase: 'listing', page });
    try {
      const { links: found } = await onPage(
        tabId,
        origin,
        { kind: 'list', taskLink: recipe.taskLink },
        'links',
      );
      const signature = found
        .map((link) => link.recordId)
        .sort((a, b) => a - b)
        .join(',');
      if (seenPages.has(signature)) break;
      seenPages.add(signature);
      for (const link of found) if (!links.has(link.recordId)) links.set(link.recordId, link);
      if (!recipe.nextPage || !found.length) break;
      if (page === MAX_PAGES) {
        summary.error = `Se alcanzó el límite de ${MAX_PAGES} páginas de Odoo.`;
        break;
      }
      const { clicked } = await onPage(
        tabId,
        origin,
        { kind: 'next', target: recipe.nextPage },
        'clicked',
      );
      if (!clicked) break;
      await sleep(250);
    } catch (cause) {
      if (!links.size || cause instanceof SyncStopped) throw cause;
      summary.error = errorText(cause);
      break;
    }
  }
  return [...links.values()];
}

export async function synchronizeOdoo(
  request: OdooSyncRequest,
  appTabId: number,
  appOrigin: string,
  progress: (value: OdooSyncProgress) => Promise<void>,
): Promise<OdooSyncResult> {
  const summary: OdooSyncResult = { imported: [], closed: [], existing: 0, errors: [], error: '' };
  try {
    const session = await requireSession(request.userId);
    if (
      session.generation !== request.generation ||
      (session.backend === 'local' && !session.account.startsWith(`local:${appOrigin}|`))
    )
      throw new SyncStopped(ACCOUNT_CHANGED);
    await whileOdooQueueIdle(session.account, async () => {
      await recoverSyncWindow();
      const { odooOrigin: origin } = await getSettings();
      if (!origin || !(await hasOdooPermission(origin))) throw new SyncStopped(ORIGIN_CHANGED);
      const checkAccess = async () => {
        const current = await requireSession(session.account).catch(() => null);
        if (!current || current.epoch !== session.epoch) throw new SyncStopped(ACCOUNT_CHANGED);
        if ((await getSettings()).odooOrigin !== origin || !(await hasOdooPermission(origin)))
          throw new SyncStopped(ORIGIN_CHANGED);
      };
      const recipes = await syncRecipes(origin);
      const assigned = request.action === 'import-assigned';
      if (assigned && !recipes.assigned) throw new Error(MISSING_RECIPE);

      const tasks = await loadTasksForSync(session.account, appTabId);
      const site = await taskSiteFor(origin);
      const candidates = tasks.filter(
        (task) =>
          !task.eliminado_en &&
          !task.archivado_en &&
          task.estado !== 'completada' &&
          !!(task.odoo_id || task.odoo_url),
      );
      const closing = assigned
        ? []
        : candidates.flatMap((task) => {
            const link = linkedTask(task, origin);
            if (link) return [{ task, link }];
            if (!task.odoo_url || sameOrigin(task.odoo_url, origin)) {
              summary.errors.push({
                task: task.titulo,
                message: 'El enlace o el ID de la tarea de Odoo no es válido.',
              });
            } else if (parseOdooTaskUrl(task.odoo_url)) {
              summary.errors.push({
                task: task.titulo,
                message: 'El enlace de la tarea pertenece a otro Odoo.',
              });
            }
            return [];
          });
      if (!assigned && !closing.length) return;

      // One Odoo page at a time in the active tab of this window. In front and maximized:
      // Odoo does not finish rendering in a background window, and in a small one it
      // switches to its mobile layout.
      const heartbeat = setInterval(
        () => void chrome.runtime.getPlatformInfo().catch(() => undefined),
        15_000,
      );
      let windowId: number | undefined;
      let releaseFocus = () => undefined as void;
      try {
        await checkAccess();
        const window = await openLargeWindow('about:blank');
        windowId = window?.id;
        // Kept in front for the whole run (an hour at most): the user may click elsewhere.
        releaseFocus = holdFocus(windowId, 60 * 60_000);
        const tabId = window?.tabs?.[0]?.id;
        if (windowId === undefined || tabId === undefined)
          throw new Error('No se pudo abrir la ventana de sincronización de Odoo.');
        await chrome.storage.session.set({ [WINDOW_KEY]: windowId });

        const review = async <T>(
          items: readonly T[],
          label: (item: T) => string,
          run: (item: T) => Promise<void>,
        ) => {
          for (const [index, item] of items.entries()) {
            await checkAccess();
            await progress({ phase: 'reviewing', current: index + 1, total: items.length });
            try {
              await run(item);
            } catch (cause) {
              if (cause instanceof SyncStopped) throw cause;
              summary.errors.push({ task: label(item), message: errorText(cause) });
            }
          }
        };

        if (assigned && recipes.assigned) {
          const links = await listAssigned(
            tabId,
            origin,
            recipes.assigned,
            progress,
            checkAccess,
            summary,
          );
          await review(
            links,
            (link) => `T${link.recordId}`,
            async (link) => {
              if (existingAssignedTask(tasks, link)) {
                summary.existing += 1;
                return;
              }
              await openOdoo(tabId, origin, link.url);
              const { task } = await onPage(
                tabId,
                origin,
                { kind: 'read-task', recordId: link.recordId, site },
                'task',
              );
              const result = await importAssigned(session.account, appTabId, task, checkAccess);
              if (result.kind === 'created') summary.imported.push(result.task.titulo);
              else summary.existing += 1;
            },
          );
        } else {
          await review(
            closing,
            ({ task }) => task.titulo,
            async ({ task, link }) => {
              await openOdoo(tabId, origin, link.url);
              const { closed } = await onPage(
                tabId,
                origin,
                { kind: 'read-state', recordId: link.recordId, recipe: recipes.closed, site },
                'state',
              );
              if (!closed) return;
              await checkAccess();
              if (session.backend === 'nube' && task.origen === 'local') {
                const updated = await askApp<Task>(
                  session.user.id,
                  { kind: 'completar-tarea-odoo', taskId: task.id, version: task.version },
                  undefined,
                  appTabId,
                );
                if (updated?.id !== task.id || updated.estado !== 'completada')
                  throw new Error('Chambapp no confirmó el cierre de la tarea.');
              } else {
                await completeTask(task.id, task.version, session.account);
              }
              summary.closed.push(task.titulo);
            },
          );
        }
      } finally {
        releaseFocus();
        clearInterval(heartbeat);
        if (windowId !== undefined) {
          await chrome.windows.remove(windowId).catch(() => undefined);
          await chrome.storage.session.remove(WINDOW_KEY).catch(() => undefined);
        }
      }
    });
  } catch (cause) {
    summary.error = errorText(cause);
  }
  return summary;
}
