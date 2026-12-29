// A query stopped by the signal of its command (KILL QUERY from another connection, as MySqlCommand.Cancel):
// the server stops it and the command fails with the reason of the signal, also when the server ends it
// without an error (SLEEP gives 1 when it is interrupted).

import { describe, expect, it } from 'vitest';
import type { ConnectionRequest, DataConnection, QueryCommand } from '@reportman/engine';
import { mysql } from '@reportman/driver-mysql';
import { connectionString, isReachable } from './database.js';

const reachable = await isReachable();

const open = async (): Promise<DataConnection> => mysql(connectionString())({ isolationLevel: 'ReadCommitted' } as ConnectionRequest);
const command = (sql: string, signal?: AbortSignal): QueryCommand => ({ sql, parameters: [], dataset: 'D', signal });

describe.skipIf(!reachable)('a cancelled query', () => {
  it.each([
    ['that ends without an error', 'SELECT SLEEP(20) AS N'],
    ['that fails', 'SELECT COUNT(*) AS N FROM information_schema.COLUMNS A, information_schema.COLUMNS B, information_schema.COLUMNS C'],
  ])('stops in the server, one %s', async (_how, sql) => {
    const c = await open();
    const controller = new AbortController();
    const reason = new Error('the user pressed Stop');
    let asked = 0;
    setTimeout(() => {
      asked = Date.now();
      controller.abort(reason);
    }, 400);
    await expect(c.query(command(sql, controller.signal))).rejects.toBe(reason);
    expect(Date.now() - asked).toBeLessThan(1500);
    // The connection was not given up: it goes on in the same transaction
    expect(Number((await c.query(command('SELECT 1 AS N'))).rows[0]![0])).toBe(1);
    await c.close(true);
  });
});
