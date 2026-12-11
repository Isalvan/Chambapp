import { createImporter } from '../shared/importTask';
import type { ImportChoice } from '../shared/importTask';
import {
  MAX_ESTIMATE_MINUTES,
  findExistingTask,
  normalizeOdooCode,
  parseOdooTaskUrl,
  suggestProject,
} from '../shared/odooTask';
import type { DetectedTask } from '../shared/odooTask';
import { assignedTaskCode } from '../shared/odooSync';
import type { TabContext } from '../shared/messages';
import {
  MAX_TASK_DESCRIPTION_LENGTH,
  cleanTaskDescription,
} from '../../../src/domain/taskDescription';
import { getSettings, taskSiteFor } from './settings';
import { taskPageKey } from '../shared/taskSites';
import type { TaskSite } from '../shared/taskSites';
import type { Project, Task } from '../../../src/domain/models';
import { createProject, createTask, loadProjects, loadStorageMode, loadTasks } from './workspace';
import { requireSession } from './supabase';
import { askApp } from './appTabs';

type LocalList = { proyectos: Project[]; tareas: Task[] };

/** The cloud user of an account key; null for a local installation (it has no browser data). */
const cloudUser = (account: string) => (account.startsWith('nube:') ? account.slice(5) : null);

/**
 * Projects and tasks kept in the browser (cloud edition), from an open Chambapp tab
 * (null: none answered, or a local installation, which keeps everything in its database).
 */
async function localData(account: string, appTabId?: number): Promise<LocalList | null> {
  const userId = cloudUser(account);
  if (!userId) return null;
  try {
    const data = await askApp<LocalList>(
      userId,
      appTabId === undefined ? { kind: 'listar' } : { kind: 'listar', odooSync: true },
      4_000,
      appTabId,
    );
    if (!data || !Array.isArray(data.proyectos) || !Array.isArray(data.tareas))
      throw new Error('Chambapp no devolvió las tareas locales.');
    return {
      proyectos: data.proyectos.map((row) => ({ ...row, origen: 'local' as const })),
      tareas: data.tareas.map((row) => ({ ...row, origen: 'local' as const })),
    };
  } catch (cause) {
    if (appTabId !== undefined) throw cause;
    return null;
  }
}

async function allProjects(userId: string, local: LocalList | null) {
  return [...(await loadProjects(userId)), ...(local?.proyectos ?? [])];
}
async function allTasks(userId: string, local: LocalList | null) {
  return [...(await loadTasks(userId)), ...(local?.tareas ?? [])];
}

/** One key per tab: concurrent reports from several Odoo tabs never overwrite each other. */
const detectedKey = (tabId: number) => `chambapp_detected_v1:${tabId}`;

async function detectedFor(tabId: number): Promise<DetectedTask | null> {
  const key = detectedKey(tabId);
  return ((await chrome.storage.session.get(key))[key] as DetectedTask | undefined) ?? null;
}

const isEstimate = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= MAX_ESTIMATE_MINUTES;

function isDetectedTask(value: unknown): value is DetectedTask {
  if (!value || typeof value !== 'object') return false;
  const task = value as Record<string, unknown>;
  const app = task.app as Record<string, unknown> | undefined;
  return (
    (app === undefined ||
      (!!app &&
        typeof app === 'object' &&
        typeof app.name === 'string' &&
        typeof app.key === 'string')) &&
    typeof task.origin === 'string' &&
    typeof task.recordId === 'number' &&
    typeof task.url === 'string' &&
    typeof task.title === 'string' &&
    typeof task.projectName === 'string' &&
    (task.code === null || typeof task.code === 'string') &&
    (task.description === undefined ||
      (typeof task.description === 'string' &&
        task.description.length <= MAX_TASK_DESCRIPTION_LENGTH)) &&
    (task.plannedMinutes === undefined ||
      task.plannedMinutes === null ||
      isEstimate(task.plannedMinutes))
  );
}

/** The detected task as the worker keeps it: every text cut to what a task can hold. */
function trimmed(value: DetectedTask, extra: Pick<DetectedTask, 'origin' | 'recordId' | 'app'>) {
  return {
    ...extra,
    url: value.url,
    title: Array.from(value.title.trim()).slice(0, 300).join(''),
    projectName: Array.from(value.projectName.trim()).slice(0, 200).join(''),
    code: normalizeOdooCode(value.code),
    plannedMinutes: value.plannedMinutes ?? null,
    description: value.description ?? '',
  };
}

/**
 * What a detector reported, if it can be trusted: an Odoo task of the configured Odoo,
 * or a task page of an app the user configured, always on the tab's own address.
 */
async function trustedTask(value: unknown, senderUrl: string): Promise<DetectedTask | null> {
  if (!isDetectedTask(value)) return null;
  const senderOrigin = new URL(senderUrl).origin;
  const { odooOrigin } = await getSettings();
  if (value.app) {
    const site = await taskSiteFor(senderOrigin);
    const key = site ? taskPageKey(site.page, value.url) : null;
    // The reported page must be the tab's own task page on that site.
    if (
      !site ||
      site.origin === odooOrigin ||
      !key ||
      key !== value.app.key ||
      new URL(value.url).origin !== senderOrigin ||
      taskPageKey(site.page, senderUrl) !== key
    )
      return null;
    return trimmed(value, { origin: site.origin, recordId: 0, app: { name: site.name, key } });
  }
  const parsed = parseOdooTaskUrl(value.url, { assumeTask: true });
  // Trust only what matches the tab's own address on the configured Odoo.
  if (
    !parsed ||
    parsed.origin !== odooOrigin ||
    senderOrigin !== odooOrigin ||
    parsed.recordId !== value.recordId
  )
    return null;
  return trimmed(value, { origin: parsed.origin, recordId: parsed.recordId });
}

/** Stores what the detector saw in a tab of a configured task app, and updates the badge. */
export async function setDetected(tabId: number, value: unknown, senderUrl: string | undefined) {
  const task = senderUrl ? await trustedTask(value, senderUrl) : null;
  if (task) await chrome.storage.session.set({ [detectedKey(tabId)]: task });
  else await chrome.storage.session.remove(detectedKey(tabId));
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#cc003c' }).catch(() => undefined);
  await chrome.action.setBadgeText({ tabId, text: task ? '+' : '' }).catch(() => undefined);
  const appName = task?.app?.name ?? 'Odoo';
  await chrome.action
    .setTitle({
      tabId,
      title: task ? `Chambapp · Añadir «${task.title || `tarea de ${appName}`}»` : 'Chambapp',
    })
    .catch(() => undefined);
}

/** Whether the tab still shows the detected task. */
function stillShown(detected: DetectedTask, url: string | undefined, site: TaskSite | null) {
  if (!url) return false;
  if (detected.app) return !!site && taskPageKey(site.page, url) === detected.app.key;
  const current = parseOdooTaskUrl(url, { assumeTask: true });
  return current?.recordId === detected.recordId && current.origin === detected.origin;
}

/** Key of a stored task's link on the app of the detected task (null for Odoo tasks). */
async function appKeyFor(detected: DetectedTask) {
  if (!detected.app) return undefined;
  const site = await taskSiteFor(detected.origin);
  return site ? (url: string) => taskPageKey(site.page, url) : undefined;
}

export async function forgetTab(tabId: number) {
  await chrome.storage.session.remove(detectedKey(tabId));
}

export async function tabContext(tabId: number): Promise<TabContext> {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const detected = await detectedFor(tabId);
  const base: TabContext = {
    tabId,
    url: tab?.url ?? null,
    detected: null,
    existing: null,
    suggestedProjectId: null,
    projects: [],
  };
  // A detection only counts while the tab still shows that record.
  if (!detected) return base;
  const site = detected.app ? await taskSiteFor(detected.origin) : null;
  if (!stillShown(detected, tab?.url, site)) return base;
  const { account } = await requireSession();
  const local = await localData(account);
  const [tasks, projects] = await Promise.all([
    allTasks(account, local),
    allProjects(account, local),
  ]);
  const names = new Map(projects.map((project) => [project.id, project.nombre]));
  const existing = findExistingTask(tasks, detected, await appKeyFor(detected));
  const active = projects.filter((project) => !project.archivado_en);
  return {
    ...base,
    detected,
    existing: existing
      ? {
          kind: existing.kind,
          titulo: existing.task.titulo,
          proyecto: names.get(existing.task.proyecto_id) ?? '',
        }
      : null,
    suggestedProjectId: suggestProject(projects, detected.projectName)?.id ?? null,
    projects: active.map((project) => ({
      id: project.id,
      nombre: project.nombre,
      origen: project.origen === 'local' ? ('local' as const) : ('nube' as const),
    })),
  };
}

// Reads include the data kept in the browser when a Chambapp tab can give it; a task
// goes where its project lives and a new project where the user's preference says.
const importTask = createImporter<Project, Task>({
  loadProjects,
  loadTasks: loadTasksForSync,
  loadWorkspace: async (account, appTabId) => {
    const local = await localData(account, appTabId);
    const [tasks, projects] = await Promise.all([
      allTasks(account, local),
      allProjects(account, local),
    ]);
    return { tasks, projects };
  },
  createProject: async (name, account, appTabId) => {
    const userId = cloudUser(account);
    if (!userId || (await loadStorageMode(account)) === 'nube') return createProject(name, account);
    const created = await askApp<Project>(
      userId,
      { kind: 'crear-proyecto', nombre: name },
      undefined,
      appTabId,
    );
    return { ...created, origen: 'local' };
  },
  createTask: async (task, account, project, appTabId) => {
    const userId = cloudUser(account);
    if (project.origen !== 'local' || !userId) return createTask(task, account);
    const created = await askApp<Task>(
      userId,
      { kind: 'crear-tarea', tarea: task },
      undefined,
      appTabId,
    );
    return { ...created, origen: 'local' };
  },
});

export async function loadTasksForSync(account: string, appTabId?: number) {
  return allTasks(account, await localData(account, appTabId));
}

export async function importAssigned(
  account: string,
  appTabId: number,
  task: DetectedTask,
  beforeWrite: () => Promise<void>,
) {
  const detected = trimmed(task, { origin: task.origin, recordId: task.recordId });
  return importTask({
    userId: account,
    appTabId,
    detected,
    title: detected.title,
    choice: 'automatic',
    allowPossibleDuplicate: false,
    code: assignedTaskCode(detected),
    descripcion: cleanTaskDescription(detected.description),
    beforeWrite,
  });
}

export async function importDetected(input: {
  tabId: number;
  title: string;
  choice: ImportChoice;
  allowPossibleDuplicate: boolean;
  /** Odoo code as the user left it in the popup ('' or null: none). */
  code?: string | null;
  /** Estimate in minutes as the user left it (null: none). */
  estimacionMinutos?: number | null;
  /** Markdown description as the user left it ('' or null: none). */
  descripcion?: string | null;
}) {
  const detected = await detectedFor(input.tabId);
  if (!detected) throw new Error('Abre una tarea para añadirla.');
  // The importer passes this account key to every read and write it makes.
  const typedCode = typeof input.code === 'string' ? input.code.trim() : '';
  const code = typedCode ? normalizeOdooCode(typedCode) : null;
  if (typedCode && !code)
    throw new Error('El ID de Odoo debe ser una T seguida de números, por ejemplo T457973.');
  const estimate = input.estimacionMinutos ?? null;
  if (estimate !== null && !isEstimate(estimate)) throw new Error('La estimación no es válida.');
  if (
    input.descripcion !== undefined &&
    input.descripcion !== null &&
    (typeof input.descripcion !== 'string' ||
      input.descripcion.length > MAX_TASK_DESCRIPTION_LENGTH)
  )
    throw new Error('La descripción es demasiado larga.');
  const { account } = await requireSession();
  const result = await importTask({
    descripcion:
      input.descripcion === undefined
        ? cleanTaskDescription(detected.description)
        : cleanTaskDescription(input.descripcion),
    code: input.code === undefined ? detected.code : code,
    estimacionMinutos: input.estimacionMinutos === undefined ? detected.plannedMinutes : estimate,
    userId: account,
    detected,
    title: input.title,
    choice: input.choice,
    allowPossibleDuplicate: input.allowPossibleDuplicate,
    appKey: await appKeyFor(detected),
  });
  return { kind: result.kind, titulo: result.task.titulo };
}
