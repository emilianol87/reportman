import { afterEach, describe, expect, it, vi } from "vitest";
import { ExecuteReportRequest, IReportService, ReportService } from "@reportman/lib";

/** What a caller may ask of a run (ExecuteReportOptions), and who does not know about it. */
describe("ReportService runs a report", () => {
  const request = Object.assign(new ExecuteReportRequest(), { reportName: "A/b.rep" });
  afterEach(() => vi.unstubAllGlobals());

  it("passes the signal to the fetcher, and to the fetch of the platform", async () => {
    const signal = new AbortController().signal;
    const post = vi.fn(async () => ({ noData: true }));
    expect((await new ReportService(post).getExecuteReportResponse(request, "u", { signal })).noData).toBe(true);
    expect(post).toHaveBeenCalledWith("u/ExecuteReport", request, signal);

    const fetched = vi.fn(async (_url: string, _init: object) => ({ ok: true, status: 200, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetched);
    await new ReportService().getExecuteReportResponse(request, "u", { signal });
    expect(fetched.mock.calls[0]![1]).toHaveProperty("signal", signal);
    await new ReportService().getExecuteReportResponse(request, "u");
    expect(fetched.mock.calls[1]![1]).not.toHaveProperty("signal");
  });

  it("a service and a fetcher written before the options still fit", async () => {
    const older: IReportService = {
      getReadReportResponse: async () => ({}),
      getWriteReportResponse: async () => ({}),
      getExecuteReportResponse: async (_request: ExecuteReportRequest, url: string) => ({ errorMessage: url }),
    };
    expect((await older.getExecuteReportResponse(request, "u", { onProgress: () => undefined })).errorMessage).toBe("u");
    const service = new ReportService(async (url: string, _body: unknown) => ({ errorMessage: url }));
    expect((await service.getExecuteReportResponse(request, "u")).errorMessage).toBe("u/ExecuteReport");
  });
});
