/**
 * ADT debugger building blocks (src/adt/debugger.ts).
 *
 * The XML documents below are REFERENCE-DERIVED — reconstructed from the shapes abap-adt-api and
 * vibing-steampunk parse (docs/adt-debugger-protocol.md), not live captures, unless marked live.
 * Replace them with recorded bodies once the live checks (roadmap LIVE-1) have run.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  buildBreakpointsXml,
  buildChildVariablesXml,
  buildVariablesXml,
  checkRoute,
  contextServer,
  createDebugIdentity,
  DebuggerSession,
  debuggerErrorSubType,
  deleteBreakpoint,
  endSession,
  findListenerConflict,
  isRoutingError,
  listDebugStatements,
  listenForDebuggee,
  openRoutedSession,
  parseAttachResponse,
  parseBreakpointsResponse,
  parseChildVariablesResponse,
  parseDebuggee,
  parseDebuggerException,
  parseStackResponse,
  parseVariablesResponse,
  stopListener,
  syncBreakpoints,
} from '../../../src/adt/debugger.js';
import { AdtApiError, AdtNetworkError } from '../../../src/adt/errors.js';
import type { AdtHttpClient } from '../../../src/adt/http.js';

const IDENTITY = { user: 'DEVELOPER', terminalId: 'T1', ideId: 'I1' };

const ok = (body = '') => ({ statusCode: 200, headers: {}, body });

function mockHttp(overrides: Partial<Record<'get' | 'post' | 'put' | 'delete', ReturnType<typeof vi.fn>>> = {}) {
  return {
    get: overrides.get ?? vi.fn().mockResolvedValue(ok()),
    post: overrides.post ?? vi.fn().mockResolvedValue(ok()),
    put: overrides.put ?? vi.fn().mockResolvedValue(ok()),
    delete: overrides.delete ?? vi.fn().mockResolvedValue(ok()),
  } as unknown as AdtHttpClient & Record<'get' | 'post' | 'put' | 'delete', ReturnType<typeof vi.fn>>;
}

function debuggerException(subType: string, message = 'Debugger message', extra = ''): string {
  return `<?xml version="1.0" encoding="utf-8"?><exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework"><namespace id="com.sap.adt"/><type id="ExceptionResourceFailure"/><message lang="EN">${message}</message><localizedMessage lang="EN">${message}</localizedMessage><properties><entry key="com.sap.adt.communicationFramework.subType">${subType}</entry>${extra}</properties></exc:exception>`;
}

const DEBUGGEE_XML = `<?xml version="1.0" encoding="utf-8"?><asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA><STPDA_DEBUGGEE><CLIENT>001</CLIENT><DEBUGGEE_ID>DBGEE_42</DEBUGGEE_ID><TERMINAL_ID>%_USER</TERMINAL_ID><IDE_ID>DEVELOPER</IDE_ID><DEBUGGEE_USER>DEVELOPER</DEBUGGEE_USER><PRG_CURR>ZCL_ORDER=====================CP</PRG_CURR><INCL_CURR>ZCL_ORDER=====================CM002</INCL_CURR><LINE_CURR>12</LINE_CURR><DBGEE_KIND>DEBUGGEE</DBGEE_KIND><IS_ATTACH_IMPOSSIBLE>false</IS_ATTACH_IMPOSSIBLE><URI>/sap/bc/adt/oo/classes/zcl_order/source/main#start=42</URI><TYPE>CLAS/OC</TYPE><NAME>ZCL_ORDER</NAME></STPDA_DEBUGGEE></DATA></asx:values></asx:abap>`;

// Live shape (BTP ABAP Environment, 2026-10-23; user, pod and class names replaced): the debuggee
// names the application server it waits on, and that it is NOT the listener's.
const BTP_DEBUGGEE_XML = `<?xml version="1.0" encoding="utf-8"?><asx:abap version="1.0" xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA><STPDA_DEBUGGEE><CLIENT>100</CLIENT><DEBUGGEE_ID>26F50987F8801FD1B3D64A7DABE34570</DEBUGGEE_ID><TERMINAL_ID/><IDE_ID/><DEBUGGEE_USER>CB9900000001</DEBUGGEE_USER><PRG_CURR>ZCL_DBG_DEMO==================CP</PRG_CURR><INCL_CURR>ZCL_DBG_DEMO==================CM001</INCL_CURR><LINE_CURR>4</LINE_CURR><RFCDEST>appserver-rpsxx</RFCDEST><APPLSERVER/><SYSID>TRL</SYSID><SYSNR>0</SYSNR><DBGKEY/><TSTMP>0</TSTMP><DBGEE_KIND>DEBUGGEE</DBGEE_KIND><DUMPID/><DUMPDATE>0000-00-00</DUMPDATE><DUMPTIME>00:00:00</DUMPTIME><DUMPHOST/><DUMPMODNO>0</DUMPMODNO><LISTENER_CTX_ID/><IS_ATTACH_IMPOSSIBLE>false</IS_ATTACH_IMPOSSIBLE><APPSERVER>10-0-0-1.pod.cluster.local</APPSERVER><IS_SAME_SERVER>false</IS_SAME_SERVER><CAN_ADT_CROSS_SERVER>true</CAN_ADT_CROSS_SERVER><INSTANCE_NAME>appserver-rpsxx</INSTANCE_NAME><HOST>10-0-0-1</HOST><DUMP_ID/><DUMP_DATE>0000-00-00</DUMP_DATE><DUMP_TIME>00:00:00</DUMP_TIME><DUMP_HOST/><DUMP_UNAME/><DUMP_MODNO>0</DUMP_MODNO><DUMP_CLIENT/><DUMP_URI/><URI>/sap/bc/adt/oo/classes/zcl_dbg_demo/source/main#start=18,0</URI><TYPE>CLAS/OC</TYPE><NAME>ZCL_DBG_DEMO</NAME><PARENT_URI/><PACKAGE_NAME/><DESCRIPTION/></STPDA_DEBUGGEE></DATA></asx:values></asx:abap>`;

const STACK_XML = `<?xml version="1.0" encoding="utf-8"?><dbg:stack xmlns:dbg="http://www.sap.com/adt/debugger" isRfc="false" isSameSystem="true" serverName="vhcala4hci"><stackEntry stackPosition="3" stackType="ABAP" stackUri="/sap/bc/adt/debugger/stack/type/ABAP/position/3" programName="ZCL_ORDER=====================CP" includeName="ZCL_ORDER=====================CM002" line="12" eventType="METHOD" eventName="GET_TOTAL" sourceType="ABAP" systemProgram="false" isVit="false" uri="/sap/bc/adt/oo/classes/zcl_order/source/main#start=42,4"/><stackEntry stackPosition="2" stackType="ABAP" programName="ZCL_ORDER=====================CP" includeName="ZCL_ORDER=====================CCAU" line="20" eventType="METHOD" eventName="TOTAL_IS_SUM" systemProgram="false" uri="/sap/bc/adt/oo/classes/zcl_order/includes/testclasses#start=20,4"/><stackEntry stackPosition="1" stackType="ABAP" programName="SAPLSAUNIT_TEST_RUNNER" includeName="LSAUNIT_TEST_RUNNERU01" line="7" eventType="FUNCTION" eventName="SAUNIT_RUN" systemProgram="true"/></dbg:stack>`;

describe('debug identity', () => {
  it('upper-cases the user and gives every capture fresh 32-char ids', () => {
    const a = createDebugIdentity(' developer ');
    const b = createDebugIdentity('developer');
    expect(a.user).toBe('DEVELOPER');
    expect(a.ideId).toMatch(/^[0-9A-F]{32}$/);
    expect(a.terminalId).toMatch(/^[0-9A-F]{32}$/);
    expect(a.ideId).not.toBe(b.ideId);
  });
});

describe('breakpoints', () => {
  it('builds a full-sync body with escaped identity, line and exception breakpoints', () => {
    const xml = buildBreakpointsXml(
      { user: 'DEV"<', terminalId: 'T1', ideId: 'I1' },
      [
        { kind: 'line', clientId: 'dbg-line-42', uri: '/sap/bc/adt/oo/classes/zcl_order/source/main', line: 42 },
        { kind: 'exception', clientId: 'dbg-exception', exceptionClass: 'CX_SY_ZERODIVIDE' },
      ],
      'external',
    );
    expect(xml).toContain('<dbg:breakpoints xmlns:dbg="http://www.sap.com/adt/debugger" scope="external"');
    expect(xml).toContain('debuggingMode="user"');
    expect(xml).toContain('requestUser="DEV&quot;&lt;"');
    expect(xml).toContain('terminalId="T1" ideId="I1" systemDebugging="false" deactivated="false"');
    expect(xml).toContain('<syncScope mode="full"></syncScope>');
    expect(xml).toContain(
      'kind="line" clientId="dbg-line-42" skipCount="0" adtcore:uri="/sap/bc/adt/oo/classes/zcl_order/source/main#start=42"',
    );
    expect(xml).toContain('kind="exception" clientId="dbg-exception" skipCount="0" exceptionClass="CX_SY_ZERODIVIDE"');
  });

  it('puts an escaped condition on a line breakpoint, and reads it back', () => {
    const xml = buildBreakpointsXml(
      IDENTITY,
      [
        {
          kind: 'line',
          clientId: 'dbg-0-line-9',
          uri: '/sap/bc/adt/oo/classes/zcl_order/source/main',
          line: 9,
          condition: `lv_kind = 'A' AND lv_total < 10 & "x"`,
        },
      ],
      'external',
    );
    expect(xml).toContain(
      'adtcore:uri="/sap/bc/adt/oo/classes/zcl_order/source/main#start=9" condition="lv_kind = &apos;A&apos; AND lv_total &lt; 10 &amp; &quot;x&quot;"/>',
    );
    expect(
      parseBreakpointsResponse(
        '<dbg:breakpoints xmlns:dbg="http://www.sap.com/adt/debugger" xmlns:adtcore="http://www.sap.com/adt/core"><breakpoint kind="line" clientId="c" id="BP" adtcore:uri="/x#start=9" condition="lv_total &lt; 10"/></dbg:breakpoints>',
      ),
    ).toEqual([{ clientId: 'c', kind: 'line', id: 'BP', uri: '/x', line: 9, condition: 'lv_total < 10' }]);
  });

  it('builds message and statement breakpoints, and reads them back', () => {
    const xml = buildBreakpointsXml(
      IDENTITY,
      [
        { kind: 'message', clientId: 'dbg-0-message', msgId: 'ZSD', msgNo: '042', msgTy: '' },
        { kind: 'statement', clientId: 'dbg-1-statement', statement: 'COMMIT WORK' },
      ],
      'external',
    );
    expect(xml).toContain(
      '<breakpoint kind="message" clientId="dbg-0-message" skipCount="0" msgId="ZSD" msgNo="042" msgTy=""/>',
    );
    expect(xml).toContain(
      '<breakpoint kind="statement" clientId="dbg-1-statement" skipCount="0" statement="COMMIT WORK"/>',
    );
    expect(
      parseBreakpointsResponse(
        '<dbg:breakpoints xmlns:dbg="http://www.sap.com/adt/debugger"><breakpoint kind="message" clientId="m" id="BP-M" msgId="ZSD" msgNo="042" msgTy=""/><breakpoint kind="statement" clientId="s" id="BP-S" statement="COMMIT WORK"/></dbg:breakpoints>',
      ),
    ).toEqual([
      { clientId: 'm', kind: 'message', id: 'BP-M', msgId: 'ZSD', msgNo: '042' },
      { clientId: 's', kind: 'statement', id: 'BP-S', statement: 'COMMIT WORK' },
    ]);
  });

  it('lists the statement kinds SAP offers', async () => {
    const http = mockHttp({
      get: vi
        .fn()
        .mockResolvedValue(
          ok(
            '<dbg:statements xmlns:dbg="http://www.sap.com/adt/debugger"><statement name="COMMIT WORK" description="Commit" group="LUW"/><statement name="MESSAGE" description="Message" group="Dialog"/></dbg:statements>',
          ),
        ),
    });
    expect(await listDebugStatements(http)).toEqual([
      { name: 'COMMIT WORK', description: 'Commit', group: 'LUW' },
      { name: 'MESSAGE', description: 'Message', group: 'Dialog' },
    ]);
    expect(http.get).toHaveBeenCalledWith(
      '/sap/bc/adt/debugger/breakpoints/statements',
      { Accept: 'application/xml' },
      undefined,
    );
  });

  it('parses accepted and refused breakpoints, keeping SAP refusal text', () => {
    const states = parseBreakpointsResponse(
      `<?xml version="1.0" encoding="utf-8"?><dbg:breakpoints xmlns:dbg="http://www.sap.com/adt/debugger" xmlns:adtcore="http://www.sap.com/adt/core"><breakpoint kind="line" clientId="dbg-line-41" errorMessage="Cannot create a breakpoint at this position"/><breakpoint kind="line" clientId="dbg-line-42" id="KIND=0.SOURCETYPE=ABAP.MAIN_PROGRAM=ZCL_ORDER=====CP.LINE_NR=12" adtcore:uri="/sap/bc/adt/oo/classes/zcl_order/source/main#start=42"/><breakpoint kind="exception" clientId="dbg-exception" id="KIND=5.EXCEPTION_CLASS=CX_SY_ZERODIVIDE" exceptionClass="CX_SY_ZERODIVIDE"/></dbg:breakpoints>`,
    );
    expect(states).toEqual([
      { clientId: 'dbg-line-41', kind: 'line', error: 'Cannot create a breakpoint at this position' },
      {
        clientId: 'dbg-line-42',
        kind: 'line',
        id: 'KIND=0.SOURCETYPE=ABAP.MAIN_PROGRAM=ZCL_ORDER=====CP.LINE_NR=12',
        uri: '/sap/bc/adt/oo/classes/zcl_order/source/main',
        line: 42,
      },
      {
        clientId: 'dbg-exception',
        kind: 'exception',
        id: 'KIND=5.EXCEPTION_CLASS=CX_SY_ZERODIVIDE',
        exceptionClass: 'CX_SY_ZERODIVIDE',
      },
    ]);
    expect(parseBreakpointsResponse('')).toEqual([]);
  });

  it('syncs the set with application/xml and deletes one by encoded id with the identity query', async () => {
    const http = mockHttp();
    await syncBreakpoints(http, IDENTITY, []);
    expect(http.post).toHaveBeenCalledWith(
      '/sap/bc/adt/debugger/breakpoints',
      expect.stringContaining('<syncScope mode="full"></syncScope></dbg:breakpoints>'),
      'application/xml',
      { Accept: 'application/xml' },
      undefined,
    );
    await deleteBreakpoint(http, IDENTITY, 'KIND=0.LINE_NR=12', 'debugger');
    const [url] = http.delete.mock.calls[0]!;
    expect(url).toBe(
      '/sap/bc/adt/debugger/breakpoints/KIND%3D0.LINE_NR%3D12?debuggingMode=user&requestUser=DEVELOPER&terminalId=T1&ideId=I1&scope=debugger',
    );
  });
});

describe('listener', () => {
  it('parses the stopped debuggee', () => {
    expect(parseDebuggee(DEBUGGEE_XML)).toEqual({
      id: 'DBGEE_42',
      user: 'DEVELOPER',
      program: 'ZCL_ORDER=====================CP',
      include: 'ZCL_ORDER=====================CM002',
      line: 12,
      kind: 'DEBUGGEE',
      attachImpossible: false,
      uri: '/sap/bc/adt/oo/classes/zcl_order/source/main#start=42',
      objectType: 'CLAS/OC',
      objectName: 'ZCL_ORDER',
    });
    expect(
      parseDebuggee(DEBUGGEE_XML.replace('<IS_ATTACH_IMPOSSIBLE>false', '<IS_ATTACH_IMPOSSIBLE>X'))?.attachImpossible,
    ).toBe(true);
    expect(parseDebuggee('')).toBeUndefined();
    expect(parseDebuggee(DEBUGGEE_XML.replace('DBGEE_42', ''))).toBeUndefined();
  });

  it('reads the application server the debuggee waits on (BTP ABAP, live shape)', () => {
    expect(parseDebuggee(BTP_DEBUGGEE_XML)).toMatchObject({
      id: '26F50987F8801FD1B3D64A7DABE34570',
      user: 'CB9900000001',
      line: 4,
      instance: 'appserver-rpsxx',
      attachImpossible: false,
    });
    expect(parseDebuggee(DEBUGGEE_XML)?.instance).toBeUndefined();
  });

  it('long-polls with the identity, conflict flags and a server timeout, granting HTTP 30s of grace', async () => {
    const http = mockHttp({ post: vi.fn().mockResolvedValue(ok(DEBUGGEE_XML)) });
    const result = await listenForDebuggee(http, IDENTITY, 45);
    expect(result).toMatchObject({ status: 'caught', debuggee: { id: 'DBGEE_42', line: 12 } });
    const [url, body, contentType, headers, options] = http.post.mock.calls[0]!;
    expect(url).toBe(
      '/sap/bc/adt/debugger/listeners?debuggingMode=user&requestUser=DEVELOPER&terminalId=T1&ideId=I1&checkConflict=true&isNotifiedOnConflict=true&timeout=45',
    );
    expect(body).toBeUndefined();
    expect(contentType).toBeUndefined();
    expect(headers).toEqual({ Accept: 'application/vnd.sap.as+xml' });
    expect(options).toMatchObject({ fetchTimeoutMs: 75_000 });
  });

  it('reads an empty answer as "nobody stopped"', async () => {
    const http = mockHttp({ post: vi.fn().mockResolvedValue(ok('')) });
    expect(await listenForDebuggee(http, IDENTITY, 5)).toEqual({ status: 'timeout' });
  });

  it('reports a conflict delivered as an HTTP error or inside a 200 body', async () => {
    const conflictBody = debuggerException(
      'conflictDetected',
      'Listener conflict',
      '<entry key="conflictText">User DEVELOPER is already debugged by Eclipse</entry>',
    );
    const viaError = mockHttp({
      post: vi.fn().mockRejectedValue(new AdtApiError('conflict', 409, '/sap/bc/adt/debugger/listeners', conflictBody)),
    });
    expect(await listenForDebuggee(viaError, IDENTITY, 5)).toEqual({
      status: 'conflict',
      message: 'User DEVELOPER is already debugged by Eclipse',
    });
    const viaBody = mockHttp({ post: vi.fn().mockResolvedValue(ok(conflictBody)) });
    expect((await listenForDebuggee(viaBody, IDENTITY, 5)).status).toBe('conflict');
  });

  it('rethrows listener failures that are not conflicts', async () => {
    const http = mockHttp({
      post: vi
        .fn()
        .mockRejectedValue(
          new AdtApiError('nope', 403, '/x', debuggerException('notAuthorized', 'No debug authorization')),
        ),
    });
    await expect(listenForDebuggee(http, IDENTITY, 5)).rejects.toThrow(AdtApiError);
  });

  it('checks for a competing listener, tolerating releases without the check', async () => {
    expect(await findListenerConflict(mockHttp(), IDENTITY)).toBeUndefined();
    const conflict = mockHttp({
      get: vi
        .fn()
        .mockRejectedValue(
          new AdtApiError('conflict', 409, '/x', debuggerException('conflictNotification', 'Another IDE is listening')),
        ),
    });
    expect(await findListenerConflict(conflict, IDENTITY)).toBe('Another IDE is listening');
    const absent = mockHttp({ get: vi.fn().mockRejectedValue(new AdtApiError('missing', 404, '/x')) });
    expect(await findListenerConflict(absent, IDENTITY)).toBeUndefined();
    const broken = mockHttp({ get: vi.fn().mockRejectedValue(new AdtApiError('boom', 500, '/x')) });
    await expect(findListenerConflict(broken, IDENTITY)).rejects.toThrow(AdtApiError);
  });

  it('removes the listener by user alone — SAP does not key user-mode listeners by ide/terminal', async () => {
    const http = mockHttp();
    await stopListener(http, 'developer');
    expect(http.delete).toHaveBeenCalledWith(
      '/sap/bc/adt/debugger/listeners?debuggingMode=user&requestUser=DEVELOPER',
      { Accept: '*/*' },
      undefined,
    );
  });
});

describe("the debuggee's application server", () => {
  const contextOn = (server: string) => `SID%3aANON%3a${server}%3aKX9qZ-NEW`;
  const answer = (headers: Record<string, string> = {}) => ({ statusCode: 200, headers, body: '{}' });
  /** CX_ADT_REST_ROUTING as SAP's ADT handler answers a request it could not forward (DI2, SAP_BASIS 8.16). */
  const routingException = (subType: string, message: string) =>
    `<?xml version="1.0" encoding="utf-8"?><exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework"><namespace id="com.sap.adt"/><type id="ExceptionRequestRooting"/><message lang="EN">${message}</message><localizedMessage lang="EN">${message}</localizedMessage><properties><entry key="com.sap.adt.communicationFramework.subType">${subType}</entry></properties></exc:exception>`;

  it('reads the server out of a sap-contextid, and nothing out of other shapes', () => {
    expect(contextServer(contextOn('appserver-t4w2x'))).toBe('appserver-t4w2x');
    expect(contextServer('SID%3aANON%3avhcala4hci_A4H_00%3aABC-NEW')).toBe('vhcala4hci_A4H_00');
    expect(contextServer(undefined)).toBeUndefined();
    expect(contextServer('opaque-context-42')).toBeUndefined();
    expect(contextServer('%E0%A4%A')).toBeUndefined();
  });

  it('opens a session routed to the server, or a plain stateful one without a server', () => {
    const openStatefulSession = vi.fn().mockReturnValue('session');
    const http = { openStatefulSession } as unknown as AdtHttpClient;
    expect(openRoutedSession(http, 'sapaas_S4D_01')).toBe('session');
    expect(openStatefulSession).toHaveBeenLastCalledWith({ server: 'sapaas_S4D_01' });
    openRoutedSession(http, undefined);
    expect(openStatefulSession).toHaveBeenLastCalledWith({});
  });

  it('tells a request SAP forwarded from one it ran itself, with one harmless request', async () => {
    const forwarded = mockHttp({ get: vi.fn().mockResolvedValue(answer()) });
    expect(await checkRoute(forwarded, 'sapaas_S4D_01', { deadline: 42 })).toEqual({ status: 'forwarded' });
    expect(forwarded.get).toHaveBeenCalledWith(
      '/sap/bc/adt/core/http/systeminformation',
      { Accept: 'application/vnd.sap.adt.core.http.systeminformation.v1+json' },
      { deadline: 42 },
    );
    // Run by the server that received it: on the routed server itself ...
    const local = mockHttp({ get: vi.fn().mockResolvedValue(answer({ 'sap-adt-saplb': 'SAPAAS_S4D_01' })) });
    expect(await checkRoute(local, 'sapaas_S4D_01')).toEqual({ status: 'local' });
    // ... which an MD5-encoded name cannot show, but SAP runs a routed request itself only there ...
    const encoded = mockHttp({
      get: vi.fn().mockResolvedValue(answer({ 'sap-adt-saplb': '0cc175b9c0f1b6a831c399e269772661' })),
    });
    expect(await checkRoute(encoded, 'sapaas_S4D_01')).toEqual({ status: 'local' });
    // ... or elsewhere: SAP ignored the route.
    const ignored = mockHttp({ get: vi.fn().mockResolvedValue(answer({ 'sap-adt-saplb': 'sappas_S4D_00' })) });
    expect(await checkRoute(ignored, 'sapaas_S4D_01')).toEqual({ status: 'ignored', ranOn: 'sappas_S4D_00' });
  });

  it('tells by the server a session landed on where the release names none (SAP_BASIS 7.50)', async () => {
    const landedOn = (server: string | undefined, get: ReturnType<typeof vi.fn>) =>
      Object.assign(mockHttp({ get }), { sessionContextId: server && contextOn(server) });
    const absent = () => vi.fn().mockRejectedValue(new AdtApiError('no', 404, '/x'));
    // No such resource, and no routing over HTTP either: the session's own server is where the request ran.
    expect(await checkRoute(landedOn('sapaas_S4D_01', absent()), 'sapaas_S4D_01')).toEqual({ status: 'local' });
    expect(await checkRoute(landedOn('sappas_S4D_00', absent()), 'sapaas_S4D_01')).toEqual({
      status: 'ignored',
      ranOn: 'sappas_S4D_00',
    });
    expect(await checkRoute(landedOn(undefined, absent()), 'sapaas_S4D_01')).toEqual({ status: 'unknown' });
    // A release that answers without naming the server: on the routed one already, or forwarded there.
    const unnamed = () => vi.fn().mockResolvedValue(answer());
    expect(await checkRoute(landedOn('sapaas_S4D_01', unnamed()), 'sapaas_S4D_01')).toEqual({ status: 'local' });
    expect(await checkRoute(landedOn('sappas_S4D_00', unnamed()), 'sapaas_S4D_01')).toEqual({ status: 'forwarded' });
  });

  it('reports a request SAP could not forward in its own words, and lets any other failure through', async () => {
    const failing = mockHttp({
      get: vi
        .fn()
        .mockRejectedValue(
          new AdtApiError(
            'x',
            502,
            '/x',
            routingException('ExceptionOnTargetServer', 'No RFC authorization for function group SADT_REST'),
          ),
        ),
    });
    expect(await checkRoute(failing, 'sapaas_S4D_01')).toEqual({
      status: 'failed',
      error: 'No RFC authorization for function group SADT_REST',
    });
    const broken = mockHttp({ get: vi.fn().mockRejectedValue(new AdtApiError('boom', 500, '/x')) });
    await expect(checkRoute(broken, 'sapaas_S4D_01')).rejects.toThrow(AdtApiError);
    expect(isRoutingError(new AdtApiError('x', 403, '/x', routingException('NoAuthorization', 'no')))).toBe(true);
    expect(isRoutingError(new AdtApiError('x', 500, '/x', debuggerException('invalidDebuggee')))).toBe(false);
    expect(isRoutingError(new Error('plain'))).toBe(false);
  });

  it("ends a session through the transport's own close (the Eclipse close-session request)", async () => {
    const session = Object.assign(mockHttp(), { endStatefulSession: vi.fn().mockResolvedValue(false) });
    await expect(endSession(session, { deadline: 42 })).resolves.toBeUndefined();
    expect(session.endStatefulSession).toHaveBeenCalledWith({ deadline: 42 });
    expect(session.get).not.toHaveBeenCalled();
  });
});

describe('debugger exception documents', () => {
  it('extracts subType, message and conflict text, decoding entities', () => {
    const parsed = parseDebuggerException(
      debuggerException('debuggeeEnded', 'Debuggee &quot;X&quot; ended', '<entry key="conflictText">a &amp; b</entry>'),
    );
    expect(parsed).toEqual({
      type: 'ExceptionResourceFailure',
      subType: 'debuggeeEnded',
      message: 'Debuggee "X" ended',
      conflictText: 'a & b',
    });
    expect(parseDebuggerException('<other/>')).toBeUndefined();
    expect(parseDebuggerException(undefined)).toBeUndefined();
    expect(debuggerErrorSubType(new AdtApiError('x', 400, '/x', debuggerException('invalidDebuggee')))).toBe(
      'invalidDebuggee',
    );
    expect(debuggerErrorSubType(new Error('plain'))).toBeUndefined();
  });
});

describe('session documents', () => {
  it('parses the attach answer', () => {
    expect(
      parseAttachResponse(
        '<dbg:attach xmlns:dbg="http://www.sap.com/adt/debugger" isSteppingPossible="true" isPostMortem="false"><reachedBreakpoints><breakpoint id="BP1" kind="line"/></reachedBreakpoints></dbg:attach>',
      ),
    ).toEqual({
      steppingPossible: true,
      postMortem: false,
      nonExclusive: false,
      reachedBreakpoints: [{ id: 'BP1', kind: 'line' }],
    });
    expect(parseAttachResponse('<dbg:attach xmlns:dbg="http://www.sap.com/adt/debugger"/>').steppingPossible).toBe(
      true,
    );
    // No exclusive debugging work process was free: every debugger step would commit.
    expect(
      parseAttachResponse(
        '<dbg:attach xmlns:dbg="http://www.sap.com/adt/debugger" isSteppingPossible="true" isNonExclusive="true" isNonExclusiveToggled="false"/>',
      ).nonExclusive,
    ).toBe(true);
    // A condition SAP could not evaluate: it stopped anyway and says where the evaluation failed.
    expect(
      parseAttachResponse(
        '<dbg:attach xmlns:dbg="http://www.sap.com/adt/debugger"><reachedBreakpoints><breakpoint id="BP1" kind="line" unresolvableCondition="lv_nope = 1" unresolvableConditionErrorOffset="0"/><breakpoint id="BP2" kind="line" unresolvableCondition="false"/></reachedBreakpoints></dbg:attach>',
      ).reachedBreakpoints,
    ).toEqual([
      { id: 'BP1', kind: 'line', unresolvableCondition: 'lv_nope = 1', conditionErrorOffset: 0 },
      { id: 'BP2', kind: 'line' },
    ]);
  });

  it('parses stack entries in document order with the system-program flag', () => {
    const stack = parseStackResponse(STACK_XML);
    expect(stack).toHaveLength(3);
    expect(stack[0]).toEqual({
      position: 3,
      stackType: 'ABAP',
      program: 'ZCL_ORDER=====================CP',
      include: 'ZCL_ORDER=====================CM002',
      line: 12,
      eventType: 'METHOD',
      eventName: 'GET_TOTAL',
      systemProgram: false,
      uri: '/sap/bc/adt/oo/classes/zcl_order/source/main#start=42,4',
    });
    expect(stack[2]?.systemProgram).toBe(true);
  });

  it('builds escaped asXML request bodies', () => {
    expect(buildVariablesXml(['LS_A-B', 'ME->MV_X'])).toContain(
      '<DATA><STPDA_ADT_VARIABLE><ID>LS_A-B</ID></STPDA_ADT_VARIABLE><STPDA_ADT_VARIABLE><ID>ME-&gt;MV_X</ID></STPDA_ADT_VARIABLE></DATA>',
    );
    expect(buildChildVariablesXml(['@ROOT'])).toContain(
      '<DATA><HIERARCHIES><STPDA_ADT_VARIABLE_HIERARCHY><PARENT_ID>@ROOT</PARENT_ID></STPDA_ADT_VARIABLE_HIERARCHY></HIERARCHIES></DATA>',
    );
  });

  it("keeps a value's blanks as SAP sent them, and trims the identifying fields", () => {
    const [text] = parseVariablesResponse(
      '<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA><STPDA_ADT_VARIABLE><ID> LV_TEXT </ID><META_TYPE>string</META_TYPE><VALUE> 124 </VALUE></STPDA_ADT_VARIABLE></DATA></asx:values></asx:abap>',
    );
    expect(text).toMatchObject({ id: 'LV_TEXT', metaType: 'string', value: ' 124 ' });
  });

  it('parses variables and child variables', () => {
    const variables = parseVariablesResponse(
      '<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA><STPDA_ADT_VARIABLE><ID>LV_TOTAL</ID><NAME>LV_TOTAL</NAME><DECLARED_TYPE_NAME>I</DECLARED_TYPE_NAME><META_TYPE>simple</META_TYPE><VALUE>42</VALUE><TECHNICAL_TYPE>I</TECHNICAL_TYPE><IS_VALUE_INCOMPLETE/></STPDA_ADT_VARIABLE><STPDA_ADT_VARIABLE><ID>LT_ITEMS</ID><NAME>LT_ITEMS</NAME><DECLARED_TYPE_NAME>ZTT_ITEMS</DECLARED_TYPE_NAME><META_TYPE>TABLE</META_TYPE><VALUE/><TABLE_LINES>3</TABLE_LINES></STPDA_ADT_VARIABLE><STPDA_ADT_VARIABLE><ID>LV_TEXT</ID><NAME>LV_TEXT</NAME><META_TYPE>string</META_TYPE><VALUE>a &lt;b&gt; &#x41;</VALUE><IS_VALUE_INCOMPLETE>X</IS_VALUE_INCOMPLETE></STPDA_ADT_VARIABLE></DATA></asx:values></asx:abap>',
    );
    expect(variables[0]).toMatchObject({ id: 'LV_TOTAL', metaType: 'simple', value: '42', incomplete: false });
    expect(variables[1]).toMatchObject({ id: 'LT_ITEMS', metaType: 'table', tableLines: 3 });
    expect(variables[2]).toMatchObject({ value: 'a <b> A', incomplete: true });
    // An out-of-range numeric reference stays literal instead of failing the whole capture.
    const odd = parseVariablesResponse(
      '<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA><STPDA_ADT_VARIABLE><ID>LV_X</ID><VALUE>&#x110000;&#65;</VALUE></STPDA_ADT_VARIABLE></DATA></asx:values></asx:abap>',
    );
    expect(odd[0]?.value).toBe('&#x110000;A');

    const children = parseChildVariablesResponse(
      '<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA><HIERARCHIES><STPDA_ADT_VARIABLE_HIERARCHY><PARENT_ID>@ROOT</PARENT_ID><CHILD_ID>@LOCALS</CHILD_ID><CHILD_NAME>Locals</CHILD_NAME></STPDA_ADT_VARIABLE_HIERARCHY></HIERARCHIES><VARIABLES/></DATA></asx:values></asx:abap>',
    );
    expect(children).toEqual({
      hierarchies: [{ parentId: '@ROOT', childId: '@LOCALS', childName: 'Locals' }],
      variables: [],
    });
    expect(parseChildVariablesResponse('')).toEqual({ hierarchies: [], variables: [] });
  });
});

describe('DebuggerSession', () => {
  it('attaches with the debuggee id, user mode and dynpro debugging', async () => {
    const http = mockHttp({
      post: vi
        .fn()
        .mockResolvedValue(ok('<dbg:attach xmlns:dbg="http://www.sap.com/adt/debugger" isSteppingPossible="true"/>')),
    });
    const attach = await new DebuggerSession(http, IDENTITY).attach('DBGEE_42');
    expect(attach.steppingPossible).toBe(true);
    expect(http.post.mock.calls[0]?.[0]).toBe(
      '/sap/bc/adt/debugger?method=attach&debuggeeId=DBGEE_42&dynproDebugging=true&debuggingMode=user&requestUser=DEVELOPER',
    );
    expect(http.post.mock.calls[0]?.[3]).toEqual({ Accept: '*/*' });
  });

  it('reads the stack from /debugger/stack', async () => {
    const http = mockHttp({ get: vi.fn().mockResolvedValue(ok(STACK_XML)) });
    const stack = await new DebuggerSession(http, IDENTITY).stack();
    expect(stack).toHaveLength(3);
    expect(http.get.mock.calls[0]?.[0]).toBe('/sap/bc/adt/debugger/stack?method=getStack&emode=_&semanticURIs=true');
    expect(http.post).not.toHaveBeenCalled();
  });

  it('falls back to the dispatcher on 7.50 (no /debugger/stack) and remembers the shape', async () => {
    const http = mockHttp({
      get: vi.fn().mockRejectedValue(new AdtApiError('No suitable resource found', 404, '/sap/bc/adt/debugger/stack')),
      post: vi.fn().mockResolvedValue(ok(STACK_XML)),
    });
    const session = new DebuggerSession(http, IDENTITY);
    expect(await session.stack()).toHaveLength(3);
    expect(await session.stack()).toHaveLength(3);
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.post).toHaveBeenCalledTimes(2);
    expect(http.post.mock.calls[0]?.[0]).toBe('/sap/bc/adt/debugger?method=getStack&emode=_&semanticURIs=true');
  });

  it('treats a 404 after the resource already answered as a real failure', async () => {
    const http = mockHttp({
      get: vi
        .fn()
        .mockResolvedValueOnce(ok(STACK_XML))
        .mockRejectedValueOnce(new AdtApiError('gone', 404, '/sap/bc/adt/debugger/stack')),
    });
    const session = new DebuggerSession(http, IDENTITY);
    await session.stack();
    await expect(session.stack()).rejects.toThrow(AdtApiError);
    expect(http.post).not.toHaveBeenCalled();
  });

  it('posts variable requests with the asXML content type', async () => {
    const http = mockHttp();
    const session = new DebuggerSession(http, IDENTITY);
    await session.variables(['LV_X']);
    await session.childVariables(['@ROOT']);
    expect(http.post.mock.calls[0]?.slice(0, 4)).toEqual([
      '/sap/bc/adt/debugger?method=getVariables',
      buildVariablesXml(['LV_X']),
      'application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.debugger.Variables',
      { Accept: 'application/vnd.sap.as+xml' },
    ]);
    expect(http.post.mock.calls[1]?.[2]).toBe(
      'application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.debugger.ChildVariables',
    );
    expect(await session.variables([])).toEqual([]);
    expect(http.post).toHaveBeenCalledTimes(2);
  });

  it('reports a finished debuggee as ended instead of throwing', async () => {
    const http = mockHttp({
      post: vi
        .fn()
        .mockResolvedValueOnce(ok('<dbg:step xmlns:dbg="http://www.sap.com/adt/debugger" isSteppingPossible="false"/>'))
        .mockRejectedValueOnce(new AdtApiError('ended', 400, '/x', debuggerException('debuggeeEnded')))
        .mockRejectedValueOnce(new AdtApiError('boom', 500, '/x', debuggerException('internalError'))),
    });
    const session = new DebuggerSession(http, IDENTITY);
    expect(await session.step('stepOver')).toEqual({
      status: 'stopped',
      steppingPossible: false,
      reachedBreakpoints: [],
    });
    expect(await session.step('stepOver')).toEqual({ status: 'ended', reason: 'debuggeeEnded' });
    await expect(session.step('stepOver')).rejects.toThrow(AdtApiError);
  });

  it('names the breakpoint a stepContinue stopped at, when SAP reports it', async () => {
    const http = mockHttp({
      post: vi
        .fn()
        .mockResolvedValue(
          ok(
            '<dbg:step xmlns:dbg="http://www.sap.com/adt/debugger" isSteppingPossible="true"><reachedBreakpoints><breakpoint id="KIND=0.LINE_NR=40" kind="line"/></reachedBreakpoints></dbg:step>',
          ),
        ),
    });
    const session = new DebuggerSession(http, IDENTITY);
    expect(await session.step('stepContinue')).toEqual({
      status: 'stopped',
      steppingPossible: true,
      reachedBreakpoints: ['KIND=0.LINE_NR=40'],
    });
    expect(http.post.mock.calls[0]?.[0]).toBe('/sap/bc/adt/debugger?method=stepContinue');
  });

  it('reports the reached breakpoints whose condition SAP could not evaluate', async () => {
    const http = mockHttp({
      post: vi
        .fn()
        .mockResolvedValue(
          ok(
            '<dbg:step xmlns:dbg="http://www.sap.com/adt/debugger"><reachedBreakpoints><breakpoint id="BP9" kind="line" unresolvableCondition="lv_x = 1" unresolvableConditionErrorOffset="5"/></reachedBreakpoints></dbg:step>',
          ),
        ),
    });
    expect(await new DebuggerSession(http, IDENTITY).step('stepContinue')).toEqual({
      status: 'stopped',
      steppingPossible: true,
      reachedBreakpoints: ['BP9'],
      unresolvableConditions: [{ id: 'BP9', kind: 'line', unresolvableCondition: 'lv_x = 1', conditionErrorOffset: 5 }],
    });
  });

  it('retires one breakpoint from the attached run by deleting its session copy', async () => {
    const http = mockHttp();
    const session = new DebuggerSession(http, IDENTITY, { deadline: 123 });
    await session.removeBreakpoint('KIND=0.LINE_NR=40');
    const [url, , options] = http.delete.mock.calls[0] as [string, unknown, unknown];
    expect(url.startsWith('/sap/bc/adt/debugger/breakpoints/KIND%3D0.LINE_NR%3D40?')).toBe(true);
    const query = new URLSearchParams(url.split('?')[1]);
    expect(query.get('scope')).toBe('debugger');
    expect(query.get('requestUser')).toBe('DEVELOPER');
    expect(options).toEqual({ deadline: 123 });
  });

  describe('release', () => {
    const ended = () => new AdtApiError('ended', 400, '/x', debuggerException('debuggeeEnded'));

    it('clears the session breakpoints, then continues until SAP reports the end', async () => {
      const http = mockHttp({
        post: vi
          .fn()
          .mockResolvedValueOnce(ok('<dbg:breakpoints xmlns:dbg="http://www.sap.com/adt/debugger"/>'))
          .mockResolvedValueOnce(ok('<dbg:step xmlns:dbg="http://www.sap.com/adt/debugger"/>'))
          .mockRejectedValueOnce(ended()),
      });
      const result = await new DebuggerSession(http, IDENTITY).release(['BP1']);
      expect(result).toEqual({ released: true, via: 'continue' });
      expect(http.post.mock.calls[0]?.[0]).toBe('/sap/bc/adt/debugger/breakpoints');
      expect(http.post.mock.calls[0]?.[1]).toContain('scope="debugger"');
      expect(http.post.mock.calls.slice(1).map((call) => call[0])).toEqual([
        '/sap/bc/adt/debugger?method=stepContinue',
        '/sap/bc/adt/debugger?method=stepContinue',
      ]);
    });

    it('deletes session breakpoints by id when the empty sync fails', async () => {
      const http = mockHttp({
        post: vi
          .fn()
          .mockRejectedValueOnce(new AdtApiError('no', 400, '/x'))
          .mockRejectedValueOnce(ended()),
      });
      expect(await new DebuggerSession(http, IDENTITY).release(['BP1'])).toEqual({
        released: true,
        via: 'continue',
      });
      expect(http.delete.mock.calls[0]?.[0]).toContain('/sap/bc/adt/debugger/breakpoints/BP1?');
      expect(http.delete.mock.calls[0]?.[0]).toContain('scope=debugger');
    });

    it('terminates as the last resort when the debuggee keeps stopping', async () => {
      const post = vi.fn().mockResolvedValue(ok('<dbg:step xmlns:dbg="http://www.sap.com/adt/debugger"/>'));
      const result = await new DebuggerSession(mockHttp({ post }), IDENTITY).release([], { maxContinues: 2 });
      expect(result).toEqual({ released: true, via: 'terminate', detail: 'the debuggee kept stopping' });
      expect(post.mock.calls.map((call) => call[0])).toEqual([
        '/sap/bc/adt/debugger/breakpoints',
        '/sap/bc/adt/debugger?method=stepContinue',
        '/sap/bc/adt/debugger?method=stepContinue',
        '/sap/bc/adt/debugger?method=terminateDebuggee',
      ]);
    });

    describe('when SAP does not answer stepContinue (a report shows its list)', () => {
      const silent = () =>
        new AdtNetworkError('timed out', new DOMException('The operation was aborted due to timeout', 'TimeoutError'));

      it('says that the program runs on, and never aborts it', async () => {
        const post = vi.fn().mockResolvedValueOnce(ok()).mockRejectedValue(silent());
        const session = new DebuggerSession(mockHttp({ post }), IDENTITY);
        const result = await session.release(['BP1'], { answerMs: 10_000 });
        expect(result).toMatchObject({ released: true, via: 'continue', unanswered: true });
        expect(result.detail).toContain('the program runs on');
        expect(post.mock.calls.map((call) => call[0])).toEqual([
          '/sap/bc/adt/debugger/breakpoints',
          '/sap/bc/adt/debugger?method=stepContinue',
        ]);
        expect(post.mock.calls[1]?.[4]).toEqual({ fetchTimeoutMs: 10_000 });
      });

      it.each([
        ['a breakpoint', () => mockHttp({ post: vi.fn().mockRejectedValueOnce(new AdtApiError('no', 400, '/x')) }), []],
        [
          'a watchpoint',
          () =>
            mockHttp({
              post: vi.fn().mockResolvedValueOnce(ok()),
              delete: vi.fn().mockRejectedValue(new AdtApiError('no', 400, '/x')),
            }),
          ['WP1'],
        ],
      ])(
        'does not claim so when %s may be left in the run, and still never aborts it',
        async (_, http, watchpoints) => {
          const client = http();
          client.post.mockRejectedValue(silent());
          const result = await new DebuggerSession(client, IDENTITY).release([], { watchpointIds: watchpoints });
          expect(result).toMatchObject({ released: false, via: 'none', unanswered: true });
          expect(client.post.mock.calls.some((call) => String(call[0]).includes('terminateDebuggee'))).toBe(false);
        },
      );

      it('sends no stepContinue once the time for the release is up: the program still stands', async () => {
        const post = vi.fn().mockResolvedValue(ok());
        const session = new DebuggerSession(mockHttp({ post }), IDENTITY, { deadline: Date.now() });
        const result = await session.release([]);
        expect(result).not.toHaveProperty('unanswered');
        expect(result.detail).toContain('the time for the release ran out');
        expect(post.mock.calls.some((call) => String(call[0]).includes('stepContinue'))).toBe(false);
      });
    });

    it('reports a debuggee it could not release', async () => {
      const post = vi
        .fn()
        .mockResolvedValueOnce(ok())
        .mockRejectedValue(new AdtApiError('boom', 500, '/x', debuggerException('internalError', 'Kernel said no')));
      const result = await new DebuggerSession(mockHttp({ post }), IDENTITY).release([]);
      expect(result.released).toBe(false);
      expect(result.via).toBe('none');
      expect(result.detail).toContain('stepContinue failed: Kernel said no');
      expect(result.detail).toContain('terminateDebuggee failed: Kernel said no');
    });
  });
});
