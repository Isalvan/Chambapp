import { foldText } from './elementFingerprint.ts';
import {
  cleanProjectName,
  findExistingTask,
  fold,
  normalizeOdooCode,
  parseOdooTaskUrl,
  suggestProject,
} from './odooTask.ts';
import type { DetectedTask } from './odooTask.ts';

export type TaskLink = { url: string; origin: string; recordId: number };

/** Only explicit task links from the chosen Odoo; keep the first URL for each record. */
export function collectTaskLinks(hrefs: Iterable<string>, listUrl: string): TaskLink[] {
  const origin = new URL(listUrl).origin;
  const links = new Map<number, TaskLink>();
  for (const href of hrefs) {
    let url: string;
    try {
      url = new URL(href, listUrl).href;
    } catch {
      continue;
    }
    const task = parseOdooTaskUrl(url);
    if (task?.origin === origin && !links.has(task.recordId)) {
      links.set(task.recordId, { ...task, url });
    }
  }
  return [...links.values()];
}

export function existingAssignedTask<T extends Parameters<typeof findExistingTask>[0][number]>(
  tasks: readonly T[],
  link: TaskLink,
  code: string | null = null,
) {
  const byLink = findExistingTask(tasks, { ...link, code: null });
  if (byLink) return byLink;
  const codes = new Set([normalizeOdooCode(code), `T${link.recordId}`]);
  const task = tasks.find((task) => {
    const code = normalizeOdooCode(task.odoo_id);
    return !task.eliminado_en && code && codes.has(code);
  });
  return task ? { kind: 'possible' as const, task } : null;
}

export function assignedTaskCode(task: Pick<DetectedTask, 'code' | 'recordId'>): string {
  return normalizeOdooCode(task.code) ?? `T${task.recordId}`;
}

export function assignedProjectChoice(
  projects: Parameters<typeof suggestProject>[0],
  odooName: string,
) {
  const name = cleanProjectName(odooName) || 'Odoo';
  const project =
    projects.find(
      (row) => !row.eliminado_en && !row.archivado_en && fold(row.nombre) === fold(odooName),
    ) ?? suggestProject(projects, name);
  return project
    ? ({ kind: 'project', projectId: project.id } as const)
    : ({ kind: 'new-project', name } as const);
}

export const DEFAULT_CLOSED_TEXTS = [
  'hecho',
  'hecha',
  'cerrado',
  'cerrada',
  'done',
  'cancelado',
  'cancelada',
  'canceled',
];

export function isClosedStatus(
  text: string,
  closedTexts: readonly string[] = DEFAULT_CLOSED_TEXTS,
) {
  const status = foldText(text);
  return !!status && closedTexts.some((label) => foldText(label) === status);
}

/** A saved link is authoritative; a code alone can open the legacy task form URL. */
export function linkedTask(
  task: { odoo_url: string | null; odoo_id: string | null },
  origin: string,
): TaskLink | null {
  if (task.odoo_url) {
    const parsed = parseOdooTaskUrl(task.odoo_url, { assumeTask: true });
    return parsed?.origin === origin ? { ...parsed, url: task.odoo_url } : null;
  }
  const id = normalizeOdooCode(task.odoo_id)?.slice(1);
  if (id) {
    const url = new URL(`/web#id=${id}&model=project.task&view_type=form`, origin).href;
    const parsed = parseOdooTaskUrl(url);
    if (parsed) return { ...parsed, url };
  }
  return null;
}
