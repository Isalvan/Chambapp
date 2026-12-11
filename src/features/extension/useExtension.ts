import { createContext, useContext } from 'react';
import type {
  OdooRequest,
  OdooSyncAction,
  QueueAction,
  QueueSummaryItem,
  ReminderAction,
} from './protocol';
import type { OdooSyncState } from './useOdooSync';
import type { LedgerState, Reminder, ReminderScope } from '../../domain/reminders';
import type { HeraRequestsSnapshot } from './heraRequests';
import { tx, msg } from '../../i18n/tx.ts';

export type ExtensionStatus = {
  /** The Chambapp extension answered in this tab. */
  available: boolean;
  /** Signed in to the extension with the same account as the app. */
  connected: boolean;
  /** Extension signed in with another account (or none) while installed. */
  otherAccount: boolean;
  /** Configured Odoo origin with its permission granted; null otherwise. */
  odooOrigin: string | null;
  /** Installed extension version, when it answered. */
  version: string | null;
  /** Asks the extension again (the tutorial polls while it is open). */
  refresh: () => void;
  /** Opens the installation tutorial; with `download`, it starts the download first. */
  openTutorial: (options?: { download?: boolean }) => void;
  queue: QueueSummaryItem[];
  heraRequests: HeraRequestsSnapshot | null;
  odooSync: {
    supported: boolean;
    state: OdooSyncState | null;
    start: (action: OdooSyncAction) => void;
  };
  send: (request: OdooRequest) => Promise<{ ok: boolean; error: string }>;
  act: (requestId: string, action: QueueAction) => Promise<{ ok: boolean; error: string }>;
  /** The connected extension shows the reminders as system notifications. */
  reminders: boolean;
  /** Done/snoozed states the extension reported for the reminders the app sent. */
  reminderStates: Record<string, LedgerState>;
  postReminders: (scope: ReminderScope, reminders: Reminder[]) => void;
  reminderAction: (scope: ReminderScope, reminderId: string, action: ReminderAction) => void;
  /** Reason why these entries or tasks cannot change now (being sent to Odoo); null if free. */
  lockReason: (target: {
    entryIds?: readonly string[];
    taskIds?: readonly string[];
  }) => string | null;
};

export const SENDING_TO_ODOO = msg(
  'Se está enviando a Odoo: espera a que termine o resuélvelo en Parte semanal.',
);

const offline: ExtensionStatus = {
  available: false,
  connected: false,
  otherAccount: false,
  odooOrigin: null,
  version: null,
  refresh: () => {},
  openTutorial: () => {},
  queue: [],
  heraRequests: null,
  odooSync: { supported: false, state: null, start: () => {} },
  send: async () => ({ ok: false, error: tx('La extensión de Chambapp no está disponible.') }),
  act: async () => ({ ok: false, error: tx('La extensión de Chambapp no está disponible.') }),
  reminders: false,
  reminderStates: {},
  postReminders: () => {},
  reminderAction: () => {},
  lockReason: () => null,
};

export const ExtensionContext = createContext<ExtensionStatus>(offline);

export function useExtension() {
  return useContext(ExtensionContext);
}
