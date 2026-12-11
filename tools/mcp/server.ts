// MCP server for Chambapp local over stdio: the client (VS Code, Copilot CLI…) launches it.
//   node --experimental-strip-types tools/mcp/server.ts
// Talks to http://127.0.0.1:47800/rest/v1 (CHAMBAPP_URL or CHAMBAPP_PORT to change it).
// Most people do not need this: the chambapp-local-mcp container serves the same tools
// at http://127.0.0.1:47800/mcp (see http.ts and docs/copilot-mcp.md).
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, loadAssistantInstructions } from './tools.ts';

// The user's instructions go with the server's own; a stopped installation must not keep
// the server from starting (the tools report it when called).
const own = await loadAssistantInstructions().catch(() => '');
await createServer(own).connect(new StdioServerTransport());
