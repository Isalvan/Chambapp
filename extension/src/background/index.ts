import {
  EXTENSION_SOURCE,
  ODOO_SYNC_CAPABILITY,
  REMINDERS_CAPABILITY,
  isAppMessage,
} from '../../../src/features/extension/protocol';
import type { AppMessage, ExtensionMessage } from '../../../src/features/extension/protocol';
import { ATTEMPT_PORT_PREFIX } from '../shared/automation';
import { isHeraMonday } from '../shared/hera';
import type { ExtensionState, PopupRequest, PopupResponse } from '../shared/messages';
import { accountChange, signInWithPassword, signInWithProvider, signOut } from './auth';
import { autofill } from './autofill';
import {
  forgetReminderData,
  listenToNotifications,
  notificationsAllowed,
  reminderActionFromApp,
  remindersFromApp,
  remindersTick,
} from './reminders';
import {
  applyHeraWeek,
  cachedHeraRequests,
  previewHeraWeek,
  refreshHeraRequests,
  syncHera,
} from './hera';
import {
  clearCredentialCache,
  credentialValue,
  findCredential,
  listCredentials,
  saveCredential,
} from './credentials';
import {
  clearSessionWork,
  enqueue,
  forgetOtherAccounts,
  handleAttemptPort,
  interruptAttempts,
  onQueueChange,
  onTabClosed,
  onWorkspaceChanged,
  processQueue,
  queueAction,
  queueSummary,
  queueViews,
  resolveOrphans,
} from './odooQueue';
import { forgetTab, importDetected, setDetected, tabContext } from './odooTasks';
import { recoverSyncWindow, synchronizeOdoo } from './odooSync';
import {
  forgetSyncRecipe,
  forgetSyncTeaching,
  saveSyncRecipe,
  startSyncRecorder,
  syncRecipeFlags,
} from './odooSyncRecipes';
import {
  onPermissionAdded,
  pickerPending,
  removeRecipe,
  savePicked,
  saveRecipe,
  startPicker,
  startRecorder,
} from './taskSites';
import {
  getSettings,
  getTaskSites,
  hasOdooPermission,
  removeTaskSite,
  setAutoLock,
  setBackend,
  setDateFormat,
  setOdooOrigin,
  syncDetector,
  syncLocalBridge,
} from './settings';
import {
  currentSession,
  localProblem,
  message,
  onLocalAccountChanged,
  resetLocalClient,
} from './supabase';
import {
  appOrigins,
  appTabs,
  onLoadLocalAppOrigin,
  onLocalReply,
  setLocalAppOrigin,
  toApp,
} from './appTabs';
import { applyAutoLock, lock, lockIfExpired, onLock, unlock, vaultStatus } from './vault';

// Every lock drops decrypted entries and closes secret views in open extension pages.
onLock(() => {
  clearCredentialCache();
  void chrome.runtime.sendMessage({ channel: 'vault-locked' }).catch(() => undefined);
});

const TICK = 'chambapp-tick';

/** Origin of the page that sent a message (Firefox has no `sender.origin`: use its URL). */
function senderOrigin(sender: chrome.runtime.MessageSender): string | null {
  if (sender.origin) return sender.origin;
  try {
    return sender.url ? new URL(sender.url).origin : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- account

/** Clears what belonged to another account whenever the signed-in user changes. */
async function syncAccount() {
  await applyBackend();
  const change = await accountChange();
  if (change.changed) await leaveAccount(change.account);
  return change;
}

/**
 * Leaving an account (sign-in as another user, another backend or local address, or
 * a restore that changed the local data generation): secrets are dropped, running
 * Odoo attempts stop through their write boundary (keeping an evidence-based status)
 * and unsent work of other accounts is forgotten; uncertain items stay with their
 * account for review.
 */
async function leaveAccount(account: string | null) {
  await lock();
  clearCredentialCache();
  await interruptAttempts('La extensión ha cambiado de cuenta o de instalación.');
  if (account) await forgetOtherAccounts(account);
}

// A restore or another installation at the local address: leave the previous account.
onLocalAccountChanged((account) => void leaveAccount(account));

onLoadLocalAppOrigin(async () => {
  const settings = await getSettings();
  return settings.backend === 'local' ? settings.localOrigin : null;
});

/** Keeps the app origins in line with the settings (the worker may have restarted). */
async function applyBackend() {
  const settings = await getSettings();
  setLocalAppOrigin(settings.backend === 'local' ? settings.localOrigin : null);
  return settings;
}

async function state(): Promise<ExtensionState> {
  const { userId, email } = await syncAccount();
  const settings = await getSettings();
  return {
    version: chrome.runtime.getManifest().version,
    localProblem: await localProblem(),
    user: userId ? { id: userId, email } : null,
    vault: userId ? await vaultStatus(userId).catch(() => 'locked' as const) : 'signed-out',
    settings,
    odooPermission: await hasOdooPermission(settings.odooOrigin),
    taskSites: await getTaskSites(),
    odooSyncRecipes: await syncRecipeFlags(),
  };
}

// ---------------------------------------------------------------- app tabs

async function hello(): Promise<ExtensionMessage> {
  const session = await currentSession();
  const { odooOrigin } = await getSettings();
  return {
    source: EXTENSION_SOURCE,
    type: 'hello',
    version: chrome.runtime.getManifest().version,
    userId: session?.user.id ?? null,
    odooOrigin: (await hasOdooPermission(odooOrigin)) ? odooOrigin : null,
    capabilities: [REMINDERS_CAPABILITY, ODOO_SYNC_CAPABILITY],
    notifications: await notificationsAllowed(),
  };
}

async function broadcastQueue() {
  await toApp({ source: EXTENSION_SOURCE, type: 'queue', items: await queueSummary() });
  await chrome.runtime.sendMessage({ channel: 'queue-changed' }).catch(() => undefined);
}

onQueueChange(() => void broadcastQueue());
onWorkspaceChanged(() => {
  forgetReminderData();
  void toApp({ source: EXTENSION_SOURCE, type: 'workspace-changed' });
});
// Registered at the top level so a click wakes the worker up.
listenToNotifications();

async function handleApp(
  message: AppMessage,
  tabId: number,
  origin: string,
): Promise<ExtensionMessage | null> {
  if (message.type === 'local-reply') {
    onLocalReply(message, tabId);
    return null;
  }
  if (message.type === 'ping') {
    await toApp({ source: EXTENSION_SOURCE, type: 'queue', items: await queueSummary() }, tabId);
    return hello();
  }
  if (message.type === 'hera-requests-get') {
    const session = await currentSession();
    if (
      !session ||
      session.user.id !== message.userId ||
      session.generation !== message.generation ||
      (session.backend === 'local' && !session.account.startsWith(`local:${origin}|`))
    )
      return null;
    const snapshot = await cachedHeraRequests(session.account);
    const current = await currentSession();
    if (current?.account !== session.account || current.epoch !== session.epoch) return null;
    return {
      source: EXTENSION_SOURCE,
      type: 'hera-requests',
      userId: session.user.id,
      generation: session.generation,
      readAt: snapshot.readAt,
      items: snapshot.items,
    };
  }
  if (message.type === 'reminders-due') {
    const states = await remindersFromApp(message.scope, message.reminders);
    return states ? { source: EXTENSION_SOURCE, type: 'reminders-state', states } : null;
  }
  if (message.type === 'reminder-action') {
    await reminderActionFromApp(message.scope, message.reminderId, message.action);
    return null;
  }
  if (message.type === 'odoo-sync') {
    const requestId = message.requestId;
    void synchronizeOdoo(message, tabId, origin, (progress) =>
      toApp({ source: EXTENSION_SOURCE, type: 'odoo-sync-progress', requestId, progress }, tabId),
    )
      .then(async (result) => {
        await toApp(
          { source: EXTENSION_SOURCE, type: 'odoo-sync-result', requestId, result },
          tabId,
        );
        if (result.imported.length || result.closed.length)
          await toApp({ source: EXTENSION_SOURCE, type: 'workspace-changed' });
      })
      .catch(() => undefined);
    return null;
  }
  if (message.type === 'send-odoo') {
    try {
      const item = await enqueue(message.request);
      return {
        source: EXTENSION_SOURCE,
        type: 'send-result',
        requestId: message.request.requestId,
        ok: true,
        error: item.id === message.request.requestId ? '' : 'Esos partes ya se están enviando.',
      };
    } catch (cause) {
      return {
        source: EXTENSION_SOURCE,
        type: 'send-result',
        requestId: message.request.requestId,
        ok: false,
        error: messageOf(cause),
      };
    }
  }
  try {
    await queueAction(message.requestId, message.action);
    return {
      source: EXTENSION_SOURCE,
      type: 'send-result',
      requestId: message.requestId,
      ok: true,
      error: '',
    };
  } catch (cause) {
    return {
      source: EXTENSION_SOURCE,
      type: 'send-result',
      requestId: message.requestId,
      ok: false,
      error: messageOf(cause),
    };
  }
}

const messageOf = (cause: unknown) => message(cause);

// ---------------------------------------------------------------- popup and options

function isExtensionPage(sender: chrome.runtime.MessageSender) {
  return sender.id === chrome.runtime.id && !!sender.url?.startsWith(chrome.runtime.getURL(''));
}

async function handlePage(request: PopupRequest): Promise<unknown> {
  switch (request.type) {
    case 'state':
      return state();
    case 'sign-in-password':
      await signInWithPassword(String(request.email), String(request.password));
      await syncAccount();
      void processQueue();
      void broadcastHello();
      return state();
    case 'sign-in-oauth':
      await signInWithProvider(String(request.provider));
      await syncAccount();
      void processQueue();
      void broadcastHello();
      return state();
    case 'sign-out': {
      const session = await currentSession();
      await lock();
      if (session) await clearSessionWork(session.account);
      await signOut();
      void broadcastHello();
      return state();
    }
    case 'settings-set':
      await setAutoLock(request.autoLockMinutes);
      await applyAutoLock();
      return state();
    case 'date-format-set':
      await setDateFormat(request.format);
      return state();
    case 'backend-set': {
      await setBackend(request.backend, String(request.localOrigin ?? ''));
      resetLocalClient();
      // Always leave the previous connection, even if the new one cannot be reached yet.
      await leaveAccount(null);
      await applyBackend();
      await syncAccount();
      void injectBridge();
      void processQueue();
      void broadcastHello();
      return state();
    }
    case 'odoo-origin-set':
      await setOdooOrigin(request.origin);
      void broadcastHello();
      return state();
    case 'vault-unlock':
      await unlock(String(request.password));
      return state();
    case 'vault-lock':
      await lock();
      return state();
    case 'credentials-list':
      return listCredentials();
    case 'credential-open': {
      const { row, secret } = await findCredential(String(request.id));
      return { id: row.id, version: row.version, proyectoId: row.proyecto_id, secret };
    }
    case 'credential-value':
      return credentialValue(String(request.id), String(request.fieldId));
    case 'credential-save':
      return saveCredential(request);
    case 'autofill':
      return autofill(Number(request.tabId), String(request.credentialId), request.confirmedOrigin);
    case 'tab-context':
      return tabContext(Number(request.tabId));
    case 'picker-start':
      await startPicker(Number(request.tabId));
      return null;
    case 'picker-pending':
      await pickerPending(Number(request.tabId));
      return null;
    case 'recorder-start':
      await startRecorder(Number(request.tabId));
      return null;
    case 'recorder-pending':
      await pickerPending(Number(request.tabId), 'recorder');
      return null;
    case 'recipe-remove':
      await removeRecipe(String(request.origin));
      return state();
    case 'odoo-sync-recorder-start':
      await startSyncRecorder(request.tabId, request.kind);
      return null;
    case 'odoo-sync-recipe-remove':
      return forgetSyncRecipe(request.kind);
    case 'task-site-remove':
      await removeTaskSite(String(request.origin));
      return state();
    case 'import-task': {
      const result = await importDetected(request);
      if (result.kind === 'created')
        void toApp({ source: EXTENSION_SOURCE, type: 'workspace-changed' });
      return result;
    }
    case 'hera-sync': {
      const result = await syncHera();
      if (result.outcome !== 'already')
        void toApp({ source: EXTENSION_SOURCE, type: 'workspace-changed' });
      return result;
    }
    case 'hera-week-preview':
      if (request.monday !== undefined && !isHeraMonday(request.monday))
        throw new Error('Semana no válida.');
      return previewHeraWeek(request.monday);
    case 'hera-requests-refresh':
      return refreshHeraRequests();
    case 'hera-week-apply': {
      if (
        typeof request.previewId !== 'string' ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(request.previewId)
      )
        throw new Error('Referencia de vista previa no válida.');
      const result = await applyHeraWeek(request.previewId);
      if (result.created || result.updated)
        void toApp({ source: EXTENSION_SOURCE, type: 'workspace-changed' });
      return result;
    }
    case 'queue-list':
      return queueViews();
    case 'queue-action':
      await queueAction(String(request.requestId), request.action);
      return queueViews();
    default:
      throw new Error('Petición no reconocida.');
  }
}

async function broadcastHello() {
  await toApp(await hello());
  await broadcastQueue();
}

// ---------------------------------------------------------------- listeners

chrome.runtime.onMessage.addListener((raw, sender, respond) => {
  const envelope = raw as {
    channel?: string;
    request?: PopupRequest;
    message?: unknown;
    task?: unknown;
    result?: unknown;
    recipe?: unknown;
    kind?: unknown;
    token?: unknown;
  };
  if (envelope?.channel === 'page') {
    if (!isExtensionPage(sender) || !envelope.request) return false;
    handlePage(envelope.request).then(
      (data) => respond({ ok: true, data } satisfies PopupResponse),
      (cause) => respond({ ok: false, error: message(cause) } satisfies PopupResponse),
    );
    return true;
  }
  if (envelope?.channel === 'app') {
    // Only the bridge script, in the top frame of a Chambapp tab.
    if (
      sender.id !== chrome.runtime.id ||
      sender.tab?.id === undefined ||
      sender.frameId !== 0 ||
      !isAppMessage(envelope.message)
    )
      return false;
    const tabId = sender.tab.id;
    const appMessage = envelope.message;
    // The local installation's origin comes from the settings (the worker may have restarted).
    applyBackend()
      .then(() => {
        const origin = senderOrigin(sender);
        if (!origin || !appOrigins().includes(origin)) return null;
        return handleApp(appMessage, tabId, origin);
      })
      .then(respond, () => respond(null));
    return true;
  }
  // 'odoo-detect': detectors injected by an older version, until their tab reloads.
  if (envelope?.channel === 'task-detect' || envelope?.channel === 'odoo-detect') {
    if (sender.id !== chrome.runtime.id || sender.tab?.id === undefined || sender.frameId !== 0)
      return false;
    void setDetected(sender.tab.id, envelope.task ?? null, sender.url);
    return false;
  }
  if (envelope?.channel === 'recipe-save') {
    // Only the recorder, in the top frame of the tab it was opened in.
    if (sender.id !== chrome.runtime.id || sender.tab?.id === undefined || sender.frameId !== 0)
      return false;
    saveRecipe(sender.url, envelope.recipe).then(
      (site) => respond({ ok: true, data: site } satisfies PopupResponse),
      (cause) => respond({ ok: false, error: message(cause) } satisfies PopupResponse),
    );
    return true;
  }
  if (envelope?.channel === 'odoo-sync-recipe-save') {
    if (sender.id !== chrome.runtime.id || sender.tab?.id === undefined || sender.frameId !== 0)
      return false;
    saveSyncRecipe(sender.tab.id, sender.url, envelope.kind, envelope.token, envelope.recipe).then(
      () => respond({ ok: true, data: null } satisfies PopupResponse),
      (cause) => respond({ ok: false, error: message(cause) } satisfies PopupResponse),
    );
    return true;
  }
  if (envelope?.channel === 'picker-save') {
    // Only the picker, in the top frame of the tab it was opened in.
    if (sender.id !== chrome.runtime.id || sender.tab?.id === undefined || sender.frameId !== 0)
      return false;
    savePicked(sender.tab.id, sender.url, (envelope.result ?? {}) as { name?: unknown }).then(
      (site) => respond({ ok: true, data: site } satisfies PopupResponse),
      (cause) => respond({ ok: false, error: message(cause) } satisfies PopupResponse),
    );
    return true;
  }
  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name.startsWith(ATTEMPT_PORT_PREFIX) && port.sender?.id === chrome.runtime.id)
    handleAttemptPort(port);
  else port.disconnect();
});

chrome.permissions.onAdded.addListener(() => void onPermissionAdded().catch(() => undefined));

chrome.tabs.onRemoved.addListener((tabId) => {
  void forgetTab(tabId);
  void forgetSyncTeaching(tabId);
  void onTabClosed(tabId);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== TICK) return;
  void lockIfExpired();
  void resolveOrphans().then(() => processQueue());
  void remindersTick().catch(() => undefined);
});

async function startup() {
  await recoverSyncWindow().catch(() => undefined);
  await chrome.storage.session
    .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
    .catch(() => undefined);
  if (!(await chrome.alarms.get(TICK))) await chrome.alarms.create(TICK, { periodInMinutes: 1 });
  await syncDetector().catch(() => undefined);
  await applyBackend();
  await syncLocalBridge().catch(() => undefined);
  await lockIfExpired();
  await resolveOrphans();
  void processQueue();
}

/** Tabs of Chambapp opened before the install get the bridge now: no reload needed. */
async function injectBridge() {
  for (const tab of await appTabs())
    await chrome.scripting
      .executeScript({
        target: { tabId: tab.id!, frameIds: [0] },
        files: ['/content/app-bridge.js'],
      })
      .catch(() => undefined);
}

chrome.runtime.onInstalled.addListener(() => {
  void startup();
  void injectBridge();
});
chrome.runtime.onStartup.addListener(() => void startup());
void startup();
