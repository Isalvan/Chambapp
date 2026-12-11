import { tx } from '../../../i18n/tx';
import { Button } from '../../../shared/ui/Button';
import { Notice } from '../../../shared/ui/Panel';
import { useExtension } from '../../extension/useExtension';
import type { OdooSyncProgress } from '../../extension/protocol';

function useSyncControls() {
  const { connected, odooOrigin, odooSync, queue } = useExtension();
  let reason = '';
  if (!connected) reason = tx('Conecta la extensión de Chambapp para sincronizar con Odoo.');
  else if (!odooSync.supported)
    reason = tx('Actualiza la extensión de Chambapp para sincronizar con Odoo.');
  else if (!odooOrigin) reason = tx('Configura el acceso a Odoo en los ajustes de la extensión.');
  else if (queue.some((item) => item.status === 'processing' || item.status === 'pending'))
    reason = tx('Espera a que termine el envío de partes a Odoo.');
  return { reason, ...odooSync };
}

export function OdooSyncButtons() {
  const { reason, state, start } = useSyncControls();
  const busy = !!state?.progress;
  return (
    <>
      <Button
        id="odoo-sync-import-assigned"
        icon="refresh"
        disabled={!!reason || busy}
        aria-describedby={reason ? 'odoo-sync-unavailable' : undefined}
        onClick={() => start('import-assigned')}
      >
        {tx('Sincronizar tareas asignadas')}
      </Button>
      <Button
        id="odoo-sync-close-done"
        icon="check"
        disabled={!!reason || busy}
        aria-describedby={reason ? 'odoo-sync-unavailable' : undefined}
        onClick={() => start('close-done')}
      >
        {tx('Cerrar tareas cerradas en Odoo')}
      </Button>
    </>
  );
}

function progressText(progress: OdooSyncProgress) {
  switch (progress.phase) {
    case 'preparing':
      return tx('Preparando la sincronización con Odoo…');
    case 'listing':
      return tx('Leyendo la página {{page}} de Odoo…', { page: progress.page });
    case 'reviewing':
      return tx('Revisando {{current}} de {{total}}…', {
        current: progress.current,
        total: progress.total,
      });
  }
}

export function OdooSyncFeedback() {
  const { reason, state } = useSyncControls();
  const result = state?.result;
  const assigned = state?.action === 'import-assigned';
  return (
    <>
      {reason ? (
        <p id="odoo-sync-unavailable" className="muted">
          {reason}
        </p>
      ) : null}
      {state?.progress ? <p role="status">{progressText(state.progress)}</p> : null}
      {result ? (
        <section aria-live="polite">
          <Notice title={tx('Resultado de la sincronización con Odoo')} icon="refresh">
            {result.error ? <p role="alert">{tx(result.error)}</p> : null}
            {assigned ? (
              <>
                <p>{tx('Tareas importadas ({{total}})', { total: result.imported.length })}</p>
                {result.imported.length ? (
                  <ul>
                    {result.imported.map((title, index) => (
                      <li key={index}>{title}</li>
                    ))}
                  </ul>
                ) : null}
                <p>
                  {tx('Tareas que ya estaban en Chambapp ({{total}})', { total: result.existing })}
                </p>
              </>
            ) : (
              <>
                <p>{tx('Tareas cerradas ({{total}})', { total: result.closed.length })}</p>
                {result.closed.length ? (
                  <ul>
                    {result.closed.map((title, index) => (
                      <li key={index}>{title}</li>
                    ))}
                  </ul>
                ) : null}
              </>
            )}
            <p>{tx('Errores por tarea ({{total}})', { total: result.errors.length })}</p>
            {result.errors.length ? (
              <ul>
                {result.errors.map(({ task, message }, index) => (
                  <li key={index}>
                    <strong>{task}</strong> · {tx(message)}
                  </li>
                ))}
              </ul>
            ) : null}
          </Notice>
        </section>
      ) : null}
    </>
  );
}
