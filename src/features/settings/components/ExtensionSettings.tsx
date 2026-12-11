import { Panel } from '../../../shared/ui/Panel';
import { Button } from '../../../shared/ui/Button';
import { useExtension } from '../../extension/useExtension';
import '../../extension/extension.css';
import { tx } from '../../../i18n/tx';
import { ExtensionVersions } from './ExtensionVersions';

function Check({ ok, text }: { ok: boolean; text: string }) {
  return (
    <p className={`ext-live ${ok ? 'ext-live--ok' : ''}`}>
      <span className="ext-live__dot" aria-hidden="true" />
      {text}
    </p>
  );
}

/** Installation status of the browser extension, its tutorial and the download. */
export function ExtensionSettings() {
  const extension = useExtension();
  return (
    <section id="extension">
      <Panel title={tx('Extensión de navegador')} icon="zap">
        <p className="muted">
          {tx(
            'Importa tareas de Odoo, envía partes desde Semana y rellena tus contraseñas desde Chrome, Edge o Firefox.',
          )}
        </p>
        <div className="ext-settings__checks" role="status" aria-live="polite">
          <Check
            ok={extension.available}
            text={
              extension.available
                ? tx('Instalada en este navegador (versión {{0}}).', { 0: extension.version })
                : tx('No se detecta en este navegador.')
            }
          />
          <Check
            ok={extension.connected}
            text={
              extension.connected
                ? tx('Conectada con esta cuenta.')
                : tx('Sin sesión con esta cuenta: inicia sesión desde el icono de la extensión.')
            }
          />
          <Check
            ok={!!extension.odooOrigin}
            text={
              extension.odooOrigin
                ? tx('Odoo configurado: {{0}}.', { 0: extension.odooOrigin })
                : tx('Odoo sin configurar en la extensión (solo hace falta para los partes).')
            }
          />
        </div>
        <div className="actions">
          <Button variant="primary" icon="info" onClick={() => extension.openTutorial()}>
            {tx('Ver tutorial de instalación')}
          </Button>
          <Button icon="download" onClick={() => extension.openTutorial({ download: true })}>
            {extension.available ? tx('Descargar la última versión') : tx('Descargar extensión')}
          </Button>
        </div>
        <ExtensionVersions installed={extension.available ? extension.version : null} />
      </Panel>
    </section>
  );
}
