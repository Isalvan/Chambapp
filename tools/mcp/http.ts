// MCP server for Chambapp local over Streamable HTTP: the chambapp-local-mcp container.
// nginx publishes it at http://127.0.0.1:<port>/mcp after its Host and Origin checks; this
// process listens only on the Docker network and talks to PostgREST (CHAMBAPP_API_URL).
//
// Stateless: each POST gets its own server and transport, with a plain JSON reply.
import { createServer as createHttpServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer, isInitialize, loadAssistantInstructions } from './tools.ts';

const PORT = Number(process.env.MCP_PORT ?? 8080);
const MAX_BODY = 1024 * 1024;

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

const rpcError = (message: string) => ({
  jsonrpc: '2.0',
  error: { code: -32000, message },
  id: null,
});

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error('Petición demasiado grande.');
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

const httpServer = createHttpServer(async (req, res) => {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  if (path === '/salud') return send(res, 200, { ok: true });
  if (path !== '/mcp') return send(res, 404, rpcError('No encontrado.'));
  // No sessions and no server-to-client stream: only POST.
  if (req.method !== 'POST')
    return send(res, 405, rpcError('Método no admitido.'), { Allow: 'POST' });
  let body: unknown;
  try {
    body = await readBody(req);
  } catch (cause) {
    return send(res, 400, rpcError(cause instanceof Error ? cause.message : 'JSON no válido.'));
  }
  // Only the opening request carries instructions: the rest do not read the profile.
  const own = isInitialize(body) ? await loadAssistantInstructions().catch(() => '') : '';
  const server = createServer(own);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (cause) {
    console.error(cause);
    if (!res.headersSent) send(res, 500, rpcError('Error interno del servidor MCP.'));
  }
});

httpServer.listen(PORT, '0.0.0.0', () => console.log(`Chambapp MCP escuchando en :${PORT}/mcp`));
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.on(signal, () => httpServer.close(() => process.exit(0)));
