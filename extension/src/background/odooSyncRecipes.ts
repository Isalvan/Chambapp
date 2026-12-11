import { isUuid } from '../../../src/features/extension/protocol';
import { parseOdooTaskUrl } from '../shared/odooTask';
import { isOdooLogin, parseAssignedRecipe, parseClosedRecipe } from '../shared/odooSyncRecipe';
import type { SyncRecipeKind, SyncRecipes } from '../shared/odooSyncRecipe';
import { getSettings, hasOdooPermission } from './settings';

const key = (kind: SyncRecipeKind, origin: string) => `chambapp_odoo_sync_v1:${kind}:${origin}`;
const teachingKey = (tabId: number) => `chambapp_odoo_sync_teaching:${tabId}`;

export async function syncRecipes(origin: string): Promise<SyncRecipes> {
  const assigned = key('assigned', origin);
  const closed = key('closed', origin);
  const stored = await chrome.storage.local.get([assigned, closed]);
  return {
    assigned: parseAssignedRecipe(stored[assigned], origin),
    closed: parseClosedRecipe(stored[closed]),
  };
}

function recipeKind(kind: unknown): SyncRecipeKind {
  if (kind !== 'assigned' && kind !== 'closed') throw new Error('Receta de Odoo no válida.');
  return kind;
}

async function configuredOrigin() {
  const { odooOrigin } = await getSettings();
  if (!odooOrigin || !(await hasOdooPermission(odooOrigin)))
    throw new Error('Configura el acceso a Odoo en los ajustes de la extensión.');
  return odooOrigin;
}

export async function syncRecipeFlags() {
  const { odooOrigin } = await getSettings();
  const recipes = odooOrigin ? await syncRecipes(odooOrigin) : null;
  return { assigned: !!recipes?.assigned, closed: !!recipes?.closed };
}

export async function forgetSyncRecipe(value: unknown) {
  const kind = recipeKind(value);
  await chrome.storage.local.remove(key(kind, await configuredOrigin()));
  return syncRecipeFlags();
}

export async function startSyncRecorder(tabId: number, value: unknown) {
  const kind = recipeKind(value);
  if (!Number.isInteger(tabId) || tabId < 0) throw new Error('Pestaña no válida.');
  const origin = await configuredOrigin();
  const { url } = await chrome.tabs.get(tabId);
  if (!url || new URL(url).origin !== origin || isOdooLogin(url))
    throw new Error('Abre tu Odoo configurado y comprueba que has iniciado sesión.');
  if (kind === 'assigned' && parseOdooTaskUrl(url))
    throw new Error('Abre primero la lista de tareas de Odoo.');
  if (kind === 'closed' && !parseOdooTaskUrl(url, { assumeTask: true }))
    throw new Error('Abre primero la ficha de una tarea cerrada en Odoo.');

  const config = { kind, token: crypto.randomUUID(), url };
  await chrome.storage.session.set({ [teachingKey(tabId)]: config });
  const target = { tabId, frameIds: [0] };
  await chrome.scripting.executeScript({ target, files: ['/content/odoo-sync-recorder.js'] });
  const [opened] = await chrome.scripting.executeScript({
    target,
    func: (settings: typeof config) => globalThis.__chambappSyncRecorder?.(settings),
    args: [config],
  });
  if (!opened?.result)
    throw new Error('La página de Odoo ha cambiado. Vuelve a abrir la extensión.');
}

export async function forgetSyncTeaching(tabId: number) {
  await chrome.storage.session.remove(teachingKey(tabId));
}

export async function saveSyncRecipe(
  tabId: number,
  url: string | undefined,
  value: unknown,
  token: unknown,
  raw: unknown,
) {
  const origin = await configuredOrigin();
  const kind = recipeKind(value);
  const sessionKey = teachingKey(tabId);
  const config = (await chrome.storage.session.get(sessionKey))[sessionKey] as
    { token: string; kind: SyncRecipeKind; url: string } | undefined;
  if (
    !url ||
    new URL(url).origin !== origin ||
    isOdooLogin(url) ||
    !isUuid(token) ||
    config?.kind !== kind ||
    config.token !== token
  )
    throw new Error('Vuelve a iniciar el recuadro de enseñanza desde el icono de Chambapp.');
  const recipe = kind === 'assigned' ? parseAssignedRecipe(raw, origin) : parseClosedRecipe(raw);
  if (!recipe || ('listUrl' in recipe && recipe.listUrl !== config.url))
    throw new Error(
      kind === 'assigned'
        ? 'La receta de tareas asignadas no es válida.'
        : 'Elige el elemento de estado y escribe al menos un estado de cierre válido.',
    );
  await chrome.storage.local.set({ [key(kind, origin)]: recipe });
  await forgetSyncTeaching(tabId);
}
