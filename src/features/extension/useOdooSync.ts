import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { msg } from '../../i18n/tx';
import { dataGeneration } from '../../lib/localGeneration';
import { APP_SOURCE, isExtensionMessage } from './protocol';
import type {
  AppMessage,
  OdooSyncAction,
  OdooSyncProgress,
  OdooSyncRequest,
  OdooSyncResult,
} from './protocol';

export type OdooSyncState = { action: OdooSyncAction } & (
  { progress: OdooSyncProgress; result: null } | { progress: null; result: OdooSyncResult }
);

type Active = OdooSyncRequest & { timer?: ReturnType<typeof setTimeout> };

const sameScope = (job: OdooSyncRequest, userId: string | null) =>
  job.userId === userId && job.generation === dataGeneration();

export function useOdooSync(userId: string | null, enabled: boolean) {
  const queryClient = useQueryClient();
  const active = useRef<Active | null>(null);
  const [record, setRecord] = useState<{ job: OdooSyncRequest; state: OdooSyncState } | null>(null);

  const finish = useCallback(
    (job: Active, result: OdooSyncResult) => {
      if (active.current !== job) return;
      clearTimeout(job.timer);
      active.current = null;
      setRecord({ job, state: { action: job.action, progress: null, result } });
      void queryClient
        .invalidateQueries({ queryKey: ['workspace', job.userId] })
        .catch(() => undefined);
    },
    [queryClient],
  );

  const renew = useCallback(
    (job: Active) => {
      clearTimeout(job.timer);
      job.timer = setTimeout(
        () =>
          finish(job, {
            imported: [],
            existing: 0,
            closed: [],
            errors: [],
            error: msg('La extensión dejó de responder durante la sincronización con Odoo.'),
          }),
        120_000,
      );
    },
    [finish],
  );

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== location.origin) return;
      const message: unknown = event.data;
      if (!isExtensionMessage(message)) return;
      if (message.type !== 'odoo-sync-progress' && message.type !== 'odoo-sync-result') return;
      const job = active.current;
      if (!job || job.requestId !== message.requestId || !sameScope(job, userId)) return;
      if (message.type === 'odoo-sync-result') finish(job, message.result);
      else {
        renew(job);
        setRecord({ job, state: { action: job.action, progress: message.progress, result: null } });
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [finish, renew, userId]);

  useEffect(
    () => () => {
      clearTimeout(active.current?.timer);
      active.current = null;
    },
    [],
  );

  const start = useCallback(
    (action: OdooSyncAction) => {
      if (!userId || !enabled || (active.current && sameScope(active.current, userId))) return;
      clearTimeout(active.current?.timer);
      const request: OdooSyncRequest = {
        action,
        requestId: crypto.randomUUID(),
        userId,
        generation: dataGeneration(),
      };
      const job = { ...request };
      active.current = job;
      setRecord({ job, state: { action, progress: { phase: 'preparing' }, result: null } });
      renew(job);
      window.postMessage(
        { source: APP_SOURCE, type: 'odoo-sync', ...request } satisfies AppMessage,
        location.origin,
      );
    },
    [enabled, renew, userId],
  );

  const state = record && sameScope(record.job, userId) ? record.state : null;
  return useMemo(() => ({ state, start }), [state, start]);
}
