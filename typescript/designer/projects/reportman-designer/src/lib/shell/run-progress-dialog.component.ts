import { Component, ElementRef, computed, effect, inject, linkedSignal, viewChild } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { MAT_DIALOG_DATA, MatDialogRef } from "@angular/material/dialog";
import { MatProgressBarModule } from "@angular/material/progress-bar";
import { MatProgressSpinnerModule } from "@angular/material/progress-spinner";
import { TranslationService } from "../services/translator.service";
import { RunProgressModal } from "./run-progress.modal";
import { runProgressText } from "./run-progress-text";

/**
 * A running report: what it is doing, a bar and the button that stops it (Escape too). Empty and
 * transparent at first (see `RUN_PROGRESS_DELAY_MS`). With a server that tells no progress it shows
 * the wheel of the other waits, and the button.
 */
@Component({
  selector: "rp-run-progress-dialog",
  imports: [MatButtonModule, MatProgressBarModule, MatProgressSpinnerModule],
  template: `
    @if (run.visible()) {
      <div class="rp-run">
        @if (run.progress()) {
          <p class="rp-run-text">{{ said().text }}</p>
          <mat-progress-bar [mode]="said().percent === null ? 'indeterminate' : 'determinate'" [value]="said().percent ?? 0" [attr.aria-label]="said().text"></mat-progress-bar>
          <p class="rp-run-detail">{{ said().detail }}</p>
        } @else {
          <mat-spinner diameter="40" [attr.aria-label]="said().text"></mat-spinner>
          <p class="rp-run-text rp-run-center">{{ said().text }}</p>
        }
        <div class="rp-run-actions">
          <button #stop mat-stroked-button type="button" [disabled]="run.stopping()" (click)="run.stop()">
            {{ t.t(run.stopping() ? "RunProgress_Stopping" : "RunProgress_Stop") }}
          </button>
        </div>
        <span class="rp-run-status" role="status">{{ announced() }}</span>
      </div>
    }
  `,
  styles: [
    `
      .rp-run { display: flex; flex-direction: column; padding: 20px 20px 16px; font-family: var(--rpd-font, inherit); font-size: 13px; line-height: 1.4; color: var(--rpd-text, inherit); }
      .rp-run mat-spinner { align-self: center; margin-bottom: 12px; }
      .rp-run-text { margin: 0 0 12px; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
      .rp-run-center { margin: 0; text-align: center; }
      .rp-run-detail { min-height: 1.4em; margin: 8px 0 0; font-size: 11px; color: var(--rpd-text-2, inherit); font-variant-numeric: tabular-nums; }
      .rp-run-actions { display: flex; justify-content: flex-end; margin-top: 12px; }
      .rp-run-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    `,
  ],
})
export class RunProgressDialogComponent {
  protected readonly run = inject<RunProgressModal>(MAT_DIALOG_DATA);
  protected readonly t = inject(TranslationService);
  private readonly ref = inject(MatDialogRef);
  private readonly stopButton = viewChild<unknown, ElementRef<HTMLButtonElement>>("stop", { read: ElementRef });

  protected readonly said = computed(() => {
    this.t.changes();
    return runProgressText(this.run.progress(), (key, params) => this.t.t(key, params), this.t.lang());
  });
  /** What a screen reader is told: a text per stage and dataset, not every number that moves. */
  protected readonly announced = linkedSignal<string, string>({
    source: () => (this.run.progress()?.stage ?? "") + " " + (this.run.progress()?.dataset ?? ""),
    computation: () => this.said().text,
  });

  constructor() {
    effect(() => {
      if (!this.run.visible()) return;
      this.ref.addPanelClass("rp-run-progress-visible");
      this.stopButton()?.nativeElement.focus({ preventScroll: true });
    });
    this.ref.keydownEvents().subscribe((event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      this.run.stop();
    });
  }
}
