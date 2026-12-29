// A query stopped by the signal of its command (the attention of SqlCommand.Cancel): the server stops it
// and the command fails with the reason of the signal, not with the rows that had come.

import { describe, expect, it } from 'vitest';
import type { DataConnection, QueryCommand } from '@reportman/engine';
import { mssql } from '../src/index.js';
import { connectionString, isReachable, request } from './database.ts';

const available = await isReachable();

const open = async (): Promise<DataConnection> => mssql({ connectionString: connectionString() })(request());
const command = (sql: string, signal?: AbortSignal): QueryCommand => ({ sql, parameters: [], dataset: 'D', signal });

describe.skipIf(!available)('a cancelled query', () => {
  it.each([
    ['before its first row', "WAITFOR DELAY '00:00:20'; SELECT 1 AS N"],
    ['with rows already read', 'SELECT A.name FROM sys.all_columns A CROSS JOIN sys.all_columns B'],
  ])('stops in the server %s', async (_when, sql) => {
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
    expect((await c.query(command('SELECT 1 AS N'))).rows).toEqual([[1]]);
    await c.close(true);
  });
});
