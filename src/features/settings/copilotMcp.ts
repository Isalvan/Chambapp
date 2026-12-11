// Chambapp's MCP server for assistants such as GitHub Copilot (tools/mcp): the address
// it is served at and the links that add it to VS Code in one click.
//   - Chambapp local: http://127.0.0.1:<port>/mcp (nginx), no token: it never leaves the PC.
//   - Cloud: https://<app>/api/mcp (api/mcp.js) with a personal token. VS Code asks for the
//     token once and keeps it in its secret storage (an input with password: true).

/** http://127.0.0.1:<port>/mcp of this installation (the app's own origin). */
export function mcpUrl(origin: string) {
  return `${origin.replace(/\/+$/, '')}/mcp`;
}

/** Server entry for VS Code's mcp.json (`servers` key). */
export function mcpServerConfig(origin: string) {
  return { type: 'http' as const, url: mcpUrl(origin) };
}

/** Name of the server entry used from containers (dev containers, Copilot CLI in Docker…). */
export const CONTAINER_SERVER = 'chambapp-contenedores';

/**
 * The same server as other containers on this PC reach it: Docker Desktop (and Podman)
 * give every container the name host.docker.internal for the PC, whatever the project.
 * nginx accepts that Host on /mcp only.
 */
export function containerMcpUrl(origin: string) {
  const port = new URL(origin).port || '80';
  return `http://host.docker.internal:${port}/mcp`;
}

export function containerMcpServerConfig(origin: string) {
  return { type: 'http' as const, url: containerMcpUrl(origin) };
}

/**
 * Text to paste in VS Code's mcp.json when the install link cannot be used. Both entries:
 * VS Code may run a user-profile server on this PC or inside the dev container of the
 * window, and each address only works on one side, so Copilot finds one either way.
 */
export function mcpJson(origin: string) {
  return JSON.stringify(
    {
      servers: {
        chambapp: mcpServerConfig(origin),
        [CONTAINER_SERVER]: containerMcpServerConfig(origin),
      },
    },
    null,
    2,
  );
}

/** `vscode:mcp/install?…` link: VS Code asks for confirmation and adds the server. */
export function vscodeInstallLink(origin: string, insiders = false) {
  const config = { name: 'chambapp', ...mcpServerConfig(origin) };
  return `${insiders ? 'vscode-insiders' : 'vscode'}:mcp/install?${encodeURIComponent(JSON.stringify(config))}`;
}

/** Id of the VS Code input that holds the personal token of the cloud edition. */
export const TOKEN_INPUT = 'chambapp-token';

/** https://<app>/api/mcp of the cloud edition. */
export function cloudMcpUrl(origin: string) {
  return `${origin.replace(/\/+$/, '')}/api/mcp`;
}

const tokenInputs = [
  {
    type: 'promptString' as const,
    id: TOKEN_INPUT,
    description: 'Token personal de Chambapp (Ajustes → Copilot)',
    password: true,
  },
];

/** Cloud server entry: the token is asked once and kept by VS Code as a secret. */
export function cloudMcpServerConfig(origin: string) {
  return {
    type: 'http' as const,
    url: cloudMcpUrl(origin),
    headers: { Authorization: `Bearer \${input:${TOKEN_INPUT}}` },
  };
}

/** mcp.json for the cloud edition (inputs + servers). */
export function cloudMcpJson(origin: string) {
  return JSON.stringify(
    { inputs: tokenInputs, servers: { chambapp: cloudMcpServerConfig(origin) } },
    null,
    2,
  );
}

/** `vscode:mcp/install?…` link of the cloud edition, with its token input. */
export function cloudVscodeInstallLink(origin: string, insiders = false) {
  const config = { name: 'chambapp', ...cloudMcpServerConfig(origin), inputs: tokenInputs };
  return `${insiders ? 'vscode-insiders' : 'vscode'}:mcp/install?${encodeURIComponent(JSON.stringify(config))}`;
}

// ------------------------------------------------------------------ setup guide
// What the connection assistant in Settings → Copilot shows for each client: the exact
// text for its own file (each client has its own format) and, for VS Code, the one-click
// install link.

/** Where Copilot (or another MCP client) is used. */
export type McpClient = 'vscode' | 'vscode-insiders' | 'cli' | 'jetbrains' | 'other';
/** Where that client runs: on this PC or inside a container (Chambapp local only). */
export type McpPlace = 'host' | 'container';
export type McpEdition = 'local' | 'cloud';

/** Shown in place of the token when the user has not created one in this visit. */
export const TOKEN_PLACEHOLDER = 'PEGA_AQUI_TU_TOKEN';

export type McpSetup = {
  /** Server name inside the file. */
  name: string;
  url: string;
  /** Whole file, for a client that has none yet. */
  json: string;
  /** Only the server entry (`"name": {…}`), to add to a file that already has others. */
  entry: string;
  /** Key the entry goes under: `servers` (VS Code, JetBrains) or `mcpServers` (Copilot CLI). */
  key: 'servers' | 'mcpServers';
  /** VS Code: link that adds the server after a confirmation. */
  installLink?: string;
  /** Whether the token is written in the file (it must then be kept private). */
  tokenInFile: boolean;
};

const pretty = (value: unknown) => JSON.stringify(value, null, 2);

/** `"name": {…}` with the indentation it has inside the file. */
function entryText(name: string, server: unknown) {
  const body = pretty(server).replace(/\n/g, '\n    ');
  return `    ${JSON.stringify(name)}: ${body}`;
}

/**
 * The configuration for one client. VS Code keeps the cloud token as a secret it asks
 * for (inputs); the other clients have no inputs, so the token goes in the file.
 */
export function mcpSetup({
  edition,
  client,
  place = 'host',
  origin,
  token,
}: {
  edition: McpEdition;
  client: McpClient;
  place?: McpPlace;
  origin: string;
  token?: string | null;
}): McpSetup {
  const vscode = client === 'vscode' || client === 'vscode-insiders';
  const insiders = client === 'vscode-insiders';

  if (edition === 'cloud') {
    const url = cloudMcpUrl(origin);
    if (vscode) {
      const server = cloudMcpServerConfig(origin);
      return {
        name: 'chambapp',
        url,
        json: cloudMcpJson(origin),
        entry: entryText('chambapp', server),
        key: 'servers',
        installLink: cloudVscodeInstallLink(origin, insiders),
        tokenInFile: false,
      };
    }
    const server = {
      type: 'http' as const,
      url,
      headers: { Authorization: `Bearer ${token || TOKEN_PLACEHOLDER}` },
    };
    const key = client === 'cli' ? 'mcpServers' : 'servers';
    return {
      name: 'chambapp',
      url,
      json: pretty({ [key]: { chambapp: server } }),
      entry: entryText('chambapp', server),
      key,
      tokenInFile: true,
    };
  }

  const container = place === 'container';
  const url = container ? containerMcpUrl(origin) : mcpUrl(origin);
  if (vscode) {
    // The install link writes to the user profile, and VS Code runs user-profile servers
    // on this PC even when the window is in a dev container (only the remote/workspace
    // configuration runs inside it). From the PC host.docker.internal does not reach
    // Chambapp, so the button always adds the 127.0.0.1 entry. The text to paste by hand
    // carries both, in case it goes to a configuration that runs inside the container.
    const server = mcpServerConfig(origin);
    return {
      name: 'chambapp',
      url: mcpUrl(origin),
      json: container ? mcpJson(origin) : pretty({ servers: { chambapp: server } }),
      entry: container
        ? `${entryText('chambapp', server)},\n${entryText(CONTAINER_SERVER, containerMcpServerConfig(origin))}`
        : entryText('chambapp', server),
      key: 'servers',
      installLink: vscodeInstallLink(origin, insiders),
      tokenInFile: false,
    };
  }
  const server = { type: 'http' as const, url };
  const key = client === 'cli' ? 'mcpServers' : 'servers';
  return {
    name: 'chambapp',
    url,
    json: pretty({ [key]: { chambapp: server } }),
    entry: entryText('chambapp', server),
    key,
    tokenInFile: false,
  };
}

/** Command that checks, from inside a container, that Chambapp local answers there. */
export function containerCheckCommand(origin: string) {
  return `curl -s -X POST ${containerMcpUrl(origin)} -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -d '{"jsonrpc":"2.0","id":1,"method":"ping"}'`;
}
