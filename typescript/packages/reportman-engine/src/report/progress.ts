// The progress of a run for whoever waits for it (the dataset, the record and the page it is at), and
// its cancellation.
//
// With its rows in memory the engine lays a report out without waiting for anything, so the event
// loop would not run until the end: the signal that stops the run could not arrive, nor a server send
// what the run says. That is why a run somebody watches lets the event loop run now and then (turn of
// data/op.ts, when turnDue says so); a run nobody watches goes on as ever.

/** Where a run is. */
export type ReportRunStage =
  /** The query of a dataset that opens on start is running. */
  | 'Opening'
  /** The rows of the datasets of a union are being put together. */
  | 'Reading'
  /** The records are being laid out into pages. */
  | 'Processing'
  /** Every page is calculated, and they are being drawn or exported. */
  | 'Rendering'
  /** The document is being finished. */
  | 'Finishing';

/** Where a run is, for a progress window. What is not known is left out. */
export interface ReportRunProgress {
  stage: ReportRunStage;
  /**
   * The alias of the dataset: the one that opens or is read or, while the records are laid out, the
   * one of the main subreport that prints (its child subreports do not change it).
   */
  dataset?: string;
  /** The records of that dataset reached so far (1 the first); it never goes back. */
  record?: number;
  /** The records of that dataset. */
  recordCount?: number;
  /** The pages calculated so far or, while they are drawn (Rendering), the page being drawn. */
  page?: number;
  /**
   * How many pages there are. Only while Rendering: while the pages are being calculated nobody
   * knows it yet.
   */
  pageCount?: number;
}

/** Receives the progress of a run. What it throws does not stop the run. */
export type ReportRunListener = (progress: ReportRunProgress) => void;

/** The part of an AbortSignal the engine uses (it is compiled without DOM or Node types). */
export interface RunSignal {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: 'abort', listener: () => void): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

/** What a cancelled operation fails with: the reason of its signal. */
export function abortReason(signal: RunSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const e = new Error('The operation was aborted.');
  e.name = 'AbortError';
  return e;
}

/** Runs an action when a signal aborts (now, when it already has); the function given back forgets it. */
export function onAbort(signal: RunSignal | undefined, action: () => void): () => void {
  if (signal === undefined) return () => undefined;
  if (signal.aborted) {
    action();
    return () => undefined;
  }
  signal.addEventListener('abort', action);
  return () => signal.removeEventListener('abort', action);
}

/**
 * A promise that fails with the reason of the signal as soon as it aborts, without waiting for the
 * operation; what the operation gives later goes to `late`, to close it.
 */
export function abortable<T>(operation: PromiseLike<T>, signal: RunSignal, late: (value: T) => unknown): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let stopped = false;
    const forget = onAbort(signal, () => {
      stopped = true;
      reject(abortReason(signal));
    });
    operation.then(
      (value) => {
        forget();
        if (!stopped) resolve(value);
        else quietly(() => late(value));
      },
      (e: unknown) => {
        forget();
        reject(e);
      },
    );
  });
}

/** The part of the platform a cancellation needs. */
interface PlatformGlobals {
  setTimeout?: (handler: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
}

const platform = globalThis as unknown as PlatformGlobals;

/** How long a server told to stop a query may take to answer before its connection is given up, in milliseconds. */
const CANCEL_WAIT_MS = 3000;

/**
 * For the driver of a database: runs a command that the signal can stop. When it aborts, `cancel` tells
 * the server to stop the command, which then ends by itself; when that fails, or the command does not end
 * in a few seconds, `giveUp` drops the connection and the command is not waited for any more. It fails
 * with the reason of the signal, also when the command had just ended (some servers end a stopped
 * query well, with the rows it had).
 */
export async function cancellable<T>(
  signal: RunSignal | undefined,
  run: () => Promise<T>,
  cancel: () => unknown,
  giveUp: () => void,
): Promise<T> {
  if (signal === undefined) return run();
  if (signal.aborted) throw abortReason(signal);
  let timer: unknown;
  let ended = false;
  let forget = (): void => undefined;
  const dropped = new Promise<never>((_resolve, reject) => {
    const drop = (): void => {
      if (ended) return;
      ended = true;
      quietly(giveUp);
      reject(abortReason(signal));
    };
    forget = onAbort(signal, () => {
      timer = platform.setTimeout?.(drop, CANCEL_WAIT_MS);
      Promise.resolve()
        .then(cancel)
        .then(undefined, drop);
    });
  });
  const work = run();
  work.catch(() => undefined);
  try {
    return await Promise.race([work, dropped]);
  } finally {
    ended = true;
    forget();
    if (timer !== undefined) platform.clearTimeout?.(timer);
    if (signal.aborted) throw abortReason(signal);
  }
}

/** Runs something whose failure matters to nobody, a promise that fails later too. */
function quietly(action: () => unknown): void {
  try {
    const answer = action() as { then?: (ok: undefined, failed: () => void) => unknown } | null | undefined;
    if (answer !== null && typeof answer === 'object' && typeof answer.then === 'function') answer.then(undefined, () => undefined);
  } catch {
    // nobody waits for it
  }
}

/** The time between two notices of the same stage and dataset, in milliseconds. */
const NOTICE_MS = 500;
/** The longest time a watched run keeps the event loop waiting, in milliseconds. */
const TURN_MS = 50;

/** What a notice says besides its stage and its dataset. */
export type RunFigures = Omit<ReportRunProgress, 'stage' | 'dataset'>;

/** Tells who listens where a run is, and knows whether it was cancelled. */
export class RunMonitor {
  readonly signal: RunSignal | undefined;
  private readonly listener: ReportRunListener | undefined;
  private stage: ReportRunStage | undefined;
  private dataset: string | undefined;
  private lastNotice = 0;
  private lastTurn = 0;

  constructor(listener?: ReportRunListener, signal?: RunSignal) {
    this.listener = listener;
    this.signal = signal;
  }

  /** Somebody listens, or may cancel the run. */
  get watched(): boolean {
    return this.listener !== undefined || this.signal !== undefined;
  }

  get aborted(): boolean {
    return this.signal !== undefined && this.signal.aborted;
  }

  /** Fails with the reason of the signal when the run was cancelled. */
  throwIfAborted(): void {
    if (this.signal !== undefined && this.signal.aborted) throw abortReason(this.signal);
  }

  /**
   * Says where the run is: at once when the stage or the dataset is another (or with `now`), and at
   * most every half second while they are the same. The figures are only asked for when it is said.
   * True when it was said.
   */
  tell(stage: ReportRunStage, dataset: string | undefined, figures: () => RunFigures, now = false): boolean {
    const listener = this.listener;
    if (listener === undefined) return false;
    const time = Date.now();
    if (!now && stage === this.stage && dataset === this.dataset && time - this.lastNotice < NOTICE_MS) return false;
    this.stage = stage;
    this.dataset = dataset;
    this.lastNotice = time;
    const progress: ReportRunProgress = { stage };
    if (dataset !== undefined && dataset.length > 0) progress.dataset = dataset;
    const { record, recordCount, page, pageCount } = figures();
    if (record !== undefined && record > 0) progress.record = record;
    if (recordCount !== undefined && recordCount > 0) progress.recordCount = recordCount;
    if (page !== undefined && page > 0) progress.page = page;
    if (pageCount !== undefined && pageCount > 0) progress.pageCount = pageCount;
    quietly(() => listener(progress));
    return true;
  }

  /** Whether a watched run has to let the event loop run now. */
  turnDue(): boolean {
    if (!this.watched) return false;
    const time = Date.now();
    if (time - this.lastTurn < TURN_MS) return false;
    this.lastTurn = time;
    return true;
  }
}
