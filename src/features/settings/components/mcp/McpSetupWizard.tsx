import { useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '../../../../shared/ui/Button';
import { Icon } from '../../../../shared/ui/Icon';
import type { IconName } from '../../../../shared/ui/Icon';
import { msg, tx } from '../../../../i18n/tx';
import { containerCheckCommand, mcpSetup } from '../../copilotMcp';
import type { McpClient, McpEdition, McpPlace, McpSetup } from '../../copilotMcp';
import { useCopy } from './useCopy';
import { EXAMPLE_PROMPTS } from './mcpTexts';
import './mcp.css';

type Step = 'client' | 'place' | 'token' | 'configure' | 'check';

const STEP_LABELS: Record<Step, string> = {
  client: msg('Dónde lo usas'),
  place: msg('Dónde se ejecuta'),
  token: msg('Token'),
  configure: msg('Configurar'),
  check: msg('Comprobar'),
};

const CLIENTS: { id: McpClient; icon: IconName; title: string; text: string }[] = [
  {
    id: 'vscode',
    icon: 'code',
    title: msg('VS Code'),
    text: msg('Copilot Chat en Visual Studio Code. Lo más fácil: se añade con un botón.'),
  },
  {
    id: 'vscode-insiders',
    icon: 'code',
    title: msg('VS Code Insiders'),
    text: msg('La versión de pruebas de VS Code. Igual que la normal.'),
  },
  {
    id: 'cli',
    icon: 'grid',
    title: msg('Copilot CLI (terminal)'),
    text: msg('El comando «copilot» en una terminal. Se configura en el archivo mcp-config.json.'),
  },
  {
    id: 'jetbrains',
    icon: 'building',
    title: msg('JetBrains'),
    text: msg('IntelliJ, RustRover, PyCharm, WebStorm… con el plugin de GitHub Copilot.'),
  },
  {
    id: 'other',
    icon: 'globe',
    title: msg('Otro asistente'),
    text: msg(
      'Cualquier cliente MCP que hable Streamable HTTP. Te damos la dirección y los datos.',
    ),
  },
];

/**
 * Step-by-step assistant that ends with the exact text for the user's client: where it
 * is used, where it runs (local) or the token (cloud), what to paste and how to check it.
 */
export function McpSetupWizard({
  edition,
  origin,
  token,
  tokenStep,
}: {
  edition: McpEdition;
  origin: string;
  /** Cloud: token created in this visit, written in the files that need it. */
  token?: string | null;
  /** Cloud: the body of the token step (create one here or use one already saved). */
  tokenStep?: ReactNode;
}) {
  const [client, setClient] = useState<McpClient | null>(null);
  const [place, setPlace] = useState<McpPlace>('host');
  const [index, setIndex] = useState(0);

  const vscode = client === 'vscode' || client === 'vscode-insiders';
  const steps: Step[] = [
    'client',
    edition === 'local' ? 'place' : 'token',
    'configure',
    'check',
  ].filter((step) => !(step === 'token' && vscode && !tokenStep)) as Step[];
  const step = steps[Math.min(index, steps.length - 1)]!;
  const setup = client ? mcpSetup({ edition, client, place, origin, token }) : null;
  const canGoOn = step !== 'client' || !!client;

  return (
    <div className="mcp-wizard">
      <ol className="mcp-steps" aria-label={tx('Pasos del asistente')}>
        {steps.map((item, position) => (
          <li
            key={item}
            className={
              position === index ? 'mcp-steps__current' : position < index ? 'mcp-steps__done' : ''
            }
            aria-current={position === index ? 'step' : undefined}
          >
            <button type="button" disabled={position > index} onClick={() => setIndex(position)}>
              <span className="mcp-steps__number">
                {position < index ? <Icon name="check" size={12} /> : position + 1}
              </span>
              {tx(STEP_LABELS[item])}
            </button>
          </li>
        ))}
      </ol>

      <div key={step} className="mcp-wizard__body">
        {step === 'client' ? (
          <ClientStep value={client} onChange={setClient} />
        ) : step === 'place' ? (
          <PlaceStep value={place} onChange={setPlace} />
        ) : step === 'token' ? (
          <TokenStep vscode={vscode} token={token}>
            {tokenStep}
          </TokenStep>
        ) : step === 'configure' && setup && client ? (
          <ConfigureStep
            edition={edition}
            client={client}
            place={place}
            setup={setup}
            token={token}
          />
        ) : step === 'check' && client ? (
          <CheckStep client={client} place={place} origin={origin} edition={edition} />
        ) : null}
      </div>

      <div className="mcp-wizard__nav">
        {index > 0 ? (
          <Button variant="ghost" icon="left" onClick={() => setIndex(index - 1)}>
            {tx('Atrás')}
          </Button>
        ) : (
          <span />
        )}
        {index < steps.length - 1 ? (
          <Button
            variant="primary"
            icon="right"
            disabled={!canGoOn}
            onClick={() => setIndex(index + 1)}
          >
            {tx('Siguiente')}
          </Button>
        ) : (
          <Button variant="secondary" icon="refresh" onClick={() => setIndex(0)}>
            {tx('Configurar otro')}
          </Button>
        )}
      </div>
    </div>
  );
}

function ChoiceCards<T extends string>({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: { id: T; icon: IconName; title: string; text: string }[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  return (
    <div className="mcp-choices" role="radiogroup">
      {options.map((option) => (
        <label
          key={option.id}
          className={`mcp-choice ${value === option.id ? 'mcp-choice--selected' : ''}`}
        >
          <input
            type="radio"
            name={name}
            checked={value === option.id}
            onChange={() => onChange(option.id)}
          />
          <span className="mcp-choice__icon">
            <Icon name={option.icon} size={20} />
          </span>
          <strong>{tx(option.title)}</strong>
          <span className="muted">{tx(option.text)}</span>
        </label>
      ))}
    </div>
  );
}

function ClientStep({
  value,
  onChange,
}: {
  value: McpClient | null;
  onChange: (value: McpClient) => void;
}) {
  return (
    <>
      <h3>{tx('¿Dónde usas Copilot?')}</h3>
      <p className="muted">
        {tx(
          'Cada programa guarda los servidores MCP en su propio archivo y con su propio formato. Elige el tuyo y te damos el texto exacto, listo para pegar.',
        )}
      </p>
      <ChoiceCards name="mcp-client" options={CLIENTS} value={value} onChange={onChange} />
    </>
  );
}

const PLACES: { id: McpPlace; icon: IconName; title: string; text: string }[] = [
  {
    id: 'host',
    icon: 'home',
    title: msg('En este equipo'),
    text: msg(
      'Abres el proyecto normalmente, sin contenedores. Es lo habitual si no sabes qué elegir.',
    ),
  },
  {
    id: 'container',
    icon: 'database',
    title: msg('Dentro de un contenedor'),
    text: msg(
      'Dev Containers, Docker, Codespaces locales… Copilot se ejecuta dentro del contenedor.',
    ),
  },
];

function PlaceStep({ value, onChange }: { value: McpPlace; onChange: (value: McpPlace) => void }) {
  return (
    <>
      <h3>{tx('¿Dónde se ejecuta Copilot?')}</h3>
      <p className="muted">
        {tx(
          'Chambapp local responde en 127.0.0.1, que significa «este mismo equipo». Dentro de un contenedor, 127.0.0.1 es el propio contenedor, así que allí hace falta otra dirección: host.docker.internal, el nombre con el que Docker llama a tu equipo.',
        )}
      </p>
      <ChoiceCards name="mcp-place" options={PLACES} value={value} onChange={onChange} />
      <div className="mcp-diagram" aria-hidden="true">
        <span className="mcp-diagram__node">
          <Icon name={value === 'container' ? 'database' : 'code'} size={16} />
          {value === 'container' ? tx('Contenedor') : tx('Copilot')}
        </span>
        <span className="mcp-diagram__wire">
          <i />
          <code>{value === 'container' ? 'host.docker.internal' : '127.0.0.1'}</code>
        </span>
        <span className="mcp-diagram__node mcp-diagram__node--accent">
          <img src="/brand/favicon.svg" alt="" width="16" height="16" />
          {tx('Chambapp')}
        </span>
      </div>
    </>
  );
}

function TokenStep({
  vscode,
  token,
  children,
}: {
  vscode: boolean;
  token?: string | null;
  children: ReactNode;
}) {
  return (
    <>
      <h3>{tx('Tu token personal')}</h3>
      <p className="muted">
        {vscode
          ? tx(
              'El token es la llave que deja a Copilot entrar en tu cuenta. VS Code te lo pedirá la primera vez y lo guardará como secreto: ten uno a mano.',
            )
          : tx(
              'El token es la llave que deja a Copilot entrar en tu cuenta. Este programa no sabe pedirlo, así que irá escrito en su archivo de configuración: crea uno solo para él y así podrás revocarlo sin afectar a los demás.',
            )}
      </p>
      {token ? (
        <p className="mcp-ok">
          <Icon name="check" size={16} />
          {tx('Token listo: lo pondremos en la configuración del siguiente paso.')}
        </p>
      ) : null}
      {children}
    </>
  );
}

function CodeBlock({ text, label }: { text: string; label: string }) {
  const copy = useCopy();
  return (
    <div className="mcp-code">
      <pre>{text}</pre>
      <Button icon="copy" variant="secondary" onClick={() => void copy(text)}>
        {tx(label)}
      </Button>
    </div>
  );
}

function ConfigureStep({
  edition,
  client,
  place,
  setup,
  token,
}: {
  edition: McpEdition;
  client: McpClient;
  place: McpPlace;
  setup: McpSetup;
  token?: string | null;
}) {
  const [hasOthers, setHasOthers] = useState(false);
  const copy = useCopy();
  const vscode = client === 'vscode' || client === 'vscode-insiders';
  const container = edition === 'local' && place === 'container';

  if (client === 'other')
    return (
      <>
        <h3>{tx('Los datos para tu asistente')}</h3>
        <p className="muted">
          {tx(
            'Busca en tu asistente la opción de añadir un servidor MCP «HTTP» o «Streamable HTTP» y rellénala con esto:',
          )}
        </p>
        <dl className="mcp-facts">
          <dt>{tx('Dirección')}</dt>
          <dd>
            <code>{setup.url}</code>
            <Button icon="copy" variant="ghost" onClick={() => void copy(setup.url)}>
              {tx('Copiar')}
            </Button>
          </dd>
          <dt>{tx('Tipo')}</dt>
          <dd>{tx('HTTP (Streamable HTTP), sin sesiones: solo peticiones POST.')}</dd>
          <dt>{tx('Autenticación')}</dt>
          <dd>
            {edition === 'cloud' ? (
              <>
                {tx('Cabecera')} <code>{`Authorization: Bearer ${token || '<token>'}`}</code>
              </>
            ) : (
              tx('Ninguna: solo responde a programas de este equipo.')
            )}
          </dd>
        </dl>
        <p className="muted">{tx('Si tu asistente usa un archivo JSON, suele ser así:')}</p>
        <CodeBlock text={setup.json} label={msg('Copiar configuración')} />
      </>
    );

  return (
    <>
      <h3>{tx('Añádelo a {{0}}', { 0: tx(CLIENTS.find((c) => c.id === client)!.title) })}</h3>

      {vscode && setup.installLink ? (
        <div className="mcp-fast">
          <div>
            <strong>{tx('La forma rápida: un clic')}</strong>
            <p className="muted">
              {edition === 'cloud'
                ? tx(
                    'VS Code se abrirá y te pedirá confirmación. La primera vez que Copilot use Chambapp te pedirá el token y lo guardará como secreto.',
                  )
                : container
                  ? tx(
                      'VS Code se abrirá y te pedirá confirmación. Aunque la ventana esté en un contenedor, VS Code ejecuta este servidor en tu equipo, así que vale la dirección normal. No hace falta nada más.',
                    )
                  : tx('VS Code se abrirá y te pedirá confirmación. No hace falta nada más.')}
            </p>
          </div>
          <a className="button button--primary" href={setup.installLink}>
            <Icon name="external" size={16} />
            {tx('Añadir a VS Code')}
          </a>
        </div>
      ) : null}

      <h4>{vscode ? tx('O a mano, paso a paso') : tx('Paso a paso')}</h4>
      <ol className="mcp-howto">
        {client === 'cli' ? (
          <>
            <li>
              {container
                ? tx(
                    'Dentro del contenedor, abre (o crea) el archivo de configuración de Copilot CLI. Es el del contenedor, no el de tu equipo:',
                  )
                : tx('Abre (o crea) el archivo de configuración de Copilot CLI:')}
              <div className="mcp-paths">
                <code>{'~/.copilot/mcp-config.json'}</code>
                {container ? null : (
                  <>
                    <span className="muted">{tx('en Windows:')}</span>
                    <code>{'%USERPROFILE%\\.copilot\\mcp-config.json'}</code>
                  </>
                )}
              </div>
            </li>
            <li>{tx('Pega el texto de abajo, guarda el archivo y vuelve a abrir Copilot CLI.')}</li>
          </>
        ) : client === 'jetbrains' ? (
          <>
            <li>
              {tx(
                'Abre el chat de GitHub Copilot, cambia al modo Agente y pulsa el icono de herramientas.',
              )}
            </li>
            <li>
              {tx('Pulsa')} <strong>{tx('Add More Tools…')}</strong>{' '}
              {tx(': se abre su archivo mcp.json.')}
            </li>
            <li>{tx('Pega el texto de abajo y guarda el archivo.')}</li>
          </>
        ) : (
          <>
            <li>
              {tx('Abre la paleta de comandos con')} <kbd>{'Ctrl'}</kbd>+<kbd>{'Mayús'}</kbd>+
              <kbd>{'P'}</kbd> {tx('(en Mac')} <kbd>{'⌘'}</kbd>+<kbd>{'⇧'}</kbd>+<kbd>{'P'}</kbd>
              {')'}.
            </li>
            <li>
              {tx('Escribe y elige')} <strong>{tx('MCP: Open User Configuration')}</strong>
              {tx(': se abre tu mcp.json.')}
            </li>
            <li>{tx('Pega el texto de abajo y guarda el archivo.')}</li>
          </>
        )}
      </ol>

      <div className="segmented mcp-segmented" role="group" aria-label={tx('Cómo está tu archivo')}>
        <button type="button" aria-pressed={!hasOthers} onClick={() => setHasOthers(false)}>
          {tx('Está vacío o no existe')}
        </button>
        <button type="button" aria-pressed={hasOthers} onClick={() => setHasOthers(true)}>
          {tx('Ya tiene otros servidores')}
        </button>
      </div>

      {hasOthers ? (
        <>
          <p className="muted">
            {tx(
              'No lo sustituyas: copia solo la entrada «{{0}}» y pégala dentro de «{{1}}», después del último servidor. Pon una coma entre el anterior y el nuevo.',
              { 0: setup.name, 1: setup.key },
            )}
          </p>
          <MergePreview setup={setup} />
          <CodeBlock text={setup.entry} label={msg('Copiar solo la entrada')} />
        </>
      ) : (
        <CodeBlock text={setup.json} label={msg('Copiar configuración')} />
      )}

      {setup.tokenInFile ? (
        <p className="mcp-warn">
          <Icon name="lock" size={16} />
          {token
            ? tx(
                'El texto lleva tu token. Guárdalo solo en ese archivo: no lo subas a ningún repositorio ni lo compartas.',
              )
            : tx(
                'Cambia {{0}} por tu token (déjale delante «Bearer » con el espacio). No subas el archivo a ningún repositorio.',
                { 0: 'PEGA_AQUI_TU_TOKEN' },
              )}
        </p>
      ) : null}
    </>
  );
}

/** What the file looks like with an earlier server and Chambapp added after it. */
function MergePreview({ setup }: { setup: McpSetup }) {
  const before = `{\n  "${setup.key}": {\n    "otro-servidor": { … },`;
  const after = `\n  }\n}`;
  return (
    <figure className="mcp-merge">
      <pre aria-hidden="true">
        <span className="mcp-merge__old">{before}</span>
        <span className="mcp-merge__hint">{` ← ${tx('lo que ya tenías, y una coma')}`}</span>
        {'\n'}
        <span className="mcp-merge__new">{setup.entry}</span>
        <span className="mcp-merge__old">{after}</span>
      </pre>
      <figcaption className="muted">
        {tx('En rojo, lo que añades. Todo lo demás se queda como estaba.')}
      </figcaption>
    </figure>
  );
}

function CheckStep({
  client,
  place,
  origin,
  edition,
}: {
  client: McpClient;
  place: McpPlace;
  origin: string;
  edition: McpEdition;
}) {
  const copy = useCopy();
  const container = edition === 'local' && place === 'container';
  return (
    <>
      <h3>{tx('Comprueba que funciona')}</h3>
      <ol className="mcp-howto">
        {edition === 'local' ? (
          <li>{tx('Deja Chambapp local en marcha: el servidor MCP es parte de ella.')}</li>
        ) : null}
        {client === 'cli' ? (
          <>
            <li>
              {tx('Abre una terminal nueva y ejecuta')} <code>{'copilot'}</code>.
            </li>
            <li>
              {tx('Escribe')} <code>{'/mcp'}</code>{' '}
              {tx(': «chambapp» tiene que salir en la lista de servidores.')}
            </li>
          </>
        ) : client === 'other' ? (
          <li>
            {tx('Recarga los servidores de tu asistente y busca las herramientas de «chambapp».')}
          </li>
        ) : (
          <>
            <li>
              {client === 'jetbrains'
                ? tx('Abre el chat de Copilot y elige el modo Agente.')
                : tx(
                    'Abre el chat de Copilot y elige el modo Agente (el selector está debajo de donde escribes).',
                  )}
            </li>
            <li>
              {tx(
                'Pulsa el icono de herramientas: «chambapp» tiene que estar en la lista y marcado.',
              )}
            </li>
          </>
        )}
        <li>{tx('Pídele algo. Por ejemplo:')}</li>
      </ol>
      <div className="mcp-prompts">
        {EXAMPLE_PROMPTS.slice(0, 4).map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="mcp-prompt"
            onClick={() => void copy(tx(prompt))}
          >
            <Icon name="send" size={14} />
            {tx(prompt)}
          </button>
        ))}
      </div>
      <p className="field__hint">
        {tx(
          'Pulsa un ejemplo para copiarlo. Copilot te pedirá permiso antes de usar cada herramienta: acéptalo y verás la respuesta con tus datos.',
        )}
      </p>
      {container ? (
        <>
          <h4>{tx('¿No conecta desde el contenedor?')}</h4>
          <p className="muted">
            {tx(
              'Ejecuta esto en una terminal dentro del contenedor. Si responde con algo que empieza por {"result"…}, la conexión llega bien y el problema está en la configuración.',
            )}
          </p>
          <CodeBlock text={containerCheckCommand(origin)} label={msg('Copiar comando')} />
        </>
      ) : null}
      <p className="muted">{tx('¿Algo no va? Mira «Si algo no funciona» un poco más abajo.')}</p>
    </>
  );
}
