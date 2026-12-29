// The progress of a run (its stage, dataset, record and page) and its cancellation, in each stage: the
// record goes up one by one up to the count, whatever the groups and the child subreports do; the total of
// pages is said only when every page was calculated before; and a cancelled run fails with the reason of
// its signal and leaves its connections closed.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseInfo, DataInfo, DriverType, Report, Section, SectionType, SubReport } from '@reportman/lib';
import { PdfDevice } from '@reportman/pdf';
import {
  prepareReport,
  type DataConnection,
  type DataHost,
  type DataValue,
  type PrepareReportOptions,
  type QueryCommand,
  type QueryResult,
  type ReportRunProgress,
} from '@reportman/engine';
import { addExpression, addLabel, addSubReport, detailOf, newReport } from './build-report.js';

type Rows = Record<string, DataValue[][]>;

const COLUMNS = [
  { name: 'ID', type: 'Int32' as const },
  { name: 'GRUPO', type: 'Int32' as const },
];

/** ID and GRUPO of `count` rows, `size` rows in each group. */
const rows = (count: number, size = 10): DataValue[][] => Array.from({ length: count }, (_, i) => [i + 1, Math.floor(i / size)]);

/** A host whose datasets are rows in memory, that counts its open connections. */
function memoryHost(data: Rows, query?: (command: QueryCommand) => QueryResult | Promise<QueryResult>): DataHost & { open: number; commits: boolean[] } {
  const host = {
    open: 0,
    commits: [] as boolean[],
    connect(): DataConnection {
      host.open++;
      return {
        query: query ?? ((command) => ({ columns: COLUMNS, rows: data[command.dataset]! })),
        close: (commit) => {
          host.open--;
          host.commits.push(commit);
        },
      };
    },
  };
  return host;
}

function addDataset(report: Report, alias: string, dataSource = ''): DataInfo {
  if (report.databaseInfo.length === 0) {
    const db = new DatabaseInfo();
    db.alias = 'DB';
    db.name = 'TRPDATABASEINFOITEM1';
    db.driver = DriverType.DotNet2;
    report.databaseInfo.push(db);
  }
  const d = new DataInfo();
  d.alias = alias;
  d.name = 'TRPDATAINFOITEM' + String(report.dataInfo.length + 1);
  d.databaseAlias = 'DB';
  d.sql = 'SELECT * FROM ' + alias;
  d.dataSource = dataSource;
  report.dataInfo.push(d);
  return d;
}

/** The subreport prints the rows of a dataset, a line each. */
function printsRows(report: Report, sub: SubReport, alias: string): void {
  sub.alias = alias;
  const detail = detailOf(report, sub);
  detail.height = 300;
  addExpression(detail, alias + '.ID', { width: 2000, height: 300 });
}

/** A group on GRUPO, with its header and its footer. */
function addGroup(sub: SubReport, alias: string): void {
  const section = (type: SectionType, name: string): Section => {
    const s = new Section();
    s.name = name + sub.name;
    s.sectionType = type;
    s.subReportName = sub.name;
    s.groupName = 'G';
    s.changeExpression = alias + '.GRUPO';
    s.height = 300;
    addLabel(s, name, { width: 2000, height: 300 });
    return s;
  };
  sub.sections.unshift(section(SectionType.GroupHeader, 'HEADER'));
  sub.sections.push(section(SectionType.GroupFooter, 'FOOTER'));
}

/** A report of one subreport over ARTIC. */
function listing(options: { group?: boolean; twoPass?: boolean } = {}): Report {
  const report = newReport();
  addDataset(report, 'ARTIC');
  printsRows(report, report.subReports[0]!, 'ARTIC');
  if (options.group === true) addGroup(report.subReports[0]!, 'ARTIC');
  report.twoPass = options.twoPass === true;
  return report;
}

/** Each look at the clock finds it later: every notice the run could give is given. */
function hastyClock(step = 1000): void {
  let time = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => (time += step));
}

afterEach(() => {
  vi.restoreAllMocks();
});

/** Runs a report and gives what it said. */
async function told(report: Report, data: Rows, options: Partial<PrepareReportOptions> = {}): Promise<ReportRunProgress[]> {
  const said: ReportRunProgress[] = [];
  const run = await prepareReport(report, { device: new PdfDevice(), data: memoryHost(data), onRunProgress: (p) => said.push(p), ...options });
  await run.execute();
  return said;
}

/** The records said of a dataset, each one once. */
function records(said: ReportRunProgress[], dataset: string): number[] {
  const list = said.filter((p) => p.stage === 'Processing' && p.dataset === dataset).map((p) => p.record!);
  for (let i = 1; i < list.length; i++) expect(list[i]!).toBeGreaterThanOrEqual(list[i - 1]!);
  return [...new Set(list)];
}

const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

describe('the progress of a run', () => {
  it('counts each record once with groups, without going back, up to the count', async () => {
    hastyClock();
    const said = await told(listing({ group: true }), { ARTIC: rows(173) });
    expect(said[0]).toEqual({ stage: 'Opening', dataset: 'ARTIC' });
    const processing = said.filter((p) => p.stage === 'Processing');
    expect(records(said, 'ARTIC')).toEqual(upTo(173));
    expect(new Set(processing.map((p) => p.recordCount))).toEqual(new Set([173]));
    // The pages calculated so far, and never how many there will be
    expect(processing.at(-1)!.page).toBeGreaterThan(2);
    expect(said.some((p) => 'pageCount' in p)).toBe(false);
    expect(said.at(-1)).toEqual(processing.at(-1));
  });

  it('stays in the dataset of the main subreport while its child subreports print', async () => {
    hastyClock();
    const report = listing();
    addDataset(report, 'LINEAS', 'ARTIC');
    const child = addSubReport(report);
    printsRows(report, child, 'LINEAS');
    detailOf(report).childSubReportName = child.name;
    const said = await told(report, { ARTIC: rows(20), LINEAS: rows(7) });
    expect(new Set(said.filter((p) => p.stage === 'Processing').map((p) => p.dataset))).toEqual(new Set(['ARTIC']));
    expect(records(said, 'ARTIC')).toEqual(upTo(20));
    // Both open before anything prints; the detail that opens again for each row says nothing
    const last = said.findLastIndex((p) => p.stage === 'Opening');
    expect(said.slice(0, last + 1).every((p) => p.stage === 'Opening')).toBe(true);
    expect(new Set(said.slice(0, last + 1).map((p) => p.dataset))).toEqual(new Set(['ARTIC', 'LINEAS']));
  });

  it('starts again with each main subreport', async () => {
    hastyClock();
    const report = listing();
    addDataset(report, 'CLIENTES');
    printsRows(report, addSubReport(report), 'CLIENTES');
    const said = await told(report, { ARTIC: rows(30), CLIENTES: rows(12) });
    expect(records(said, 'ARTIC')).toEqual(upTo(30));
    expect(records(said, 'CLIENTES')).toEqual(upTo(12));
    const names = said.filter((p) => p.stage === 'Processing').map((p) => p.dataset);
    expect(names.lastIndexOf('ARTIC')).toBeLessThan(names.indexOf('CLIENTES'));
    expect(said.at(-1)).toMatchObject({ dataset: 'CLIENTES', record: 12, recordCount: 12 });
  });

  it('says the rows of the datasets of a union while they are put together', async () => {
    hastyClock();
    const report = listing();
    addDataset(report, 'MAS');
    const memory = new DatabaseInfo();
    memory.alias = 'MEMORY';
    memory.name = 'TRPDATABASEINFOITEM2';
    memory.driver = DriverType.Mybase;
    report.databaseInfo.push(memory);
    const all = addDataset(report, 'TODO');
    all.databaseAlias = 'MEMORY';
    all.dataUnions = ['ARTIC', 'MAS'];
    printsRows(report, report.subReports[0]!, 'TODO');
    const said = await told(report, { ARTIC: rows(5), MAS: rows(4) });
    const reading = said.filter((p) => p.stage === 'Reading');
    expect(reading.map((p) => [p.dataset, p.record, p.recordCount])).toEqual([
      ...upTo(5).map((n) => ['ARTIC', n, 5]),
      ...upTo(4).map((n) => ['MAS', n, 4]),
    ]);
    expect(records(said, 'TODO')).toEqual(upTo(9));
  });

  it('says it when the stage or the dataset changes and, meanwhile, at most every half second', async () => {
    const said = await told(listing({ group: true }), { ARTIC: rows(400) });
    // A quick report: it opens, it begins and it ends
    expect(said.length).toBeLessThan(6);
    expect(said[0]!.stage).toBe('Opening');
    expect(said.at(-1)).toMatchObject({ stage: 'Processing', record: 400, recordCount: 400 });
  });

  it('leaves out what it does not know: a subreport without a dataset', async () => {
    hastyClock();
    const report = newReport();
    addLabel(detailOf(report), 'Hello', { width: 2000, height: 300 });
    const said = await told(report, {});
    expect(said.length).toBeGreaterThan(0);
    for (const p of said) expect(Object.keys(p).every((k) => k === 'stage' || k === 'page')).toBe(true);
  });

  it('goes on when who listens fails', async () => {
    const run = await prepareReport(listing(), {
      device: new PdfDevice(),
      data: memoryHost({ ARTIC: rows(50) }),
      onRunProgress: ((p: ReportRunProgress) => (p.stage === 'Opening' ? Promise.reject(new Error('later')) : Promise.reject(new Error('later too')))) as never,
    });
    expect((await run.execute()).pages.currentCount).toBeGreaterThan(0);
    const other = await prepareReport(listing(), {
      device: new PdfDevice(),
      data: memoryHost({ ARTIC: rows(50) }),
      onRunProgress: () => {
        throw new Error('now');
      },
    });
    expect((await other.execute()).pages.currentCount).toBeGreaterThan(0);
  });

  it('lays out the same pages with somebody listening', async () => {
    const pages = async (options: Partial<PrepareReportOptions>): Promise<unknown> => {
      const run = await prepareReport(listing({ group: true }), { device: new PdfDevice(), data: memoryHost({ ARTIC: rows(300) }), ...options });
      const meta = await run.execute();
      return Array.from({ length: meta.pages.currentCount }, (_, i) => meta.pages.get(i).objects.map((o) => meta.pages.get(i).getText(o as never)));
    };
    const plain = await pages({});
    hastyClock();
    expect(await pages({ onRunProgress: () => undefined, signal: new AbortController().signal })).toEqual(plain);
  });

  it('calls onProgress after every half second, also when a step takes more than one', async () => {
    // 1200 ms between two looks: their milliseconds alone (200) never got to the half second
    hastyClock(1200);
    const calls: number[] = [];
    const run = await prepareReport(listing(), {
      device: new PdfDevice(),
      data: memoryHost({ ARTIC: rows(40) }),
      onProgress: (n) => void calls.push(n),
    });
    await run.execute();
    expect(new Set(calls).size).toBeGreaterThan(38);
  });
});

describe('the cancellation of a run', () => {
  const reason = new Error('the user pressed Stop');

  it('stops the query that is running, with the signal its command carries', async () => {
    const controller = new AbortController();
    let stopped = 0;
    const host = memoryHost({}, (command) => {
      return new Promise((_resolve, reject) => {
        command.signal!.addEventListener('abort', () => {
          stopped++;
          reject(new Error('operation was cancelled'));
        });
        setTimeout(() => controller.abort(reason), 20);
      });
    });
    const run = await prepareReport(listing(), { device: new PdfDevice(), data: host, signal: controller.signal });
    await expect(run.execute()).rejects.toBe(reason);
    expect(stopped).toBe(1);
    expect(host.open).toBe(0);
    // Nothing to commit of a run that did not end
    expect(host.commits).toEqual([false]);
  });

  it('is a cancelled run also when the stopped query seems to have ended well', async () => {
    const controller = new AbortController();
    const host = memoryHost({}, async () => {
      controller.abort(reason);
      return { columns: COLUMNS, rows: rows(3) };
    });
    const run = await prepareReport(listing(), { device: new PdfDevice(), data: host, signal: controller.signal });
    await expect(run.execute()).rejects.toBe(reason);
    expect(host.open).toBe(0);
  });

  it('does not wait for a server that does not answer, and closes the connection that opens later', async () => {
    const controller = new AbortController();
    const closed: boolean[] = [];
    let opened: ((c: DataConnection) => void) | undefined;
    const data: DataHost = { connect: () => new Promise<DataConnection>((resolve) => (opened = resolve)) };
    const run = await prepareReport(listing(), { device: new PdfDevice(), data, signal: controller.signal });
    setTimeout(() => controller.abort(reason), 20);
    await expect(run.execute()).rejects.toBe(reason);
    opened!({ query: () => ({ columns: [], rows: [] }), close: (commit) => void closed.push(commit) });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(closed).toEqual([false]);
  });

  it('stops a report whose rows are all in memory, from a timer', async () => {
    const controller = new AbortController();
    const host = memoryHost({ ARTIC: rows(60000) });
    const run = await prepareReport(listing({ group: true }), { device: new PdfDevice(), data: host, signal: controller.signal });
    let asked = 0;
    setTimeout(() => {
      asked = Date.now();
      controller.abort(reason);
    }, 150);
    await expect(run.execute()).rejects.toBe(reason);
    expect(asked).toBeGreaterThan(0);
    expect(Date.now() - asked).toBeLessThan(1000);
    expect(host.open).toBe(0);
  });

  it.each(['Opening', 'Reading', 'Processing'] as const)('stops while %s', async (stage) => {
    hastyClock();
    const report = listing();
    if (stage === 'Reading') {
      const memory = new DatabaseInfo();
      memory.alias = 'MEMORY';
      memory.name = 'TRPDATABASEINFOITEM2';
      memory.driver = DriverType.Mybase;
      report.databaseInfo.push(memory);
      const all = addDataset(report, 'TODO');
      all.databaseAlias = 'MEMORY';
      all.dataUnions = ['ARTIC'];
    }
    const controller = new AbortController();
    const said: ReportRunProgress[] = [];
    const host = memoryHost({ ARTIC: rows(100) });
    const run = await prepareReport(report, {
      device: new PdfDevice(),
      data: host,
      signal: controller.signal,
      onRunProgress: (p) => {
        said.push(p);
        if (p.stage === stage && (stage === 'Opening' || p.record === 30)) controller.abort(reason);
      },
    });
    await expect(run.execute()).rejects.toBe(reason);
    expect(said.at(-1)!.stage).toBe(stage);
    if (stage !== 'Opening') expect(said.at(-1)!.record).toBe(30);
    expect(host.open).toBe(0);
  });

  it('closes every connection, also when one of them fails', async () => {
    const controller = new AbortController();
    const report = listing();
    const other = new DatabaseInfo();
    other.alias = 'DB2';
    other.name = 'TRPDATABASEINFOITEM2';
    other.driver = DriverType.DotNet2;
    report.databaseInfo.push(other);
    addDataset(report, 'MAS').databaseAlias = 'DB2';
    let closed = 0;
    const data: DataHost = {
      connect: () => ({
        query: (command) => {
          if (command.dataset === 'MAS') controller.abort(reason);
          return { columns: COLUMNS, rows: rows(3) };
        },
        close: () => {
          closed++;
          throw new Error('the transaction had ended');
        },
      }),
    };
    const run = await prepareReport(report, { device: new PdfDevice(), data, signal: controller.signal });
    await expect(run.execute()).rejects.toBe(reason);
    expect(closed).toBe(2);
  });
});
