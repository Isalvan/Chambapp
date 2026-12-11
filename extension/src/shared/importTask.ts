import { normalizeOdooUrl } from '../../../src/domain/odoo.ts';
import { findExistingTask, fold } from './odooTask.ts';
import type { DetectedTask } from './odooTask.ts';
import { assignedProjectChoice, existingAssignedTask } from './odooSync.ts';

export type ImportChoice =
  { kind: 'project'; projectId: string } | { kind: 'new-project'; name: string };

export type ImportInput = {
  /** Account that asked for the import: every read and write is bound to it. */
  userId: string;
  detected: DetectedTask;
  title: string;
  choice: ImportChoice | 'automatic';
  /** Automatic imports use the requesting tab's local data. */
  appTabId?: number;
  beforeWrite?: () => Promise<void>;
  /** Required when only the T… code matches an existing task. */
  allowPossibleDuplicate: boolean;
  /** Odoo code to keep (edited in the popup); absent: the detected one. */
  code?: string | null;
  /** Estimate in minutes; absent: what Odoo showed (planned hours). */
  estimacionMinutos?: number | null;
  /** Markdown description; absent: the one read from Odoo. */
  descripcion?: string | null;
  /** Another app's task: the key of a stored task link (see findExistingTask). */
  appKey?: (url: string) => string | null;
};

type ProjectLike = {
  id: string;
  nombre: string;
  archivado_en: string | null;
  eliminado_en: string | null;
};
type TaskLike = {
  id: string;
  titulo: string;
  proyecto_id: string;
  odoo_id: string | null;
  odoo_url: string | null;
  eliminado_en: string | null;
};

/** Each method must fail when the signed-in account is no longer `userId`. */
export type ImportRepository<P extends ProjectLike, T extends TaskLike> = {
  loadProjects(userId: string): Promise<P[]>;
  loadTasks(userId: string, appTabId?: number): Promise<T[]>;
  loadWorkspace?(userId: string, appTabId?: number): Promise<{ tasks: T[]; projects: P[] }>;
  createProject(name: string, userId: string, appTabId?: number): Promise<P>;
  createTask(
    task: {
      proyecto_id: string;
      titulo: string;
      odoo_id: string | null;
      odoo_url: string | null;
      estimacion_minutos: number | null;
      descripcion: string | null;
    },
    userId: string,
    project: P,
    appTabId?: number,
  ): Promise<T>;
};

export type ImportResult<T> =
  | { kind: 'created'; task: T }
  | { kind: 'existing'; task: T }
  | { kind: 'possible-duplicate'; task: T };

/**
 * Runs every import of the extension one after another, and gives a second
 * request for the same Odoo record the promise of the first one. With the
 * fresh read inside the lock, reopening the popup or double clicking cannot
 * create the task twice from this browser.
 */
export function createImporter<P extends ProjectLike, T extends TaskLike>(
  repository: ImportRepository<P, T>,
) {
  let chain: Promise<unknown> = Promise.resolve();
  const inFlight = new Map<string, Promise<ImportResult<T>>>();

  async function run(input: ImportInput): Promise<ImportResult<T>> {
    const title = input.title.trim();
    if (!title) throw new Error('Escribe el nombre de la tarea.');
    if ([...title].length > 300)
      throw new Error('El nombre de la tarea admite hasta 300 caracteres.');
    const { userId, appTabId } = input;
    const { tasks, projects } = repository.loadWorkspace
      ? await repository.loadWorkspace(userId, appTabId)
      : await Promise.all([repository.loadTasks(userId), repository.loadProjects(userId)]).then(
          ([tasks, projects]) => ({ tasks, projects }),
        );
    const code = input.code === undefined ? input.detected.code : input.code;
    const estimate =
      input.estimacionMinutos === undefined
        ? (input.detected.plannedMinutes ?? null)
        : input.estimacionMinutos;
    const automatic = input.choice === 'automatic';
    const existing = automatic
      ? existingAssignedTask(tasks, input.detected, code)
      : findExistingTask(tasks, { ...input.detected, code }, input.appKey);
    if (existing?.kind === 'same') return { kind: 'existing', task: existing.task };
    if (existing?.kind === 'possible' && (automatic || !input.allowPossibleDuplicate))
      return { kind: 'possible-duplicate', task: existing.task };
    const choice =
      input.choice === 'automatic'
        ? assignedProjectChoice(projects, input.detected.projectName)
        : input.choice;
    let project: P | undefined;
    if (choice.kind === 'project') {
      project = projects.find(
        (item) => item.id === choice.projectId && !item.eliminado_en && !item.archivado_en,
      );
      if (!project) throw new Error('El proyecto elegido ya no está disponible.');
    } else {
      const name = choice.name.replace(/\s+/g, ' ').trim();
      if (!name) throw new Error('Escribe el nombre del proyecto.');
      project = projects.find(
        (item) => !item.eliminado_en && !item.archivado_en && fold(item.nombre) === fold(name),
      );
      if (!project) {
        await input.beforeWrite?.();
        project = await repository.createProject(name, userId, appTabId);
      }
    }
    await input.beforeWrite?.();
    if (automatic) {
      const current = await repository.loadTasks(userId, appTabId);
      const duplicate = existingAssignedTask(current, input.detected, code);
      if (duplicate) return { kind: 'existing', task: duplicate.task };
    }
    const task = await repository.createTask(
      {
        proyecto_id: project.id,
        titulo: title,
        odoo_id: code,
        odoo_url: normalizeOdooUrl(input.detected.url),
        estimacion_minutos: estimate,
        descripcion:
          input.descripcion === undefined
            ? input.detected.description?.trim() || null
            : input.descripcion?.trim() || null,
      },
      userId,
      project,
      appTabId,
    );
    return { kind: 'created', task };
  }

  return function importTask(input: ImportInput): Promise<ImportResult<T>> {
    const key = `${input.userId}|${input.detected.app?.key ?? `${input.detected.origin}#${input.detected.recordId}`}|${input.choice === 'automatic' ? 'automatic' : 'manual'}`;
    const current = inFlight.get(key);
    if (current) return current;
    const next = chain.then(() => run(input));
    chain = next.catch(() => undefined);
    inFlight.set(key, next);
    void next.finally(() => inFlight.delete(key)).catch(() => undefined);
    return next;
  };
}
