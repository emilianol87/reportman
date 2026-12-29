/** What a report is doing while it runs. */
export type ReportRunStage = "Opening" | "Reading" | "Processing" | "Rendering" | "Finishing";

/**
 * How far a run is, as the server says it while it calculates (ExecuteReportStream). What is not
 * known is not there: a total is never guessed.
 */
export interface ReportRunProgress {
  stage: ReportRunStage;
  /** The alias of the dataset being opened, read or printed. */
  dataset?: string;
  /** The record of that dataset, from 1. */
  record?: number;
  /** Its records, when they are known before the end (datasets in memory). */
  recordCount?: number;
  page?: number;
  /** The pages, while they are drawn: known when all of them are already calculated. */
  pageCount?: number;
}

/** The part of the standard AbortSignal the calls use: this package compiles without DOM types. */
export interface RunSignal {
  readonly aborted: boolean;
  readonly reason?: any;
  addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

/** What a caller may ask of a run besides its result. Both are optional: a server may know neither. */
export interface ExecuteReportOptions {
  /** Stops the run (an AbortSignal): the promise fails and the server stops calculating. */
  signal?: RunSignal;
  /** Called as the run goes on; a service or a server without progress never calls it. */
  onProgress?: (progress: ReportRunProgress) => void;
}
