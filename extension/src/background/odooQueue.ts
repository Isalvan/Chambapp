import {
  cleanOdooRequest,
  odooRequestProblem,
  sameOrigin,
} from '../../../src/features/extension/protocol';
import type { OdooRequest, QueueAction } from '../../../src/features/extension/protocol';
import {
  applyQueueAction,
  enqueueDecision,
  failureStatus,
  interruptedStatus,
  mayHaveWritten,
  purgeQueue,
  revalidationProblem,
  summarizeQueue,
  taskChangedProblem,
  verificationStatus,
} from '../shared/queue';
import { parseOdooTaskUrl } from '../shared/odooTask';
import type { EntryRow, ProjectRow, QueueItem, QueuePhase, TaskRow } from '../shared/queue';
import { ATTEMPT_PORT_PREFIX } from '../shared/automation';
import type { AttemptConfig, DateFormat, ScriptMessage } from '../shared/automation';
import { onAttemptDisconnect, onScriptMessage } from './attemptMessages';
import type { Attempt, AttemptResult } from './attemptMessages';
import type { QueueView } from '../shared/messages';
import { getSettings, hasOdooPermission, taskSiteFor } from './settings';
import { matchesPage, taskPageKey } from '../shared/taskSites';
import type { TaskSite } from '../shared/taskSites';
import type { ImputeRecipe } from '../shared/imputeRecipe';
import type { RecipeAttemptConfig } from '../shared/imputeAttempt';
import { command, currentSession, message, requireSession } from './supabase';
import { itemAccount } from '../shared/backend';
import { loadEntryRows, loadTaskAndProject } from './workspace';
import { askApp } from './appTabs';

type RequestData = { rows: EntryRow[]; task: TaskRow | null; project: ProjectRow | null };

/**
 * Entries, task and project of a request, read again from where they live: Supabase,
 * or the Chambapp tab that holds the data kept in that browser.
 */
async function loadRequestData(item: QueueItem, withEntries = true): Promise<RequestData> {
  const { request } = item;
  if (request.origen === 'local') {
    const data = await askApp<RequestData>(request.userId, {
      kind: 'cargar',
      taskId: request.taskId,
      partIds: withEntries ? request.partes.map((part) => part.id) : [],
    });
    if (!data || !Array.isArray(data.rows)) throw new Error('Chambapp no devolvió los partes.');
    return { rows: data.rows, task: data.task ?? null, project: data.project ?? null };
  }
  const [rows, { task, project }] = await Promise.all([
    withEntries
      ? loadEntryRows(
          request.partes.map((part) => part.id),
          itemAccount(item),
        )
      : Promise.resolve([]),
    loadTaskAndProject(request.taskId, itemAccount(item)),
  ]);
  return { rows, task, project };
}

const QUEUE_KEY = 'chambapp_odoo_queue_v1';
// The attempt includes up to 60 s for Odoo to render the task in the new window and,
// on a slow Odoo, minutes for its onchanges and the save itself.
const ATTEMPT_MS = 300_000;
/** Whole verification: reload, render and count across every page. */
const VERIFY_MS = 120_000;
const ACK_GRACE_MS = 5_000;
/**
 * Odoo does not render in a background window (a save click there does nothing): it is
 * kept in front for the whole attempt at most, and released as soon as it ends.
 */
const FOCUS_HOLD_MS = ATTEMPT_MS + ACK_GRACE_MS;

type Listener = () => void;
const listeners = new Set<Listener>();
export const onQueueChange = (listener: Listener) => listeners.add(listener);

// ---------------------------------------------------------------- storage

let lock: Promise<unknown> = Promise.resolve();

/** Every read-modify-write of the queue runs one after another. */
function withQueue<T>(change: (queue: QueueItem[]) => Promise<T> | T): Promise<T> {
  const next = lock.then(async () => {
    const queue = ((await chrome.storage.local.get(QUEUE_KEY))[QUEUE_KEY] as QueueItem[]) ?? [];
    const result = await change(queue);
    await chrome.storage.local.set({ [QUEUE_KEY]: purgeQueue(queue, Date.now()) });
    return result;
  });
  lock = next.catch(() => undefined);
  void next.then(() => listeners.forEach((listener) => listener())).catch(() => undefined);
  return next;
}

export async function readQueue(): Promise<QueueItem[]> {
  await lock.catch(() => undefined);
  return ((await chrome.storage.local.get(QUEUE_KEY))[QUEUE_KEY] as QueueItem[]) ?? [];
}

function update(id: string, patch: Partial<QueueItem>) {
  return withQueue((queue) => {
    const item = queue.find((entry) => entry.id === id);
    if (item) Object.assign(item, patch, { updatedAt: Date.now() });
    return item ? { ...item } : null;
  });
}

export async function queueSummary() {
  const session = await currentSession();
  // Only the current account's items (an installation shares its user id with others).
  const mine = (await readQueue()).filter((item) => itemAccount(item) === session?.account);
  return summarizeQueue(mine, session?.user.id ?? null);
}

export async function queueViews(): Promise<QueueView[]> {
  const session = await currentSession();
  return (await readQueue())
    .filter((item) => itemAccount(item) === session?.account)
    .map((item) => ({
      requestId: item.id,
      status: item.status,
      phase: item.phase,
      error: item.error,
      updatedAt: item.updatedAt,
      request: {
        fecha: item.request.fecha,
        descripcion: item.request.descripcion,
        horasFormato: item.request.horasFormato,
        odooUrl: item.request.odooUrl,
        partes: item.request.partes.length,
      },
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Drops what a previous account left waiting; its uncertain items stay hidden for review. */
export function forgetOtherAccounts(account: string) {
  return withQueue((queue) => {
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      const item = queue[index]!;
      if (itemAccount(item) !== account && ['pending', 'error'].includes(item.status))
        queue.splice(index, 1);
    }
  });
}

// ---------------------------------------------------------------- where a line goes

/**
 * How a task's line is logged: on the configured Odoo with the built-in automation, or on
 * any app (Odoo included) the user taught with a recipe. A recipe wins: it was recorded
 * on purpose, often because the built-in automation stopped matching that Odoo.
 */
type SendTarget =
  | { kind: 'odoo'; origin: string; name: string; recordId: number; dateFormat: DateFormat }
  | {
      kind: 'recipe';
      origin: string;
      name: string;
      site: TaskSite;
      recipe: ImputeRecipe;
      taskKey: string;
    };

async function sendTarget(url: string): Promise<SendTarget> {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    throw new Error('El enlace de la tarea no es válido.');
  }
  const { odooOrigin, odooDateFormat } = await getSettings();
  const site = await taskSiteFor(origin);
  const taskKey = site ? taskPageKey(site.page, url) : null;
  if (site?.imputation && taskKey && matchesPage(site.page, url)) {
    if (!(await hasOdooPermission(origin)))
      throw new Error(
        `Falta el permiso para ${site.name}: revísalo en los ajustes de la extensión.`,
      );
    return { kind: 'recipe', origin, name: site.name, site, recipe: site.imputation, taskKey };
  }
  if (!odooOrigin || !sameOrigin(url, odooOrigin))
    throw new Error(
      site
        ? `Chambapp aún no sabe imputar horas en ${site.name}. Abre una tarea de ${site.name}, pulsa el icono de Chambapp y «Enseñar a Chambapp a imputar aquí».`
        : odooOrigin
          ? `La tarea no pertenece al Odoo configurado (${odooOrigin}) ni a una app en la que Chambapp sepa imputar.`
          : 'Configura la dirección de Odoo en los ajustes de la extensión.',
    );
  if (!(await hasOdooPermission(odooOrigin)))
    throw new Error(
      'Falta el permiso para acceder a tu Odoo: revísalo en los ajustes de la extensión.',
    );
  const record = parseOdooTaskUrl(url, { assumeTask: true });
  if (!record || record.origin !== odooOrigin)
    throw new Error('No se reconoce la tarea en el enlace de Odoo de esta tarea.');
  return {
    kind: 'odoo',
    origin: odooOrigin,
    name: 'Odoo',
    recordId: record.recordId,
    dateFormat: odooDateFormat,
  };
}

// ---------------------------------------------------------------- requests

export async function enqueue(raw: unknown): Promise<QueueItem> {
  const problem = odooRequestProblem(raw);
  if (problem) throw new Error(problem);
  const request = cleanOdooRequest(raw as OdooRequest);
  const session = await currentSession();
  if (!session || session.user.id !== request.userId)
    throw new Error('La extensión está conectada con otra cuenta. Inicia sesión con esta cuenta.');
  await sendTarget(request.odooUrl);
  const item = await withQueue((queue) => {
    // Only this account's items can match or be replaced: another installation or data
    // generation shares ids but never blocks (or is replaced by) this one.
    const own = queue.filter((entry) => itemAccount(entry) === session.account);
    const decision = enqueueDecision(own, request, Date.now());
    if (decision.kind === 'existing') return { ...decision.item };
    decision.item.account = session.account;
    for (const id of decision.replaced) {
      const index = queue.findIndex((entry) => entry.id === id);
      if (index >= 0) queue.splice(index, 1);
    }
    queue.push(decision.item);
    return { ...decision.item };
  });
  void processQueue();
  return item;
}

export async function queueAction(requestId: string, action: QueueAction) {
  const session = await currentSession();
  if (!session) throw new Error('Inicia sesión en la extensión.');
  const token = crypto.randomUUID();
  const outcome = await withQueue((queue) => {
    const index = queue.findIndex(
      (entry) => entry.id === requestId && itemAccount(entry) === session.account,
    );
    if (index < 0) throw new Error('El envío ya no existe.');
    const result = applyQueueAction(queue[index]!, action, Date.now(), token);
    if (result.kind === 'invalid') throw new Error('Esa acción no está disponible ahora.');
    if (result.kind === 'remove') {
      queue.splice(index, 1);
      return { kind: result.kind, item: null };
    }
    queue[index] = result.item;
    return { kind: result.kind, item: { ...result.item } };
  });
  if (outcome.kind === 'mark' && outcome.item) {
    liveMarkings.add(token);
    try {
      await markEntries(outcome.item, token);
    } finally {
      liveMarkings.delete(token);
    }
  }
  void processQueue();
}

// ---------------------------------------------------------------- attempts

const attempts = new Map<string, Attempt>();
let running = false;
let syncing = false;

/** Reserve Odoo for a synchronization; new submissions can queue and resume afterwards. */
export async function whileOdooQueueIdle<T>(account: string, job: () => Promise<T>): Promise<T> {
  if (syncing) throw new Error('Ya hay una sincronización de tareas en marcha.');
  const queueBusy = () => new Error('Espera a que termine el envío de partes a Odoo.');
  if (running || liveMarkings.size) throw queueBusy();
  syncing = true;
  try {
    const queue = await readQueue();
    if (
      queue.some(
        (item) =>
          item.status === 'processing' ||
          (item.status === 'pending' && itemAccount(item) === account),
      )
    )
      throw queueBusy();
    return await job();
  } finally {
    syncing = false;
    void processQueue().catch(() => undefined);
  }
}

/** Port opened by content/odoo-timesheet.js for one attempt. */
export function handleAttemptPort(port: chrome.runtime.Port) {
  const attemptId = port.name.slice(ATTEMPT_PORT_PREFIX.length);
  const attempt = attempts.get(attemptId);
  const sender = port.sender;
  if (
    !attempt ||
    attempt.port ||
    sender?.tab?.id !== attempt.tabId ||
    sender.frameId !== 0 ||
    !sender.url ||
    !sameOrigin(sender.url, attempt.config.origin)
  ) {
    port.disconnect();
    return;
  }
  attempt.port = port;
  port.onMessage.addListener((raw: ScriptMessage) => {
    if (!raw || raw.attemptId !== attemptId) return;
    void onScriptMessage(attempt, raw, {
      update,
      stillCurrent: async () => {
        const item = (await readQueue()).find((entry) => entry.id === attempt.itemId);
        if (!item) return false;
        return requireSession(itemAccount(item)).then(
          () => true,
          () => false,
        );
      },
    }).catch(() => undefined);
  });
  port.onDisconnect.addListener(() => onAttemptDisconnect(attempt));
}

function waitForLoad(tabId: number, timeout: number) {
  return new Promise<chrome.tabs.Tab>((resolve, reject) => {
    const started = Date.now();
    const check = () =>
      chrome.tabs.get(tabId).then(
        (tab) => {
          if (tab.status === 'complete') return resolve(tab);
          if (Date.now() - started > timeout)
            return reject(new Error('La página de Odoo no terminó de cargar.'));
          setTimeout(check, 250);
        },
        () => reject(new Error('Se cerró la pestaña de Odoo.')),
      );
    check();
  });
}

/**
 * Keeps the Odoo window focused (Odoo does not render in a background window) until
 * the returned function is called, the window closes or FOCUS_HOLD_MS passes.
 */
export function holdFocus(windowId: number | undefined, maxMs: number = FOCUS_HOLD_MS): () => void {
  if (windowId === undefined) return () => undefined;
  let stopped = false;
  const started = Date.now();
  const stop = () => {
    stopped = true;
  };
  const tick = async () => {
    if (stopped || Date.now() - started > maxMs) return;
    try {
      const current = await chrome.windows.get(windowId);
      if (stopped) return;
      if (!current.focused)
        await chrome.windows.update(windowId, {
          focused: true,
          ...(current.state === 'minimized' ? { state: 'maximized' as const } : {}),
        });
    } catch {
      return; // The window is gone.
    }
    setTimeout(() => void tick(), 500);
  };
  void tick();
  return stop;
}

/**
 * Opens a URL in a new focused, maximized window. Some window managers ignore the state on
 * creation, so it is set again once the window exists.
 */
export async function openLargeWindow(url: string) {
  const window = await chrome.windows
    .create({ url, type: 'normal', focused: true, state: 'maximized' })
    .catch(() =>
      // Without `state` (a browser that refuses it): at least a window in front.
      chrome.windows.create({ url, type: 'normal', focused: true }).catch(() => undefined),
    );
  if (window?.id !== undefined && window.state !== 'maximized' && window.state !== 'fullscreen')
    await chrome.windows.update(window.id, { state: 'maximized' }).catch(() => undefined);
  return window;
}

async function closeWindow(item: QueueItem) {
  if (item.windowId !== null) await chrome.windows.remove(item.windowId).catch(() => undefined);
  else if (item.tabId !== null) await chrome.tabs.remove(item.tabId).catch(() => undefined);
}

async function cancelInTab(tabId: number | null) {
  if (tabId === null) return;
  await chrome.scripting
    .executeScript({
      target: { tabId, frameIds: [0] },
      func: () => {
        globalThis.__chambappOdoo?.cancel();
        globalThis.__chambappImpute?.cancel();
      },
    })
    .catch(() => undefined);
}

/** Stops an attempt that did not finish: safe to retry only before the write boundary. */
async function interrupt(itemId: string, reason: string) {
  const item = (await readQueue()).find((entry) => entry.id === itemId);
  if (!item || item.status !== 'processing') return;
  await cancelInTab(item.tabId);
  const status = interruptedStatus(item.phase);
  if (status === 'error') await closeWindow(item);
  await update(itemId, {
    status,
    error:
      status === 'error'
        ? `${reason} No se llegó a guardar nada en Odoo; puedes reintentarlo.`
        : `${reason} Revisa en Odoo si la línea se creó antes de decidir.`,
    attemptId: null,
    ...(status === 'error' ? { tabId: null, windowId: null } : {}),
  });
}

/** Markings running in this worker; a claim not listed here was left by a dead worker. */
const liveMarkings = new Set<string>();

/** Final update of a marking, applied only if `token` still holds the item (null: no claim). */
function finishMarking(id: string, token: string | null, patch: Partial<QueueItem>) {
  return withQueue((queue) => {
    const item = queue.find((entry) => entry.id === id);
    if (!item || (item.marking ?? null) !== token) return;
    Object.assign(item, patch, { marking: null, updatedAt: Date.now() });
  });
}

async function markEntries(item: QueueItem, token: string | null = null) {
  try {
    const { task, project } = await loadRequestData(item, false);
    const changed = taskChangedProblem(item.request, task, project);
    if (changed) {
      await finishMarking(item.id, token, { status: 'sent-unmarked', error: changed });
      return;
    }
    if (item.request.origen === 'local')
      await askApp(item.request.userId, { kind: 'imputar', partes: item.request.partes });
    else await command('imputar_partes', { partes: item.request.partes }, itemAccount(item));
    await finishMarking(item.id, token, { status: 'success', phase: 'done', error: '' });
  } catch (cause) {
    await finishMarking(item.id, token, {
      status: 'sent-unmarked',
      error: `Se envió a Odoo pero no se pudo marcar en Chambapp: ${message(cause)}`,
    });
  }
  notifyWorkspaceChanged();
}

let workspaceListener: (() => void) | null = null;
export const onWorkspaceChanged = (listener: () => void) => {
  workspaceListener = listener;
};
const notifyWorkspaceChanged = () => workspaceListener?.();

async function runAttempt(item: QueueItem): Promise<void> {
  const fail = (error: string) => update(item.id, { status: 'error', phase: 'idle', error });
  let target: SendTarget;
  try {
    target = await sendTarget(item.request.odooUrl);
  } catch (cause) {
    return void (await fail(message(cause)));
  }
  const appName = target.name;

  // 1. Nothing is written to Odoo unless the entries are exactly as when "Enviar" was pressed.
  try {
    const { rows, task, project } = await loadRequestData(item);
    const stale = revalidationProblem(item.request, rows, task, project);
    if (stale) return void (await fail(stale));
  } catch (cause) {
    return void (await fail(`No se pudieron comprobar los partes: ${message(cause)}`));
  }

  const attemptId = crypto.randomUUID();
  const deadline = Date.now() + ATTEMPT_MS;
  const config: AttemptConfig | RecipeAttemptConfig =
    target.kind === 'odoo'
      ? {
          attemptId,
          deadline,
          origin: target.origin,
          recordId: target.recordId,
          fecha: item.request.fecha,
          dateFormat: target.dateFormat,
          descripcion: item.request.descripcion,
          horasFormato: item.request.horasFormato,
        }
      : {
          attemptId,
          deadline,
          origin: target.origin,
          page: target.site.page,
          taskKey: target.taskKey,
          line: {
            fecha: item.request.fecha,
            descripcion: item.request.descripcion,
            minutos: item.request.minutos,
          },
          recipe: target.recipe,
        };
  /** The tab still shows the task the line belongs to. */
  const onTask = (url: string | undefined) =>
    !!url &&
    sameOrigin(url, target.origin) &&
    (target.kind === 'odoo'
      ? parseOdooTaskUrl(url, { assumeTask: true })?.recordId === target.recordId
      : taskPageKey(target.site.page, url) === target.taskKey);
  const script =
    target.kind === 'odoo' ? '/content/odoo-timesheet.js' : '/content/impute-runner.js';
  // In front and maximized: Odoo does not finish rendering in a background window, and in
  // a small one it switches to its mobile layout (other menus, other "Partes de horas").
  const window = await openLargeWindow(item.request.odooUrl);
  const tabId = window?.tabs?.[0]?.id;
  if (tabId === undefined) return void (await fail(`No se pudo abrir ${appName}.`));
  try {
    await update(item.id, {
      status: 'processing',
      phase: 'opening',
      error: '',
      attempts: item.attempts + 1,
      attemptId,
      tabId,
      windowId: window?.id ?? null,
      before: null,
    });
  } catch (cause) {
    // Nothing was started in Odoo: close the window instead of leaving it behind.
    await chrome.tabs.remove(tabId).catch(() => undefined);
    throw cause;
  }
  // Only once the attempt is recorded, so every path below releases it in settle().
  const stopFocus = holdFocus(window?.id);

  const result = await new Promise<AttemptResult>((resolve) => {
    let settled = false;
    const attempt: Attempt = {
      itemId: item.id,
      tabId,
      config,
      port: null,
      expectDisconnect: false,
      done: false,
      stopFocus,
      settle: (value) => {
        if (settled) return;
        settled = true;
        attempt.done = true;
        clearTimeout(timer);
        attempt.expectDisconnect = true;
        stopFocus();
        // The worker closes the port: the script never does, so its final message
        // cannot race with its own disconnect.
        try {
          attempt.port?.disconnect();
        } catch {
          // Already closed.
        }
        attempt.port = null;
        resolve(value);
      },
    };
    const timer = setTimeout(
      () => attempt.settle({ kind: 'interrupted', error: `${appName} tardó demasiado.` }),
      ATTEMPT_MS + ACK_GRACE_MS,
    );
    attempts.set(attemptId, attempt);
    void (async () => {
      try {
        const tab = await waitForLoad(tabId, ATTEMPT_MS);
        if (!onTask(tab.url))
          return attempt.settle({
            kind: 'failed',
            error: `${appName} no abrió la tarea: comprueba que has iniciado sesión en ${appName}.`,
          });
        await chrome.scripting.executeScript({
          target: { tabId, frameIds: [0] },
          files: [script],
        });
        const [started] =
          'recordId' in config
            ? await chrome.scripting.executeScript({
                target: { tabId, frameIds: [0] },
                func: (value: AttemptConfig) => globalThis.__chambappOdoo?.start(value) ?? false,
                args: [config],
              })
            : await chrome.scripting.executeScript({
                target: { tabId, frameIds: [0] },
                func: (value: RecipeAttemptConfig) =>
                  globalThis.__chambappImpute?.start(value) ?? false,
                args: [config],
              });
        if (started?.result !== true)
          attempt.settle({
            kind: 'failed',
            error: `No se pudo preparar la página de ${appName}.`,
          });
      } catch (cause) {
        attempt.settle({ kind: 'failed', error: message(cause) });
      }
    })();
  });

  const current = (await readQueue()).find((entry) => entry.id === item.id);
  if (!current || current.attemptId !== attemptId) {
    attempts.delete(attemptId);
    return;
  }
  if (result.kind === 'interrupted') {
    attempts.delete(attemptId);
    return void (await interrupt(item.id, result.error));
  }
  if (result.kind === 'failed') {
    attempts.delete(attemptId);
    await cancelInTab(tabId);
    const status = interruptedStatus(current.phase);
    // The window stays open so the user can see what Odoo showed.
    return void (await update(item.id, {
      status,
      error:
        status === 'error'
          ? `${result.error} No se guardó nada en ${appName}; puedes reintentarlo.`
          : `${result.error} Revisa en ${appName} si la línea se creó antes de decidir.`,
      attemptId: null,
    }));
  }

  // 2. Verification after a reload: exactly one more matching line, across every page.
  // VERIFY_MS bounds all of it; past that the line is left "uncertain" for review.
  const verifyDeadline = Date.now() + VERIFY_MS;
  const releaseFocus = holdFocus(current.windowId ?? window?.id);
  let timedOut = false;
  const verify = async (): Promise<number | null> => {
    await update(item.id, { phase: 'reloading' });
    await chrome.tabs.reload(tabId);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const tab = await waitForLoad(tabId, Math.max(0, verifyDeadline - Date.now()));
    if (timedOut || !tab.url || !sameOrigin(tab.url, target.origin)) return null;
    await update(item.id, { phase: 'verifying' });
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      files: [script],
    });
    if (target.kind === 'recipe') {
      // The description, one more time on the task page than before saving.
      const [counted] = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        // executeScript waits for the returned promise; awaited here so that is explicit.
        func: async (
          taskKey: string,
          page: TaskSite['page'],
          descripcion: string,
          deadline: number,
        ) =>
          (await globalThis.__chambappImpute?.count(taskKey, page, descripcion, deadline)) ?? null,
        args: [target.taskKey, target.site.page, item.request.descripcion, verifyDeadline],
      });
      releaseFocus();
      return typeof counted?.result === 'number' ? counted.result : null;
    }
    const record = target;
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: (recordId: number, timeoutMs: number) =>
        globalThis.__chambappOdoo?.ready(recordId, timeoutMs) ?? false,
      args: [record.recordId, Math.max(0, verifyDeadline - Date.now())],
    });
    // Rendered (or out of time): counting and paging work in the background too.
    releaseFocus();
    const [counted] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: (
        recordId: number,
        fecha: string,
        format: DateFormat,
        descripcion: string,
        horas: string,
        deadline: number,
      ) =>
        globalThis.__chambappOdoo?.count(recordId, fecha, format, descripcion, horas, deadline) ??
        null,
      args: [
        record.recordId,
        item.request.fecha,
        record.dateFormat,
        item.request.descripcion,
        item.request.horasFormato,
        verifyDeadline,
      ],
    });
    return typeof counted?.result === 'number' ? counted.result : null;
  };
  let after: number | null;
  let verifyTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    after = await Promise.race([
      verify(),
      new Promise<null>((resolve) => {
        verifyTimer = setTimeout(
          () => {
            timedOut = true;
            resolve(null);
          },
          Math.max(0, verifyDeadline - Date.now()) + ACK_GRACE_MS,
        );
      }),
    ]);
  } catch {
    after = null;
  } finally {
    clearTimeout(verifyTimer);
    releaseFocus();
    attempts.delete(attemptId);
  }
  const verified = (await readQueue()).find((entry) => entry.id === item.id);
  if (!verified || verified.attemptId !== attemptId) return;
  if (verificationStatus(verified.before, after) !== 'success') {
    return void (await update(item.id, {
      status: 'uncertain',
      attemptId: null,
      error: `No se pudo comprobar que la línea quedó guardada en ${appName}. Revisa la tarea en ${appName} antes de decidir.`,
    }));
  }
  await update(item.id, { phase: 'done', attemptId: null });
  await closeWindow(verified);
  await update(item.id, { tabId: null, windowId: null });
  await markEntries(verified);
}

/**
 * An error outside the expected paths: the persisted phase decides. Before the
 * write boundary it is a plain error; after it the line may be in Odoo.
 */
async function failUnexpectedly(id: string, reason: string) {
  const item = (await readQueue().catch(() => [])).find((entry) => entry.id === id);
  if (!item || item.status !== 'processing') return;
  for (const attempt of attempts.values())
    if (attempt.itemId === id) attempt.settle({ kind: 'interrupted', error: reason });
  await cancelInTab(item.tabId);
  const status = failureStatus(item.phase);
  if (status === 'error') await closeWindow(item);
  await update(id, {
    status,
    attemptId: null,
    error:
      status === 'error'
        ? `${reason} No se guardó nada en Odoo; puedes reintentarlo.`
        : status === 'uncertain'
          ? `${reason} Revisa en Odoo si la línea se creó antes de decidir.`
          : `La línea se guardó en Odoo, pero no se pudo marcar aquí: ${reason}`,
  });
}

/**
 * Stops the running attempts through their write boundary: before it they become
 * errors, after it "uncertain" (resolveOrphans applies the persisted phase).
 */
export async function interruptAttempts(reason: string) {
  for (const attempt of attempts.values()) attempt.settle({ kind: 'interrupted', error: reason });
  await resolveOrphans();
}

/**
 * Sign-out: unstarted work of that account is dropped and running attempts are
 * stopped through the write boundary (after it they stay "uncertain" for review).
 */
export async function clearSessionWork(account: string) {
  await interruptAttempts('Se cerró la sesión de la extensión.');
  await withQueue((queue) => {
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      const item = queue[index]!;
      if (itemAccount(item) === account && ['pending', 'error'].includes(item.status))
        queue.splice(index, 1);
    }
  });
}

/** One request at a time, only for the signed-in account. */
export async function processQueue() {
  if (running || syncing) return;
  running = true;
  try {
    for (;;) {
      const session = await currentSession();
      if (!session) return;
      const queue = await readQueue();
      if (queue.some((entry) => entry.status === 'processing')) return;
      const next = queue.find(
        (entry) => entry.status === 'pending' && itemAccount(entry) === session.account,
      );
      if (!next) return;
      try {
        await runAttempt(next);
      } catch (cause) {
        await failUnexpectedly(next.id, message(cause));
        // Do not retry in a tight loop (e.g. storage failing); the next trigger resumes.
        return;
      }
    }
  } finally {
    running = false;
  }
}

/**
 * Attempts this worker does not know about (it restarted) or that ran out of
 * time are stopped; past the write boundary they become "uncertain".
 */
export async function resolveOrphans() {
  const queue = await readQueue();
  for (const item of queue)
    if (item.marking && !liveMarkings.has(item.marking))
      await finishMarking(item.id, item.marking, {});
  for (const item of queue) {
    if (item.status !== 'processing') continue;
    const live = item.attemptId ? attempts.get(item.attemptId) : undefined;
    const overdue = Date.now() - item.updatedAt > ATTEMPT_MS + VERIFY_MS;
    if (!live || overdue) {
      if (live) live.settle({ kind: 'interrupted', error: 'Odoo tardó demasiado.' });
      else await interrupt(item.id, 'El envío se interrumpió.');
    }
  }
}

/** A tab closed while its attempt was running. */
export async function onTabClosed(tabId: number) {
  for (const attempt of attempts.values())
    if (attempt.tabId === tabId)
      attempt.settle({ kind: 'interrupted', error: 'Se cerró la pestaña de Odoo.' });
  const queue = await readQueue();
  for (const item of queue)
    if (item.tabId === tabId && item.status !== 'processing')
      await update(item.id, { tabId: null, windowId: null });
}

export const phaseLabel: Record<QueuePhase, string> = {
  idle: 'En cola',
  opening: 'Abriendo Odoo',
  counting: 'Leyendo la tarea',
  filling: 'Rellenando la línea',
  'may-have-written': 'Guardando en Odoo',
  'form-saved': 'Guardado',
  reloading: 'Comprobando',
  verifying: 'Comprobando',
  done: 'Hecho',
};

export { mayHaveWritten };
