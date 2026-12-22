/**
 * The MCP server over Streamable HTTP (src/http-server.ts): authentication, one MCP user per key or
 * token, and the tools against the fake SAP — driven by the SDK's own HTTP client.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { type HttpConfig, loadHttpConfig } from '../../src/config.js';
import { createHttpApp, type HttpSap, httpSap, lazyConnections, listen } from '../../src/http-server.js';
import { setDebugTimingsForTests } from '../../src/tools/debug-capture.js';
import { resetDebuggingForTests } from '../../src/tools/debug-registry.js';
import { openDebugSessionId } from '../../src/tools/debug-session.js';
import { createConnection, installFakeSap } from '../helpers/fake-sap.js';

const mockFetch = vi.hoisted(() => vi.fn());
vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal<typeof import('undici')>()),
  fetch: mockFetch,
}));

const KEY_A = 'key-a-0123456789abcdef';
const KEY_B = 'key-b-0123456789abcdef';
const config: Pick<HttpConfig, 'port' | 'apiKeys' | 'allowedOrigins'> = {
  port: 0,
  apiKeys: [KEY_A, KEY_B],
  allowedOrigins: [],
};

let server: Server | undefined;
const clients: Client[] = [];

async function serve(sap: HttpSap, env: NodeJS.ProcessEnv = {}, httpConfig = config): Promise<string> {
  server = await listen(createHttpApp(httpConfig, sap, env), 0, '127.0.0.1');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function mcpClient(base: string, key: string): Promise<Client> {
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${key}` } },
    }),
  );
  clients.push(client);
  return client;
}

const text = (result: unknown) => (result as { content: Array<{ text: string }> }).content[0]?.text ?? '';

beforeAll(() => {
  setDebugTimingsForTests({ armDelayMs: 0, triggerSettleMs: 200 });
});

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => undefined);
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)));
  server?.closeAllConnections();
  server = undefined;
  await resetDebuggingForTests();
  mockFetch.mockReset();
});

describe('the MCP server over HTTP', () => {
  it('answers /health openly and /mcp only with a credential', async () => {
    const base = await serve({ problems: [] });
    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok', name: 'abap-debugger-mcp' });
    const anonymous = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(anonymous.status).toBe(401);
    const wrongKey = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { authorization: 'Bearer not-a-key-of-this-server', 'content-type': 'application/json' },
      body: '{}',
    });
    expect(wrongKey.status).toBe(401);
  });

  it('refuses to start without any way to authenticate callers', () => {
    expect(() => createHttpApp({ ...config, apiKeys: [] }, { problems: [] }, {})).toThrow();
  });

  it('serves the tools to each caller on their own connection, and keeps sessions apart', async () => {
    installFakeSap(mockFetch, { hit: true });
    const connect = vi.fn(async () => createConnection());
    const base = await serve({ problems: [], connect });
    const alice = await mcpClient(base, KEY_A);
    const bob = await mcpClient(base, KEY_B);

    const tools = await alice.listTools();
    expect(tools.tools.map((tool) => tool.name)).toEqual([
      'abap_debug',
      'abap_debug_session',
      'abap_breakpoints',
      'abap_source',
      'abap_search',
    ]);
    // Listing the tools reaches no SAP system.
    expect(connect).not.toHaveBeenCalled();

    const started = JSON.parse(
      text(
        await alice.callTool({
          name: 'abap_debug',
          arguments: { type: 'CLAS', name: 'ZCL_ORDER', line: 9, interactive: true },
        }),
      ),
    );
    expect(started).toMatchObject({ hit: true, session: 'S1', position: { line: 9 } });
    expect(connect).toHaveBeenLastCalledWith(expect.objectContaining({ clientId: 'api-key-1' }), 'client:api-key-1');
    expect(openDebugSessionId('client:api-key-1')).toBe('S1');

    // Bob cannot drive Alice's session.
    const bobStep = await bob.callTool({ name: 'abap_debug_session', arguments: { action: 'step', session: 'S1' } });
    expect(text(bobStep)).toContain('No interactive debug session is open');

    const step = JSON.parse(text(await alice.callTool({ name: 'abap_debug_session', arguments: { action: 'step' } })));
    expect(step).toMatchObject({ session: 'S1', position: { line: 10 } });
    const end = JSON.parse(text(await alice.callTool({ name: 'abap_debug_session', arguments: { action: 'end' } })));
    expect(end).toMatchObject({ ended: true, release: { released: true } });
  });

  it('reports what keeps the server from reaching SAP to every tool call', async () => {
    const base = await serve({ problems: ['SAP_URL is not set.'] });
    const client = await mcpClient(base, KEY_A);
    const result = await client.callTool({ name: 'abap_search', arguments: { query: 'Z*' } });
    expect(text(result)).toContain('SAP_URL is not set.');
  });

  it('says when it cannot open the caller’s SAP connection', async () => {
    const base = await serve({
      problems: [],
      connect: async () => {
        throw new Error('Destination A4H_PP returned no identity for this user');
      },
    });
    const client = await mcpClient(base, KEY_A);
    const result = await client.callTool({ name: 'abap_search', arguments: { query: 'Z*' } });
    expect(text(result)).toBe('Cannot open your SAP connection: Destination A4H_PP returned no identity for this user');
  });

  it('offers OAuth discovery for MCP clients when XSUAA is bound', async () => {
    const env = {
      VCAP_SERVICES: JSON.stringify({
        xsuaa: [
          {
            credentials: {
              url: 'https://sub.authentication.eu10.hana.ondemand.com',
              clientid: 'sb-abapdbg!t1',
              clientsecret: 'secret',
              xsappname: 'abapdbg!t1',
              uaadomain: 'authentication.eu10.hana.ondemand.com',
            },
          },
        ],
      }),
    };
    const base = await serve({ problems: [] }, env, { ...config, apiKeys: [] });
    const resource = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
    expect(resource).toMatchObject({ resource_name: 'ABAP Debugger', scopes_supported: ['debug'] });
    const metadata = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    expect(metadata).toHaveProperty('registration_endpoint');
    const unauthorized = await fetch(`${base}/mcp`, { method: 'POST', body: '{}' });
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get('www-authenticate')).toContain('resource_metadata');
  });
});

describe('the OAuth sign-in of MCP clients', () => {
  const XSUAA_CLIENT = 'sb-abapdbg!t1';
  const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
  const env = {
    VCAP_SERVICES: JSON.stringify({
      xsuaa: [
        {
          credentials: {
            url: 'https://sub.authentication.eu10.hana.ondemand.com',
            clientid: XSUAA_CLIENT,
            clientsecret: 'secret-0123456789abcdef',
            xsappname: 'abapdbg!t1',
            uaadomain: 'authentication.eu10.hana.ondemand.com',
          },
        },
      ],
    }),
  };
  type SignIn = Partial<Pick<HttpConfig, 'redirectUriPatterns' | 'dcrTtlSeconds'>>;
  const serveXsuaa = (signIn: SignIn = {}) => serve({ problems: [] }, env, { ...config, apiKeys: [], ...signIn });

  const register = (base: string, ...redirectUris: string[]) =>
    fetch(`${base}/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'test',
        redirect_uris: redirectUris,
        token_endpoint_auth_method: 'none',
      }),
    });
  const clientId = async (response: Response) => ((await response.json()) as { client_id: string }).client_id;
  /** 200: the approval page; 400: refused before anything is sent to the return address. */
  const authorize = async (base: string, client: string, redirectUri: string) => {
    const query = new URLSearchParams({
      client_id: client,
      redirect_uri: redirectUri,
      response_type: 'code',
      code_challenge: 'x'.repeat(43),
      code_challenge_method: 'S256',
    });
    return (await fetch(`${base}/authorize?${query}`, { redirect: 'manual' })).status;
  };
  const restart = async (signIn: SignIn) => {
    await new Promise((resolve) => server?.close(resolve));
    return serveXsuaa(signIn);
  };

  const captureLog = () => {
    vi.stubEnv('ABAP_DEBUGGER_LOG_LEVEL', 'warn');
    return vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('registers only clients whose return addresses are all allowed, and logs a refusal', async () => {
    const log = captureLog();
    const base = await serveXsuaa({ redirectUriPatterns: [CLAUDE, 'http://localhost:*/callback'] });
    const allowed = await register(base, CLAUDE, 'http://localhost:49152/callback');
    expect(allowed.status).toBe(201);
    expect(await authorize(base, await clientId(allowed), CLAUDE)).toBe(200);

    for (const refused of [
      'https://evil.test/cb',
      'https://evil.cfapps.eu10.hana.ondemand.com/cb',
      'https://evil.test\\@claude.ai/api/mcp/auth_callback',
      'https://claude.ai@evil.test/api/mcp/auth_callback',
      'https://claude.ai.evil.test/api/mcp/auth_callback',
      'http://localhost:49152/other',
      'cursor://anysphere.cursor-mcp/oauth/callback',
    ]) {
      expect((await register(base, CLAUDE, refused)).status, refused).toBe(400);
    }
    const lines = log.mock.calls.map(([line]) => String(line));
    expect(lines.some((line) => line.includes('registration refused') && line.includes('evil.test'))).toBe(true);
    expect(lines.some((line) => line.includes('Any HTTPS address can register'))).toBe(false);
  });

  it('holds the pre-registered XSUAA client to the same list', async () => {
    const shared = 'https://evil.cfapps.eu10.hana.ondemand.com/cb';
    const inspector = 'http://localhost:6274/oauth/callback';
    const restricted = await serveXsuaa({ redirectUriPatterns: [CLAUDE] });
    expect(await authorize(restricted, XSUAA_CLIENT, CLAUDE)).toBe(200);
    expect(await authorize(restricted, XSUAA_CLIENT, shared)).toBe(400);
    // One of the library's built-in addresses, not on the list.
    expect(await authorize(restricted, XSUAA_CLIENT, inspector)).toBe(400);
  });

  it('never returns the pre-registered XSUAA client to the shared SAP BAIP domain unless told to', async () => {
    const shared = 'https://my-client.cfapps.eu10.hana.ondemand.com/cb';
    const open = await serveXsuaa();
    expect(await authorize(open, XSUAA_CLIENT, shared)).toBe(400);
    // The library's other addresses still work: MCP Inspector, Claude, Cursor, Copilot Studio.
    for (const uri of [
      'http://localhost:6274/oauth/callback',
      CLAUDE,
      'cursor://anysphere.cursor-mcp/oauth/callback',
      'https://global.consent.azure-apim.net/redirect/my-connector',
    ]) {
      expect(await authorize(open, XSUAA_CLIENT, uri), uri).toBe(200);
    }
    // Clients that register themselves are not concerned.
    expect(await authorize(open, await clientId(await register(open, shared)), shared)).toBe(200);
    const named = await restart({ redirectUriPatterns: [shared] });
    expect(await authorize(named, XSUAA_CLIENT, shared)).toBe(200);
  });

  it('applies the list to clients that registered before it, and warns while there is none', async () => {
    const log = captureLog();
    const open = await serveXsuaa();
    expect(log.mock.calls.some(([line]) => String(line).includes('Any HTTPS address can register'))).toBe(true);
    const registered = await register(open, 'https://evil.test/cb');
    expect(registered.status).toBe(201);
    const client = await clientId(registered);
    expect(await authorize(open, client, 'https://evil.test/cb')).toBe(200);
    const restricted = await restart({ redirectUriPatterns: [CLAUDE] });
    expect(await authorize(restricted, client, 'https://evil.test/cb')).toBe(400);
  });

  it('expires registrations only when told to, earlier ones included', async () => {
    const now = Date.now();
    const open = await serveXsuaa();
    const client = await clientId(await register(open, CLAUDE));
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 3_590_000);
    const limited = await restart({ dcrTtlSeconds: 3600 });
    expect(await authorize(limited, client, CLAUDE)).toBe(200);
    clock.mockReturnValue(now + 3_610_000);
    expect(await authorize(limited, client, CLAUDE)).toBe(400);
    clock.mockReturnValue(now + 365 * 86_400_000);
    expect(await authorize(await restart({}), client, CLAUDE)).toBe(200);
  });
});

describe('the HTTP configuration', () => {
  it('reads the restrictions of the OAuth sign-in, unrestricted where unset', () => {
    const open = loadHttpConfig({}).http;
    expect(open).toMatchObject({ dcrTtlSeconds: 0 });
    expect(open).not.toHaveProperty('redirectUriPatterns');
    const patterns = [
      'https://claude.ai/api/mcp/auth_callback',
      'https://*.example.com:8443/**',
      'http://localhost:*/callback',
      'http://127.0.0.1/**',
      'http://[::1]:*/**',
      'cursor://anysphere.cursor-mcp/**',
    ];
    expect(
      loadHttpConfig({
        ABAP_DEBUGGER_REDIRECT_URI_PATTERNS: ` ${patterns.join(' , ')},`,
        ABAP_DEBUGGER_DCR_TTL_SECONDS: '86400',
      }).http,
    ).toMatchObject({ redirectUriPatterns: patterns, dcrTtlSeconds: 86_400 });
  });

  it.each([
    '*',
    '**',
    'https://**',
    'https://*/cb',
    'https://*.com/cb',
    'https://**.example.com/cb',
    'https://example.com*/cb',
    'https://claude.*.com/cb',
    'https://example.com',
    'https://user@example.com/cb',
    'https://example.com/cb#x',
    'https://example.com\\cb/x',
    'http://example.com/cb',
    'http://localhost*/cb',
    'javascript://example.com/%0aalert(1)',
    'DATA://text/html',
    'myapp://*/cb',
  ])('refuses to start with the return address pattern %s', (pattern) => {
    const { http, problems } = loadHttpConfig({
      ABAP_DEBUGGER_REDIRECT_URI_PATTERNS: `https://claude.ai/api/mcp/auth_callback,${pattern}`,
    });
    expect(http).toBeUndefined();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`"${pattern}"`);
  });

  it('never takes an empty or invalid restriction for none', () => {
    for (const empty of ['', '  ', ',']) {
      const { http, problems } = loadHttpConfig({ ABAP_DEBUGGER_REDIRECT_URI_PATTERNS: empty });
      expect(http).toBeUndefined();
      expect(problems[0]).toContain('names no address');
    }
    for (const ttl of ['', '-1', '599', '7776001', '1d', '1.5', '0x10']) {
      const { http, problems } = loadHttpConfig({ ABAP_DEBUGGER_DCR_TTL_SECONDS: ttl });
      expect(http).toBeUndefined();
      expect(problems).toEqual([
        `ABAP_DEBUGGER_DCR_TTL_SECONDS must be 0 (never expire) or a whole number from 600 to 7776000 (got "${ttl}").`,
      ]);
    }
  });

  it('binds where Cloud Foundry routes, and checks keys and secrets', () => {
    expect(loadHttpConfig({ PORT: '8081' }).http).toMatchObject({ port: 8081, host: '0.0.0.0', apiKeys: [] });
    expect(loadHttpConfig({}).http).toMatchObject({ port: 8080, host: '127.0.0.1' });
    expect(loadHttpConfig({ ABAP_DEBUGGER_API_KEYS: 'short' }).problems).toEqual([
      'ABAP_DEBUGGER_API_KEYS: each key must be at least 20 characters (a random secret, e.g. openssl rand -hex 24).',
    ]);
    expect(
      loadHttpConfig({ SAP_BTP_DESTINATION: 'A4H_PP', ABAP_DEBUGGER_ALLOW_SHARED_USER: 'true' }).http,
    ).toMatchObject({ btpDestination: 'A4H_PP', allowSharedUser: true });
  });

  it('refuses one SAP identity for every caller unless allowed, and a browser login on a server', async () => {
    const http = loadHttpConfig({}).http as HttpConfig;
    const sap = { SAP_URL: 'https://sap.example', SAP_USER: 'DEV', SAP_PASSWORD: 'pw' };
    expect(httpSap(http, sap).problems[0]).toContain('every MCP user would debug as SAP user DEV');
    const shared = httpSap({ ...http, allowSharedUser: true }, sap);
    expect(shared.problems).toEqual([]);
    expect((await shared.connect?.(undefined, 'a'))?.logonUser).toBe('DEV');
    expect(httpSap({ ...http, btpDestination: 'A4H_PP' }, {}).connect).toBeDefined();
  });

  it('retries a destination that could not be resolved', async () => {
    const open = vi
      .fn()
      .mockRejectedValueOnce(new Error('Destination service unavailable'))
      .mockResolvedValueOnce({ connect: async () => createConnection() });
    const connect = lazyConnections(open);
    await expect(connect(undefined, 'a')).rejects.toThrow('Destination service unavailable');
    await expect(connect(undefined, 'a')).resolves.toBeDefined();
    expect(open).toHaveBeenCalledTimes(2);
  });
});
