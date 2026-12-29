import { signal } from "@angular/core";
import { ReportRunProgress } from "@reportman/lib";

/** A quick report shows no window: it only blocks the editor. */
export const RUN_PROGRESS_DELAY_MS = 500;
/** What the window shows is seen at least this long: no flicker when the run ends just after. */
const SEEN_MS = 250;
/** The numbers move at most twice a second. */
const REPAINT_MS = 500;
/** A stage is shown when it lasts: drawing the pages is often over in milliseconds, and would flash. */
const STAGE_HOLD_MS = 250;

/**
 * The window of a running report: what `PresentacionService.mostrarProgresoInforme()` hands back.
 * It gives the signal that stops the run (`signal`), takes its progress (`update`) and is closed by
 * whoever opened it (`close`), also after a stop.
 */
export class RunProgressModal {
  /** The progress shown; undefined while there is none (or with a server that tells none). */
  readonly progress = signal<ReportRunProgress | undefined>(undefined);
  readonly visible = signal(false);
  readonly stopping = signal(false);
  /** Rejects when the run is stopped, whether or not the call it is raced with listens to `signal`. */
  readonly aborted: Promise<never>;

  private readonly controller = new AbortController();
  private readonly showTimer = setTimeout(() => this.show(), RUN_PROGRESS_DELAY_MS);
  private changedAt = 0;
  private closed = false;
  private latest?: ReportRunProgress;
  private stageAt = 0;
  private paintedAt = 0;
  private paintTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly closeWindow: () => void) {
    this.aborted = new Promise((_, reject) => this.signal.addEventListener("abort", () => reject(this.signal.reason), { once: true }));
    this.aborted.catch(() => undefined);
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** The run said how it goes: shown when its turn comes (`REPAINT_MS`, `STAGE_HOLD_MS`). */
  update(progress: ReportRunProgress): void {
    if (this.closed || this.signal.aborted) return;
    if (this.latest?.stage !== progress.stage) this.stageAt = Date.now();
    this.latest = progress;
    if (this.paintTimer === undefined) this.paint();
  }

  /** The person stops the run (the button, Escape). */
  stop(): void {
    if (this.closed || this.signal.aborted) return;
    this.stopping.set(true);
    this.changedAt = Date.now();
    this.controller.abort();
  }

  /** The run no longer matters (the designer closes, another report): stopped and closed, nothing said. */
  cancel(): void {
    this.controller.abort();
    this.hide();
  }

  async close(): Promise<void> {
    clearTimeout(this.showTimer);
    clearTimeout(this.paintTimer);
    const left = this.visible() ? this.changedAt + SEEN_MS - Date.now() : 0;
    if (left > 0) await new Promise((r) => setTimeout(r, left));
    this.hide();
  }

  private paint(): void {
    this.paintTimer = undefined;
    const shown = this.progress();
    if (!this.latest || this.latest === shown) return;
    const due = !shown ? 0 : Math.max(this.paintedAt + REPAINT_MS, shown.stage === this.latest.stage ? 0 : this.stageAt + STAGE_HOLD_MS);
    const left = due - Date.now();
    if (left > 0) {
      this.paintTimer = setTimeout(() => this.paint(), left);
      return;
    }
    this.paintedAt = Date.now();
    this.progress.set(this.latest);
  }

  private show(): void {
    this.changedAt = Date.now();
    this.visible.set(true);
  }

  private hide(): void {
    clearTimeout(this.showTimer);
    clearTimeout(this.paintTimer);
    if (this.closed) return;
    this.closed = true;
    this.closeWindow();
  }
}
