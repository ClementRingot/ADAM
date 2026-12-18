/**
 * A synthetic SAP logon ticket. The layout was read from one reentrance ticket of a SAP_BASIS 7.50
 * system (docs/adt-debugger-protocol.md, "Who is debugged"); the values and the signature are made up.
 */

export type TicketField = [id: number, value: Buffer];

/** A field value in UTF-16LE, padded with blanks as SAP pads it. */
export const utf16 = (value: string, length = value.length): Buffer => Buffer.from(value.padEnd(length), 'utf16le');

export function encodeTicket(fields: TicketField[], { version = 2, codePage = '4103' } = {}): string {
  const parts = fields.map(([id, value]) => {
    const head = Buffer.alloc(3);
    head.writeUInt8(id, 0);
    head.writeUInt16BE(value.length, 1);
    return Buffer.concat([head, value]);
  });
  return Buffer.concat([Buffer.from([version]), Buffer.from(codePage, 'latin1'), ...parts])
    .toString('base64')
    .replaceAll('+', '!');
}

/** A whole ticket for `user`: client, system id, and a signature whose Base64 needs the `!` alphabet. */
export function ticketFor(user: string): string {
  return encodeTicket([
    [0x01, utf16(user, 12)],
    [0x02, utf16('001')],
    [0x03, utf16('A4H', 8)],
    [0xff, Buffer.alloc(321, 0xfb)],
  ]);
}
