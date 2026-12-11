import assert from 'node:assert/strict';
import test from 'node:test';
import { mcpJson, mcpUrl, vscodeInstallLink } from '../src/features/settings/copilotMcp.ts';

test('MCP address follows the installation origin', () => {
  assert.equal(mcpUrl('http://127.0.0.1:47800'), 'http://127.0.0.1:47800/mcp');
  assert.equal(mcpUrl('http://localhost:47801/'), 'http://localhost:47801/mcp');
});

test('VS Code install link carries a named HTTP server', () => {
  const link = vscodeInstallLink('http://127.0.0.1:47800');
  assert.ok(link.startsWith('vscode:mcp/install?'));
  assert.deepEqual(JSON.parse(decodeURIComponent(link.split('?')[1]!)), {
    name: 'chambapp',
    type: 'http',
    url: 'http://127.0.0.1:47800/mcp',
  });
  assert.ok(vscodeInstallLink('http://127.0.0.1:47800', true).startsWith('vscode-insiders:'));
});

test('manual configuration is VS Code mcp.json', () => {
  assert.deepEqual(JSON.parse(mcpJson('http://127.0.0.1:47800')), {
    servers: {
      chambapp: { type: 'http', url: 'http://127.0.0.1:47800/mcp' },
      'chambapp-contenedores': { type: 'http', url: 'http://host.docker.internal:47800/mcp' },
    },
  });
});

test('containers reach the same port through host.docker.internal', async () => {
  const { containerMcpUrl } = await import('../src/features/settings/copilotMcp.ts');
  assert.equal(containerMcpUrl('http://localhost:47801'), 'http://host.docker.internal:47801/mcp');
});

test('VS Code in a dev container: the button adds the 127.0.0.1 server', async () => {
  // VS Code runs user-profile servers on the PC, where host.docker.internal does not
  // reach Chambapp: the one-click link must install the normal address.
  const { mcpSetup } = await import('../src/features/settings/copilotMcp.ts');
  const origin = 'http://127.0.0.1:47800';
  for (const client of ['vscode', 'vscode-insiders'] as const) {
    const box = mcpSetup({ edition: 'local', client, place: 'container', origin });
    const prefix = `${client}:mcp/install?`;
    assert.ok(box.installLink?.startsWith(prefix));
    assert.deepEqual(JSON.parse(decodeURIComponent(box.installLink!.slice(prefix.length))), {
      name: 'chambapp',
      type: 'http',
      url: 'http://127.0.0.1:47800/mcp',
    });
    assert.ok(!box.installLink!.includes('host.docker.internal'));
    assert.equal(box.installLink, mcpSetup({ edition: 'local', client, origin }).installLink);
  }
  // By hand: both entries, so it also works pasted in a configuration run in the container.
  const box = mcpSetup({ edition: 'local', client: 'vscode', place: 'container', origin });
  const merged = JSON.parse(`{"servers": {"otro": {"url": "x"},\n${box.entry}\n}}`);
  assert.deepEqual(merged.servers, {
    otro: { url: 'x' },
    ...JSON.parse(box.json).servers,
  });
  assert.deepEqual(Object.keys(merged.servers), ['otro', 'chambapp', 'chambapp-contenedores']);
});

test('cloud edition: /api/mcp with a token kept by VS Code as a secret input', async () => {
  const { cloudMcpJson, cloudMcpUrl, cloudVscodeInstallLink, TOKEN_INPUT } =
    await import('../src/features/settings/copilotMcp.ts');
  const origin = 'https://chambapp-tracker.vercel.app/';
  assert.equal(cloudMcpUrl(origin), 'https://chambapp-tracker.vercel.app/api/mcp');
  const json = JSON.parse(cloudMcpJson(origin));
  assert.deepEqual(json.inputs, [
    {
      type: 'promptString',
      id: TOKEN_INPUT,
      description: 'Token personal de Chambapp (Ajustes → Copilot)',
      password: true,
    },
  ]);
  assert.equal(json.servers.chambapp.headers.Authorization, `Bearer \${input:${TOKEN_INPUT}}`);
  const link = cloudVscodeInstallLink(origin);
  assert.ok(link.startsWith('vscode:mcp/install?'));
  const config = JSON.parse(decodeURIComponent(link.slice('vscode:mcp/install?'.length)));
  assert.equal(config.name, 'chambapp');
  assert.equal(config.url, 'https://chambapp-tracker.vercel.app/api/mcp');
  assert.equal(config.inputs[0].password, true);
  assert.ok(!link.includes('chb_'), 'no token in the link');
});

test('setup guide gives each client its own format', async () => {
  const { mcpSetup } = await import('../src/features/settings/copilotMcp.ts');
  const origin = 'http://127.0.0.1:47800';

  const cli = mcpSetup({ edition: 'local', client: 'cli', origin });
  assert.equal(cli.key, 'mcpServers');
  assert.deepEqual(JSON.parse(cli.json), {
    mcpServers: { chambapp: { type: 'http', url: 'http://127.0.0.1:47800/mcp' } },
  });
  assert.equal(cli.installLink, undefined);

  const cliBox = mcpSetup({ edition: 'local', client: 'cli', place: 'container', origin });
  assert.equal(cliBox.url, 'http://host.docker.internal:47800/mcp');

  const jet = mcpSetup({ edition: 'local', client: 'jetbrains', origin });
  assert.equal(jet.key, 'servers');

  const code = mcpSetup({ edition: 'local', client: 'vscode-insiders', origin });
  assert.ok(code.installLink?.startsWith('vscode-insiders:mcp/install?'));
  const codeBox = mcpSetup({ edition: 'local', client: 'vscode', place: 'container', origin });
  assert.equal(codeBox.name, 'chambapp');
  assert.equal(Object.keys(JSON.parse(codeBox.json).servers).length, 2);

  // The entry alone pasted inside an existing file gives valid JSON.
  for (const setup of [cli, jet, code, codeBox]) {
    const merged = `{"${setup.key}": {"otro": {"url": "x"},\n${setup.entry}\n}}`;
    assert.ok(JSON.parse(merged)[setup.key][setup.name]);
  }
});

test('cloud setup: VS Code asks for the token, other clients carry it', async () => {
  const { mcpSetup, TOKEN_PLACEHOLDER } = await import('../src/features/settings/copilotMcp.ts');
  const origin = 'https://chambapp.example';
  const code = mcpSetup({ edition: 'cloud', client: 'vscode', origin, token: 'chb_x' });
  assert.equal(code.tokenInFile, false);
  assert.ok(!code.json.includes('chb_x'));
  assert.ok(code.json.includes('${input:chambapp-token}'));

  const cli = mcpSetup({ edition: 'cloud', client: 'cli', origin, token: 'chb_x' });
  assert.equal(cli.tokenInFile, true);
  assert.deepEqual(JSON.parse(cli.json).mcpServers.chambapp, {
    type: 'http',
    url: 'https://chambapp.example/api/mcp',
    headers: { Authorization: 'Bearer chb_x' },
  });
  const blank = mcpSetup({ edition: 'cloud', client: 'jetbrains', origin });
  assert.ok(blank.json.includes(`Bearer ${TOKEN_PLACEHOLDER}`));
  // The container choice does not change the public address.
  const box = mcpSetup({ edition: 'cloud', client: 'cli', place: 'container', origin });
  assert.equal(box.url, 'https://chambapp.example/api/mcp');
});
