import { ExecuteReportResponse, ReportRunProgress, ReportRunStage } from "@reportman/lib";
import { EventStreamReader } from "./event-stream-reader";

const STAGES: readonly ReportRunStage[] = ["Opening", "Reading", "Processing", "Rendering", "Finishing"];

/** The stream was not there (or not for this call): the caller may run the report the old way. */
export class NoRunStreamError extends Error {
  constructor(
    message: string,
    /** The server does not have the route: asking again is useless. */
    readonly missing: boolean
  ) {
    super(message);
  }
}

/** The stream ended, or was cut, before it gave a result. */
export class RunInterruptedError extends Error {}

export interface ExecuteReportStreamOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  onProgress?: (progress: ReportRunProgress) => void;
}

/**
 * Runs a report with ExecuteReportStream: the frames `{progress}` go to `onProgress`, and the frame
 * with the result (the JSON ExecuteReport answers) is returned. Aborting the signal closes the
 * connection, which is how the server learns that it has to stop.
 */
export async function executeReportStream(url: string, body: unknown, options: ExecuteReportStreamOptions = {}): Promise<ExecuteReportResponse> {
  const { headers, signal, onProgress } = options;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    // No answer at all: the network, or another origin's server that does not allow the new route
    throw new NoRunStreamError(messageOf(error), false);
  }
  if (!response.ok || !response.body || !/^text\/event-stream\b/i.test(response.headers.get("content-type") ?? "")) {
    throw await refusal(response);
  }

  const reader = response.body.getReader();
  const frames = new EventStreamReader();
  let result: ExecuteReportResponse | undefined;
  const take = (texts: string[]): boolean => {
    for (const text of texts) {
      if (text === "[DONE]") return true;
      const frame = parse(text);
      if (frame === undefined) continue;
      const progress = progressOf(frame["progress"]);
      if (progress) {
        if (!signal?.aborted) onProgress?.(progress);
      } else if (frame["result"] !== undefined || frame["errorMessage"] !== undefined || frame["noData"] !== undefined) {
        result = frame as ExecuteReportResponse;
      }
    }
    return false;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        take(frames.finish());
        break;
      }
      if (take(frames.push(value))) break;
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    // Cut after the result: it is whole all the same
    if (!result) throw new RunInterruptedError(messageOf(error));
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  if (!result) throw new RunInterruptedError("The stream ended without a result");
  return result;
}

/** What to do with an answer that is not the stream. */
async function refusal(response: Response): Promise<Error> {
  const { status } = response;
  // A server without the route: 404 or 405, or the page a site answers for any address
  if (status === 404 || status === 405 || response.ok) {
    void response.body?.cancel().catch(() => undefined);
    return new NoRunStreamError("HTTP " + status, true);
  }
  const text = await response.text().catch(() => "");
  const said = parse(text)?.["error"];
  const message = typeof said === "string" && said ? said : "HTTP " + status;
  // Refused for its session: the host may put it with an interceptor, which only the old call goes through
  if (status === 401 || status === 403) return new NoRunStreamError(message, false);
  return new Error(message);
}

function parse(text: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The progress of a frame, only with what it really says; undefined when it is not one. */
function progressOf(value: unknown): ReportRunProgress | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const said = value as Record<string, unknown>;
  const stage = STAGES.find((s) => s === said["stage"]);
  if (!stage) return undefined;
  const progress: ReportRunProgress = { stage };
  if (typeof said["dataset"] === "string" && said["dataset"]) progress.dataset = said["dataset"];
  for (const key of ["record", "recordCount", "page", "pageCount"] as const) {
    const n = said[key];
    if (typeof n === "number" && Number.isFinite(n) && n > 0) progress[key] = n;
  }
  return progress;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
