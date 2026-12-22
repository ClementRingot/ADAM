/**
 * "Who am I" for one ADT session: SAP itself names the session's logon user.
 *
 * `GET /sap/bc/adt/core/http/systeminformation` (JSON: `systemID`, `client`, `userName`, …) is the
 * resource Eclipse ADT reads right after logon; SAP Fiori tools read it the same way. It answers
 * for the session that asks — so the debugger listens for the user who really runs the requests,
 * never a configured or caller-supplied name. Absent on SAP_BASIS 7.50 and older; there the
 * reentrance ticket SAP issues to the same session names its user (`getTicketUser`).
 * See docs/adt-debugger-protocol.md ("Who is debugged").
 */

import { AdtApiError } from './errors.js';
import type { AdtHttpClient } from './http.js';

export const SYSTEM_INFORMATION_PATH = '/sap/bc/adt/core/http/systeminformation';
export const SYSTEM_INFORMATION_ACCEPT = 'application/vnd.sap.adt.core.http.systeminformation.v1+json';
/** SAP issues the asking session a logon ticket here; Eclipse ADT opens its embedded SAP GUI with it. */
export const REENTRANCE_TICKET_PATH = '/sap/bc/adt/security/reentranceticket';
/** Statuses that mean "this release has no such resource", as opposed to a failed request. */
export const ABSENT_STATUSES = new Set([404, 405, 406, 501]);

/** A plausible SAP logon user (XUBNAME): 1-12 characters, no blanks, never an e-mail address. */
export function isPlausibleSapUser(value: string): boolean {
  return /^[^\s@]{1,12}$/.test(value);
}

/** The `userName` of a systeminformation body (upper-cased), or undefined when it names none. */
export function parseSessionUser(body: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  for (const [key, value] of Object.entries(parsed)) {
    if (key.toLowerCase() !== 'username' || typeof value !== 'string') continue;
    const user = value.trim().toUpperCase();
    return isPlausibleSapUser(user) ? user : undefined;
  }
  return undefined;
}

/**
 * Ask SAP for this session's logon user. Where the release lacks the resource, `whenAbsent` decides
 * (default: undefined). Undefined when the answer names no plausible user; any other failure
 * (401/403/5xx, network) propagates. Never cached: the answer belongs to the session, and the
 * credentials, that asked.
 */
export async function getSessionUser(
  http: AdtHttpClient,
  whenAbsent?: () => Promise<string | undefined>,
): Promise<string | undefined> {
  try {
    const resp = await http.get(
      SYSTEM_INFORMATION_PATH,
      { Accept: SYSTEM_INFORMATION_ACCEPT },
      { suppressNotFoundLog: true },
    );
    return parseSessionUser(resp.body);
  } catch (err) {
    if (err instanceof AdtApiError && ABSENT_STATUSES.has(err.statusCode)) return whenAbsent?.();
    throw err;
  }
}

/** The text encodings of the Unicode SAP code pages a ticket names. Any other code page is not read. */
const TICKET_ENCODINGS: Record<string, string> = { '4102': 'utf-16be', '4103': 'utf-16le' };
const TICKET_VERSION = 2;
const TICKET_USER_FIELD = 0x01;

/**
 * The logon user a SAP logon ticket names (upper-cased), or undefined for anything that is not
 * exactly such a ticket. Base64 with `!` for `+`; then one byte version, four characters code page,
 * and fields of one byte id, two bytes length (big-endian) and the value. The signature is not
 * checked: the ticket only tells a name, and comes from SAP over the session's own connection.
 */
export function parseTicketUser(body: string): string | undefined {
  const encoded = body.trim().replaceAll('!', '+');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return undefined;
  const ticket = Buffer.from(encoded, 'base64');
  if (ticket.length < 5 || ticket[0] !== TICKET_VERSION) return undefined;
  const encoding = TICKET_ENCODINGS[ticket.toString('latin1', 1, 5)];
  if (!encoding) return undefined;

  let user: string | undefined;
  let offset = 5;
  while (offset < ticket.length) {
    if (offset + 3 > ticket.length) return undefined;
    const id = ticket[offset];
    const start = offset + 3;
    const end = start + ticket.readUInt16BE(offset + 1);
    if (end > ticket.length) return undefined;
    if (id === TICKET_USER_FIELD) {
      if (user !== undefined) return undefined;
      try {
        user = new TextDecoder(encoding, { fatal: true }).decode(ticket.subarray(start, end)).trim().toUpperCase();
      } catch {
        return undefined;
      }
    }
    offset = end;
  }
  // \p{C}: control characters would pass the check for blanks.
  return user !== undefined && isPlausibleSapUser(user) && !/\p{C}/u.test(user) ? user : undefined;
}

/**
 * Ask SAP for this session's logon user on a release without systeminformation: from the reentrance
 * ticket it issues to the session. The ticket is a credential: it is read here and dropped — never
 * returned, logged, cached or put into an error. Undefined when the release lacks this resource too,
 * or the answer is no ticket that names a plausible user; any other failure propagates.
 */
export async function getTicketUser(http: AdtHttpClient): Promise<string | undefined> {
  try {
    const resp = await http.get(REENTRANCE_TICKET_PATH, { Accept: 'text/plain' }, { suppressNotFoundLog: true });
    return parseTicketUser(resp.body);
  } catch (err) {
    if (err instanceof AdtApiError && ABSENT_STATUSES.has(err.statusCode)) return undefined;
    throw err;
  }
}
