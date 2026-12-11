// MCP server of the cloud edition: api/mcp.ts (a Vercel function) at /api/mcp.
//
// Streamable HTTP without sessions, like http.ts. Every request carries a personal token
// (Ajustes → Copilot), `Authorization: Bearer chb_…`:
//   1. its SHA-256 is resolved to a user with the service role (chambapp_mcp_resolver_token),
//   2. a JWT for that user (5 minutes, role authenticated) is signed with the project's
//      JWT secret (HS256),
//   3. the tools call Supabase's PostgREST as that user, so RLS and the command RPCs apply
//      exactly as in the app.
// Needs, as Vercel secrets: SUPABASE_SERVICE_ROLE_KEY and SUPABASE_JWT_SECRET. Without
// them the endpoint answers 503. Logs never include request or response data.
import { createHash, createHmac } from 'node:crypto';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { cloudBackend, withBackend } from './api.ts';
import { createServer, isInitialize, loadAssistantInstructions } from './tools.ts';

export const MAX_BODY = 1024 * 1024;
export const RATE_LIMIT = 120;
const RATE_WINDOW = 60_000;
const JWT_SECONDS = 300;
const TOKEN = /^chb_[0-9a-f]{64}$/;

export interface CloudConfig {
  supabaseUrl: string;
  /** Publishable (anon) key: the `apikey` of the user's requests. */
  publishableKey: string;
  serviceRoleKey: string;
  jwtSecret: string;
}

/** The configuration from the environment, or null when something is missing. */
export function cloudConfig(env: Record<string, string | undefined> = process.env) {
  const supabaseUrl = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL;
  const publishableKey =
    env.SUPABASE_PUBLISHABLE_KEY ??
    env.VITE_SUPABASE_PUBLISHABLE_KEY ??
    env.SUPABASE_ANON_KEY ??
    env.VITE_SUPABASE_ANON_KEY;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const jwtSecret = env.SUPABASE_JWT_SECRET;
  if (!supabaseUrl || !publishableKey || !serviceRoleKey || !jwtSecret) return null;
  return { supabaseUrl, publishableKey, serviceRoleKey, jwtSecret } satisfies CloudConfig;
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

/** HS256 JWT for `userId`, as Supabase Auth would issue it (role authenticated). */
export function signUserJwt(userId: string, secret: string, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({
      sub: userId,
      role: 'authenticated',
      aud: 'authenticated',
      iat,
      exp: iat + JWT_SECONDS,
    }),
  );
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

export const tokenHash = (token: string) =>
  createHash('sha256').update(token, 'utf8').digest('hex');

/** Requests per token and minute, per function instance (plus Supabase's own limits). */
const windows = new Map<string, { start: number; count: number }>();

export function allowRequest(key: string, now = Date.now()) {
  const window = windows.get(key);
  if (!window || now - window.start >= RATE_WINDOW) {
    if (windows.size > 10_000) windows.clear();
    windows.set(key, { start: now, count: 1 });
    return true;
  }
  window.count += 1;
  return window.count <= RATE_LIMIT;
}

const rpcError = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });

/** Secret keys (sb_secret_…) go only in `apikey`; a legacy service_role JWT also as Bearer. */
function serviceHeaders(key: string): Record<string, string> {
  return key.startsWith('sb_secret_')
    ? { apikey: key }
    : { apikey: key, Authorization: `Bearer ${key}` };
}

/** The user of a token, or null if it does not exist or was revoked. */
async function resolveToken(config: CloudConfig, hash: string, fetcher: typeof fetch) {
  const response = await fetcher(
    `${config.supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/chambapp_mcp_resolver_token`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...serviceHeaders(config.serviceRoleKey),
      },
      body: JSON.stringify({ p_hash: hash }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) throw new Error(`resolver ${response.status}`);
  const user = (await response.json()) as unknown;
  return typeof user === 'string' && user ? user : null;
}

async function readBody(request: Request) {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY) return { tooLarge: true as const };
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY) return { tooLarge: true as const };
  return { text };
}

/** Handles one request to /api/mcp. */
export async function handleCloudMcp(
  request: Request,
  config: CloudConfig | null = cloudConfig(),
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (request.method !== 'POST')
    return rpcError(405, 'Método no admitido: usa POST (Streamable HTTP sin sesión).', {
      Allow: 'POST',
    });
  // MCP clients are not web pages: a browser request is refused.
  if (request.headers.get('origin'))
    return rpcError(403, 'Las páginas web no pueden usar el servidor MCP.');
  if (!config) return rpcError(503, 'El servidor MCP de Chambapp en la nube no está configurado.');

  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '');
  const token = match?.[1] ?? '';
  const unauthorized = () =>
    rpcError(401, 'Falta un token de Chambapp válido (Ajustes → Copilot).', {
      'WWW-Authenticate': 'Bearer realm="chambapp"',
    });
  if (!TOKEN.test(token)) return unauthorized();
  const hash = tokenHash(token);
  if (!allowRequest(hash))
    return rpcError(429, 'Demasiadas peticiones. Espera un minuto.', { 'Retry-After': '60' });

  const body = await readBody(request);
  if ('tooLarge' in body) return rpcError(413, 'Petición demasiado grande.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.text);
  } catch {
    return rpcError(400, 'JSON no válido.');
  }

  let userId: string | null;
  try {
    userId = await resolveToken(config, hash, fetcher);
  } catch (cause) {
    console.error(
      'mcp: no se pudo comprobar el token',
      cause instanceof Error ? cause.message : '',
    );
    return rpcError(502, 'No se pudo comprobar el token. Inténtalo de nuevo.');
  }
  if (!userId) return unauthorized();

  const backend = cloudBackend(
    config.supabaseUrl,
    config.publishableKey,
    signUserJwt(userId, config.jwtSecret),
  );
  // Only the opening request carries instructions: the rest do not read the profile.
  const own = isInitialize(parsed)
    ? await withBackend(backend, () => loadAssistantInstructions()).catch(() => '')
    : '';
  const server = createServer(own);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    const response = await withBackend(backend, () =>
      transport.handleRequest(request, { parsedBody: parsed }),
    );
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (cause) {
    console.error('mcp: error interno', cause instanceof Error ? cause.name : '');
    return rpcError(500, 'Error interno del servidor MCP.');
  } finally {
    void transport.close();
    void server.close();
  }
}
