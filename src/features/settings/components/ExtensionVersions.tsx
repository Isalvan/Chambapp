import { useState } from 'react';
import { Button } from '../../../shared/ui/Button';
import { tx } from '../../../i18n/tx';
import { formatDate } from '../../../i18n/format';
import {
  EXTENSION_VERSIONS_URL,
  loadExtensionVersions,
  type ExtensionVersion,
} from '../../extension/extensionVersions';

type State =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; versions: ExtensionVersion[] }
  | { status: 'error' };

/**
 * Previous versions of the extension, to go back when a new one breaks. GitHub is asked
 * only when the section is opened; without access to it, the link to the releases remains.
 */
export function ExtensionVersions({ installed }: { installed: string | null }) {
  const [state, setState] = useState<State>({ status: 'idle' });

  const load = () => {
    setState({ status: 'loading' });
    void loadExtensionVersions().then((versions) =>
      setState(versions?.length ? { status: 'ready', versions } : { status: 'error' }),
    );
  };

  return (
    <details
      className="ext-versions"
      onToggle={(event) => {
        if (event.currentTarget.open && state.status === 'idle') load();
      }}
    >
      <summary>{tx('Versiones anteriores')}</summary>
      <p className="muted">
        {tx(
          'Si una versión nueva falla, puedes volver a una anterior. La cola de partes pendientes, los ajustes y las recetas se conservan: no quites la extensión, porque eso sí los borra.',
        )}
      </p>
      <ol className="ext-versions__steps">
        <li>
          <strong>{tx('Chrome y Edge:')}</strong>{' '}
          {tx(
            'descarga el .zip de la versión, vacía la carpeta donde tienes la extensión (por ejemplo Documentos/chambapp-extension), descomprime ahí el .zip y pulsa Recargar en la tarjeta de Chambapp de la página de extensiones.',
          )}
        </li>
        <li>
          <strong>{tx('Firefox:')}</strong>{' '}
          {tx(
            'descarga el .xpi de la versión y ábrelo en Firefox (o en about:addons, rueda dentada → Instalar complemento desde archivo). Acepta la instalación.',
          )}
        </li>
        <li>
          {tx(
            'Recarga las pestañas de Chambapp y de Odoo. Cuando se publique una versión arreglada, actualiza igual que siempre.',
          )}
        </li>
      </ol>

      {state.status === 'loading' && (
        <p className="muted" role="status">
          {tx('Buscando versiones en GitHub…')}
        </p>
      )}
      {state.status === 'error' && (
        <p className="muted" role="status">
          {tx('No se ha podido consultar GitHub desde aquí.')}{' '}
          <Button variant="ghost" icon="refresh" onClick={load}>
            {tx('Reintentar')}
          </Button>
        </p>
      )}
      {state.status === 'ready' && (
        <ul className="ext-versions__list">
          {state.versions.map((item) => (
            <li key={item.version}>
              <span className="ext-versions__name">
                <strong>{`v${item.version}`}</strong>
                {item.publishedAt && (
                  <span className="muted"> · {formatDate(item.publishedAt)}</span>
                )}
                {item.version === installed && (
                  <span className="ext-versions__badge">{tx('instalada')}</span>
                )}
              </span>
              <span className="ext-versions__links">
                {item.zipUrl && (
                  <a href={item.zipUrl} rel="noopener noreferrer">
                    {tx('Chrome/Edge (.zip)')}
                  </a>
                )}
                {item.xpiUrl && (
                  <a href={item.xpiUrl} rel="noopener noreferrer">
                    {tx('Firefox (.xpi)')}
                  </a>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">
        <a href={EXTENSION_VERSIONS_URL} target="_blank" rel="noopener noreferrer">
          {tx('Ver todas las versiones en GitHub')}
        </a>
      </p>
    </details>
  );
}
