import type { CredentialSecret } from '../../../src/features/passwords/credentials.model';
import type {
  OdooRequest,
  QueueAction,
  QueueStatus,
} from '../../../src/features/extension/protocol';
import type { DetectedTask } from './odooTask';
import type { ImportChoice } from './importTask';
import type { QueuePhase } from './queue';
import type { DateFormat } from './automation';
import type { Backend } from './backend';
import type { HeraAction, HeraDayPlan } from './hera';
import type { TaskSite } from './taskSites';
import type { SyncRecipeKind } from './odooSyncRecipe';

export type VaultStatus = 'signed-out' | 'none' | 'locked' | 'unlocked';

/** 0 = lock only when the browser closes. */
export const AUTO_LOCK_OPTIONS = [5, 15, 30, 60, 0] as const;
export type AutoLock = (typeof AUTO_LOCK_OPTIONS)[number];

export type Settings = {
  /** Where the data lives: the cloud account or a local installation (Plan 12). */
  backend: Backend;
  /** Address of the local installation, e.g. http://127.0.0.1:47800. */
  localOrigin: string;
  odooOrigin: string | null;
  odooDateFormat: DateFormat;
  autoLockMinutes: AutoLock;
};

export type ExtensionState = {
  version: string;
  /** Local mode: why the installation cannot be reached (null when it answers). */
  localProblem: string | null;
  user: { id: string; email: string | null } | null;
  vault: VaultStatus;
  settings: Settings;
  odooPermission: boolean;
  /** Task apps whose fields the user picked (Odoo's own included). */
  taskSites: TaskSite[];
  odooSyncRecipes: Record<SyncRecipeKind, boolean>;
};

export type ProjectOption = { id: string; nombre: string; origen?: 'nube' | 'local' };

/** Credential as the popup sees it: secret values stay in the worker until asked for. */
export type CredentialView = {
  id: string;
  version: number;
  proyectoId: string;
  proyecto: string;
  readable: boolean;
  nombre: string;
  url: string;
  campos: { id: string; etiqueta: string; secreto: boolean; valor: string | null }[];
};

export type TabContext = {
  tabId: number;
  url: string | null;
  detected: DetectedTask | null;
  existing: { kind: 'same' | 'possible'; titulo: string; proyecto: string } | null;
  suggestedProjectId: string | null;
  projects: ProjectOption[];
};

export type QueueView = {
  requestId: string;
  status: QueueStatus;
  phase: QueuePhase;
  error: string;
  request: Pick<OdooRequest, 'fecha' | 'descripcion' | 'horasFormato' | 'odooUrl'> & {
    partes: number;
  };
  updatedAt: number;
};

export type AutofillResult =
  | { kind: 'filled'; username: boolean; password: boolean }
  | {
      kind: 'confirm';
      pageHost: string;
      pageOrigin: string;
      insecure: boolean;
      credentialHost: string | null;
    }
  | { kind: 'not-found' };

export type PopupRequest =
  | { type: 'state' }
  | { type: 'sign-in-password'; email: string; password: string }
  | { type: 'sign-in-oauth'; provider: string }
  | { type: 'sign-out' }
  | { type: 'settings-set'; autoLockMinutes: AutoLock }
  | { type: 'date-format-set'; format: DateFormat }
  | { type: 'odoo-origin-set'; origin: string | null }
  | { type: 'backend-set'; backend: Backend; localOrigin: string }
  | { type: 'hera-sync' }
  /** monday: yyyy-mm-dd of the chosen week; absent for this week (or last, on Mondays). */
  | { type: 'hera-week-preview'; monday?: string }
  | { type: 'hera-week-apply'; previewId: string }
  | { type: 'hera-requests-refresh' }
  | { type: 'vault-unlock'; password: string }
  | { type: 'vault-lock' }
  | { type: 'credentials-list' }
  | { type: 'credential-open'; id: string }
  | { type: 'credential-value'; id: string; fieldId: string }
  | {
      type: 'credential-save';
      /** Always set: new entries get their id once, in the form. */
      id: string;
      /** null for a new entry. */
      version: number | null;
      proyectoId: string;
      secret: CredentialSecret;
    }
  | { type: 'autofill'; tabId: number; credentialId: string; confirmedOrigin: string | null }
  | { type: 'tab-context'; tabId: number }
  | {
      type: 'import-task';
      tabId: number;
      title: string;
      choice: ImportChoice;
      allowPossibleDuplicate: boolean;
      code?: string | null;
      estimacionMinutos?: number | null;
      descripcion?: string | null;
    }
  /** Opens the field picker over the page of the tab. */
  | { type: 'picker-start'; tabId: number }
  /** The popup is asking for the site's permission: open the picker once it is granted. */
  | { type: 'picker-pending'; tabId: number }
  /** Opens the imputation recorder over the task page of the tab. */
  | { type: 'recorder-start'; tabId: number }
  /** The popup is asking for the site's permission: open the recorder once it is granted. */
  | { type: 'recorder-pending'; tabId: number }
  /** Forgets how to log time on a site. */
  | { type: 'recipe-remove'; origin: string }
  | { type: 'odoo-sync-recorder-start'; tabId: number; kind: SyncRecipeKind }
  | { type: 'odoo-sync-recipe-remove'; kind: SyncRecipeKind }
  | { type: 'task-site-remove'; origin: string }
  | { type: 'queue-list' }
  | { type: 'queue-action'; requestId: string; action: QueueAction };

/** Result of the "Fichaje" section (background/hera.ts). */
export type HeraSyncResult = {
  text: string;
  action: HeraAction;
  outcome: 'created' | 'closed' | 'already';
  message: string;
};

export type HeraWeekPreview = {
  id: string;
  zone: string;
  days: HeraDayPlan[];
  requestsError?: string;
  /** Days read from Hera (yyyy-mm-dd). */
  dates: string[];
};
export type HeraWeekResult = {
  created: number;
  updated: number;
  remaining: number;
  error?: string;
};

export type PopupResponse<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

/** Sends a request to the service worker from an extension page. */
export async function ask<T>(request: PopupRequest): Promise<T> {
  const response = (await chrome.runtime.sendMessage({ channel: 'page', request })) as
    PopupResponse<T> | undefined;
  if (!response) throw new Error('La extensión no ha respondido. Vuelve a abrirla.');
  if (!response.ok) throw new Error(response.error);
  return response.data;
}
