// ExecuteReportStream over HTTP: the preview of ExecuteReport as events. What it says while the report
// runs, that its last event is the very JSON of ExecuteReport (its errors too), that something goes every
// second, and that the report stops, its query included, when the client goes away.

import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { ReportRunProgress } from '@reportman/engine';
import { sqlite, type ConnectionFactory } from '@reportman/node';
import { createDesignerServer, nodeHandler, type DesignerServerOptions } from '@reportman/designer-server';

const clock = { now: () => new Date('2026-11-25T12:00:00Z'), offsetMinutes: () => 0 };
const CUSTOMERS = 'INFORMES/Ejemplos/customers.rep';
const cleanup: (() => unknown)[] = [];
afterAll(async () => {
  for (const f of cleanup.reverse()) await f();
});

/** A designer server listening, with the sample reports; its data goes through `connection`, or is the one of the samples. */
async function listen(options: Partial<DesignerServerOptions> = {}): Promise<{ url: string; data: string }> {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-stream-'));
  cleanup.push(() => fs.rmSync(data, { recursive: true, force: true }));
  const designer = createDesignerServer({ dataPath: data, trusted: true, fonts: false, clock, ...options });
  await designer.reports.handle({ method: 'POST', path: '/api/console/samples', query: new URLSearchParams(), headers: {} });
  const server = http.createServer(nodeHandler(designer));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/designer/`, data };
}

const post = (url: string, body: unknown, signal?: AbortSignal): Promise<Response> =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });

/** The events of an answer: what each one says. */
async function events(reply: Response): Promise<string[]> {
  const text = await reply.text();
  expect(text.endsWith('\n\n')).toBe(true);
  return text
    .slice(0, -2)
    .split('\n\n')
    .map((e) => {
      expect(e.startsWith('data: ')).toBe(true);
      expect(e).not.toContain('\n');
      return e.substring(6);
    });
}

/** The progress of the events, the last answer, and the end. */
async function read(reply: Response): Promise<{ progress: ReportRunProgress[]; answer: unknown }> {
  const list = await events(reply);
  expect(list.at(-1)).toBe('[DONE]');
  const said = list.slice(0, -2).map((e) => JSON.parse(e) as { progress: ReportRunProgress });
  for (const e of said) expect(Object.keys(e)).toEqual(['progress']);
  return { progress: said.map((e) => e.progress), answer: JSON.parse(list.at(-2)!) };
}

/** A connection whose queries wait `ms` before the samples answer; it says which it stopped and closed. */
function slowSamples(database: () => string, ms: number): { factory: ConnectionFactory; stopped: string[]; closed: () => number } {
  const stopped: string[] = [];
  let closed = 0;
  return {
    stopped,
    closed: () => closed,
    factory: async (request) => {
      const inner = await sqlite(database())(request);
      return {
        query: (command) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => resolve(inner.query(command)), ms);
            command.signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              stopped.push(command.dataset);
              reject(new Error('operation was cancelled'));
            });
          }),
        close: (commit) => {
          closed++;
          return inner.close(commit);
        },
      };
    },
  };
}

describe('ExecuteReportStream', () => {
  it('ends with the answer of ExecuteReport', async () => {
    const { url } = await listen();
    const body = { reportName: CUSTOMERS };
    const reply = await post(url + 'ExecuteReportStream', body);
    expect(reply.status).toBe(200);
    expect(reply.headers.get('content-type')).toMatch(/^text\/event-stream/);
    expect(reply.headers.get('cache-control')).toBe('no-cache');
    expect(reply.headers.get('x-accel-buffering')).toBe('no');
    const { progress, answer } = await read(reply);
    expect(answer).toEqual(await (await post(url + 'ExecuteReport', body)).json());
    expect((answer as { result: { pageCount: number } }).result.pageCount).toBe(3);
    // A quick report says little: that it opens, how far it is and that it ends
    expect(progress[0]).toEqual({ stage: 'Opening' });
    expect(progress).toContainEqual({ stage: 'Opening', dataset: 'CUST' });
    expect(progress.some((p) => p.stage === 'Processing' && p.dataset === 'CUST' && p.record! > 0 && p.recordCount! >= p.record!)).toBe(true);
    expect(progress.at(-1)).toEqual({ stage: 'Finishing' });
  });

  it('gives the errors ExecuteReport gives, as its last event', async () => {
    const { url } = await listen({ authorize: (check) => check.action !== 'designer' });
    const forbidden = { report: {} };
    for (const body of [forbidden, { reportName: 'INFORMES/none.rep' }, { reportName: '../x.rep' }]) {
      const { answer } = await read(await post(url + 'ExecuteReportStream', body));
      expect(answer).toEqual(await (await post(url + 'ExecuteReport', body)).json());
      expect((answer as { errorMessage: string }).errorMessage.length).toBeGreaterThan(0);
    }
    // A body that is not JSON is a 400 in both
    for (const route of ['ExecuteReportStream', 'ExecuteReport']) expect((await fetch(url + route, { method: 'POST', body: '{' })).status).toBe(400);
  });

  it('points at the item that fails, and says when there is no data', async () => {
    const { url } = await listen();
    const open = async (): Promise<Record<string, any>> => ((await (await post(url + 'ReadReport', { operation: 0, reportName: CUSTOMERS })).json()) as { report: Record<string, any> }).report;
    const broken = await open();
    const detail = broken.subReports[0].sections.flatMap((s: { components: { className: string; expression?: string; name: string }[] }) => s.components).find((c: { className: string }) => c.className === 'TRPEXPRESSION');
    detail.expression = 'CUST.NOTHERE';
    const failed = (await read(await post(url + 'ExecuteReportStream', { report: broken }))).answer as Record<string, unknown>;
    expect(failed).toMatchObject({ noData: false, errorComponentName: detail.name, errorComponentProperty: 'Expression' });
    const empty = await open();
    empty.dataInfo[0].sql = 'SELECT * FROM (' + empty.dataInfo[0].sql + ') WHERE 1 = 0';
    empty.printOnlyIfDataAvailable = true;
    expect((await read(await post(url + 'ExecuteReportStream', { report: empty }))).answer).toMatchObject({ noData: true });
  });

  it('says something every second while a query does not answer', async () => {
    let data = '';
    const slow = slowSamples(() => path.join(data, 'ejemplos', 'samples.db'), 2600);
    const server = await listen({ connections: { SAMPLES: slow.factory } });
    data = server.data;
    const { progress, answer } = await read(await post(server.url + 'ExecuteReportStream', { reportName: CUSTOMERS }));
    expect(progress.filter((p) => p.stage === 'Opening' && p.dataset === 'CUST').length).toBeGreaterThanOrEqual(3);
    expect((answer as { result: { pageCount: number } }).result.pageCount).toBe(3);
  });

  it.each(['ExecuteReportStream', 'ExecuteReport'])('stops the report and its query when the client goes away (%s)', async (route) => {
    let data = '';
    const slow = slowSamples(() => path.join(data, 'ejemplos', 'samples.db'), 30000);
    const server = await listen({ connections: { SAMPLES: slow.factory } });
    data = server.data;
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 400);
    const asked = Date.now();
    await expect(post(server.url + route, { reportName: CUSTOMERS }, controller.signal).then((r) => r.text())).rejects.toThrow();
    await vi.waitFor(() => expect([slow.stopped, slow.closed()]).toEqual([['CUST'], 1]), { timeout: 2000 });
    expect(Date.now() - asked).toBeLessThan(2000);
  });
});
