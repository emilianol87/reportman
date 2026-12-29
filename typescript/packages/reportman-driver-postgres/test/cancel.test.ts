// A query stopped by the signal of its command (pg_cancel_backend from another connection): the server
// stops it and the command fails with the reason of the signal.

import { describe, expect, it } from 'vitest';
import type { ConnectionRequest, DataConnection, QueryCommand } from '@reportman/engine';
import { postgres } from '../src/index.js';
import { serverAvailable, testConfig } from './fixture.ts';

const available = await serverAvailable();

const open = async (): Promise<DataConnection> => postgres({ ...testConfig() })({ isolationLevel: 'ReadCommitted' } as ConnectionRequest);
const command = (sql: string, signal?: AbortSignal): QueryCommand => ({ sql, parameters: [], dataset: 'D', signal });

describe.skipIf(!available)('a cancelled query', () => {
  it.each([
    ['before its first row', "SELECT pg_sleep(20)::text || 'cancel-test' AS n"],
    ['between two rows', "SELECT n, pg_sleep(0.05)::text || 'cancel-test' AS s FROM generate_series(1, 1000) n"],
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
    await c.close(false);
    const other = await open();
    const left = await other.query(command("SELECT count(*)::int AS n FROM pg_stat_activity WHERE state = 'active' AND query LIKE '%cancel-test%' AND pid <> pg_backend_pid()"));
    expect(left.rows).toEqual([[0]]);
    await other.close(true);
  });
});
