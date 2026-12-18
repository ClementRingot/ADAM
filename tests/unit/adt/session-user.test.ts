/**
 * "Who am I" for one ADT session (src/adt/session-user.ts).
 *
 * The body shape is REFERENCE-DERIVED: the `SystemInfo` type SAP Fiori tools declares for
 * `/sap/bc/adt/core/http/systeminformation` (`@sap-ux/axios-extension`) and the fields
 * vibing-steampunk reads from it — not a live capture (docs/adt-debugger-protocol.md, "Who is debugged").
 */
import { describe, expect, it, vi } from 'vitest';
import { AdtApiError } from '../../../src/adt/errors.js';
import type { AdtHttpClient } from '../../../src/adt/http.js';
import {
  getSessionUser,
  getTicketUser,
  isPlausibleSapUser,
  parseSessionUser,
  parseTicketUser,
  REENTRANCE_TICKET_PATH,
  SYSTEM_INFORMATION_PATH,
} from '../../../src/adt/session-user.js';
import { encodeTicket, ticketFor, utf16 } from '../../helpers/ticket.js';

const SYSTEM_INFORMATION = JSON.stringify({
  systemID: 'A4H',
  client: '001',
  userName: 'developer',
  userFullName: 'Developer',
  language: 'EN',
});

function httpAnswering(get: ReturnType<typeof vi.fn>) {
  return { get } as unknown as AdtHttpClient;
}

describe('parseSessionUser', () => {
  it('returns the upper-cased userName', () => {
    expect(parseSessionUser(SYSTEM_INFORMATION)).toBe('DEVELOPER');
    expect(parseSessionUser('{"UserName":" cb9980000123 "}')).toBe('CB9980000123');
  });

  it('names nobody for e-mails, over-long or missing names, and non-JSON bodies', () => {
    expect(parseSessionUser('{"userName":"jane.doe@example.com"}')).toBeUndefined();
    expect(parseSessionUser('{"userName":"ABCDEFGHIJKLM"}')).toBeUndefined();
    expect(parseSessionUser('{"userName":""}')).toBeUndefined();
    expect(parseSessionUser('{"userFullName":"Developer"}')).toBeUndefined();
    expect(parseSessionUser('{"userName":42}')).toBeUndefined();
    expect(parseSessionUser('["DEVELOPER"]')).toBeUndefined();
    expect(parseSessionUser('<html>logon page</html>')).toBeUndefined();
  });

  it('accepts exactly what a logon user can be', () => {
    expect(isPlausibleSapUser('DEVELOPER')).toBe(true);
    expect(isPlausibleSapUser('ABCDEFGHIJKL')).toBe(true);
    expect(isPlausibleSapUser('A B')).toBe(false);
    expect(isPlausibleSapUser('')).toBe(false);
  });
});

describe('getSessionUser', () => {
  it("asks this session's systeminformation with SAP's own media type", async () => {
    const get = vi.fn().mockResolvedValue({ statusCode: 200, headers: {}, body: SYSTEM_INFORMATION });
    await expect(getSessionUser(httpAnswering(get))).resolves.toBe('DEVELOPER');
    expect(get).toHaveBeenCalledWith(
      SYSTEM_INFORMATION_PATH,
      { Accept: 'application/vnd.sap.adt.core.http.systeminformation.v1+json' },
      { suppressNotFoundLog: true },
    );
    expect(SYSTEM_INFORMATION_PATH).toBe('/sap/bc/adt/core/http/systeminformation');
  });

  it('reads an absent resource (SAP_BASIS 7.50 and older) as "SAP did not say"', async () => {
    for (const status of [404, 405, 406, 501]) {
      const get = vi.fn().mockRejectedValue(new AdtApiError('absent', status, SYSTEM_INFORMATION_PATH));
      await expect(getSessionUser(httpAnswering(get))).resolves.toBeUndefined();
    }
  });

  it('lets real failures through instead of hiding them behind a fallback', async () => {
    for (const status of [401, 403, 500]) {
      const get = vi.fn().mockRejectedValue(new AdtApiError('failed', status, SYSTEM_INFORMATION_PATH));
      await expect(getSessionUser(httpAnswering(get))).rejects.toMatchObject({
        statusCode: status,
      });
    }
    const network = vi.fn().mockRejectedValue(new Error('socket hang up'));
    await expect(getSessionUser(httpAnswering(network))).rejects.toThrow('socket hang up');
  });
});

describe('parseTicketUser', () => {
  it('reads the user field of a ticket, unpadded and upper-cased', () => {
    const ticket = ticketFor('developer');
    expect(ticket).toContain('!');
    expect(parseTicketUser(ticket)).toBe('DEVELOPER');
    expect(parseTicketUser(`${ticket}\r\n`)).toBe('DEVELOPER');
    expect(parseTicketUser(ticketFor('ABCDEFGHIJKL'))).toBe('ABCDEFGHIJKL');
  });

  it('reads the big-endian Unicode code page and finds the user behind other fields', () => {
    const bigEndian = encodeTicket([[0x01, utf16('DEVELOPER', 12).swap16()]], { codePage: '4102' });
    expect(parseTicketUser(bigEndian)).toBe('DEVELOPER');
    expect(
      parseTicketUser(
        encodeTicket([
          [0x02, utf16('001')],
          [0x01, utf16('DEVELOPER', 12)],
        ]),
      ),
    ).toBe('DEVELOPER');
  });

  it('names nobody for what is not exactly such a ticket', () => {
    const user: [number, Buffer] = [0x01, utf16('DEVELOPER', 12)];
    expect(parseTicketUser('')).toBeUndefined();
    expect(parseTicketUser('<html>logon page</html>')).toBeUndefined();
    expect(parseTicketUser('DEVELOPER')).toBeUndefined();
    expect(parseTicketUser(encodeTicket([user], { version: 1 }))).toBeUndefined();
    // Not a Unicode code page: refused, not guessed.
    expect(parseTicketUser(encodeTicket([[0x01, Buffer.from('DEVELOPER')]], { codePage: '1100' }))).toBeUndefined();
    expect(parseTicketUser(encodeTicket([[0x02, utf16('001')]]))).toBeUndefined();
    expect(parseTicketUser(encodeTicket([user, [0x01, utf16('SOMEBODY')]]))).toBeUndefined();
  });

  it('names nobody for a truncated ticket, even behind a readable user field', () => {
    const whole = Buffer.from(ticketFor('DEVELOPER').replaceAll('!', '+'), 'base64');
    for (const length of [0, 4, 7, 20, 33, whole.length - 1]) {
      expect(parseTicketUser(whole.subarray(0, length).toString('base64'))).toBeUndefined();
    }
  });

  it('names nobody for an implausible user field', () => {
    for (const value of ['', 'ABCDEFGHIJKLM', 'A B', 'J@EXAMPLE.DE', 'DEV\u0000', '\ud800']) {
      expect(parseTicketUser(encodeTicket([[0x01, utf16(value)]]))).toBeUndefined();
    }
    expect(parseTicketUser(encodeTicket([[0x01, Buffer.from('odd')]]))).toBeUndefined();
  });
});

describe('getTicketUser', () => {
  it("asks for this session's reentrance ticket as Eclipse does", async () => {
    const get = vi.fn().mockResolvedValue({ statusCode: 200, headers: {}, body: ticketFor('DEVELOPER') });
    await expect(getTicketUser(httpAnswering(get))).resolves.toBe('DEVELOPER');
    expect(get).toHaveBeenCalledWith(REENTRANCE_TICKET_PATH, { Accept: 'text/plain' }, { suppressNotFoundLog: true });
    expect(REENTRANCE_TICKET_PATH).toBe('/sap/bc/adt/security/reentranceticket');
  });

  it('reads an absent resource as "SAP did not say" and lets real failures through', async () => {
    for (const status of [404, 405, 406, 501]) {
      const get = vi.fn().mockRejectedValue(new AdtApiError('absent', status, REENTRANCE_TICKET_PATH));
      await expect(getTicketUser(httpAnswering(get))).resolves.toBeUndefined();
    }
    for (const status of [401, 403, 500]) {
      const get = vi.fn().mockRejectedValue(new AdtApiError('failed', status, REENTRANCE_TICKET_PATH));
      await expect(getTicketUser(httpAnswering(get))).rejects.toMatchObject({ statusCode: status });
    }
  });
});

describe('getSessionUser without systeminformation', () => {
  const absent = () => vi.fn().mockRejectedValue(new AdtApiError('absent', 404, SYSTEM_INFORMATION_PATH));

  it('asks the fallback only where the resource is absent', async () => {
    const fallback = vi.fn().mockResolvedValue('DEVELOPER');
    await expect(getSessionUser(httpAnswering(absent()), fallback)).resolves.toBe('DEVELOPER');
    expect(fallback).toHaveBeenCalledTimes(1);

    fallback.mockClear();
    const named = vi.fn().mockResolvedValue({ statusCode: 200, headers: {}, body: SYSTEM_INFORMATION });
    await getSessionUser(httpAnswering(named), fallback);
    const nobody = vi.fn().mockResolvedValue({ statusCode: 200, headers: {}, body: '{}' });
    await expect(getSessionUser(httpAnswering(nobody), fallback)).resolves.toBeUndefined();
    const failed = vi.fn().mockRejectedValue(new AdtApiError('failed', 403, SYSTEM_INFORMATION_PATH));
    await expect(getSessionUser(httpAnswering(failed), fallback)).rejects.toMatchObject({ statusCode: 403 });
    expect(fallback).not.toHaveBeenCalled();
  });
});
