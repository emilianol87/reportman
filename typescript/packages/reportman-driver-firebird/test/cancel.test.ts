// A query stopped by the signal of its command (op_cancel): the server stops it, wherever it is, the
// command fails with the reason of the signal, and the connection is still good. It needs only a server (see
// database.ts), Firebird 2.5 or later, with any database.

import { describe, expect, it } from 'vitest';
import type { ConnectionRequest, DataConnection, QueryCommand } from '@reportman/engine';
import { firebird } from '@reportman/driver-firebird';
import { connectionString, isReachable } from './database.js';

const reachable = await isReachable();

const open = async (): Promise<DataConnection> =>
  firebird(connectionString())({ database: {} as ConnectionRequest['database'], alias: 'SAMPLES', connectionString: '', providerFactory: '', engineSqlite: false, dbParam: () => '', isolationLevel: 'ReadCommitted' });
const command = (sql: string, signal?: AbortSignal): QueryCommand => ({ sql, parameters: [], dataset: 'D', signal });

/** The statements other connections are running. */
async function running(): Promise<number> {
  const c = await open();
  try {
    return Number((await c.query(command('SELECT COUNT(*) N FROM MON$STATEMENTS WHERE MON$STATE = 1 AND MON$ATTACHMENT_ID <> CURRENT_CONNECTION'))).rows[0]![0]);
  } finally {
    await c.close(true);
  }
}

const SLOW: [string, string][] = [
  ['before its first row', 'SELECT COUNT(*) N FROM RDB$FIELDS A, RDB$FIELDS B, RDB$FIELDS C, RDB$FIELDS D, RDB$FIELDS E'],
  [
    'between two rows',
    'EXECUTE BLOCK RETURNS (N INTEGER) AS DECLARE I INTEGER; BEGIN N = 0; WHILE (N < 5000) DO BEGIN ' +
      'I = 0; WHILE (I < 300000) DO I = I + 1; N = N + 1; SUSPEND; END END',
  ],
];

describe.skipIf(!reachable)('a cancelled query', () => {
  it.each(SLOW)('stops in the server %s', async (_when, sql) => {
    const c = await open();
    const controller = new AbortController();
    const reason = new Error('the user pressed Stop');
    let asked = 0;
    let before = 0;
    const stop = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      before = await running();
      asked = Date.now();
      controller.abort(reason);
    })();
    await expect(c.query(command(sql, controller.signal))).rejects.toBe(reason);
    await stop;
    expect(Date.now() - asked).toBeLessThan(1500);
    expect(before).toBeGreaterThan(0);
    expect(await running()).toBe(before - 1);
    // The connection was not given up: it goes on in the same transaction
    expect((await c.query(command('SELECT 1 AS N FROM RDB$DATABASE'))).rows).toEqual([[1]]);
    await c.close(true);
  });

  it('does not start with a signal that is already aborted, nor minds one that never is', async () => {
    const c = await open();
    const reason = new Error('before');
    await expect(c.query(command('SELECT 1 AS N FROM RDB$DATABASE', AbortSignal.abort(reason)))).rejects.toBe(reason);
    const controller = new AbortController();
    expect((await c.query(command('SELECT 2 AS N FROM RDB$DATABASE', controller.signal))).rows).toEqual([[2]]);
    controller.abort();
    expect((await c.query(command('SELECT 3 AS N FROM RDB$DATABASE'))).rows).toEqual([[3]]);
    await c.close(true);
  });
});
