import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { HttpErrorResponse, HttpInterceptorFn, provideHttpClient, withInterceptors } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { ExecuteReportRequest, IReportService, ReportRunProgress } from "@reportman/lib";
import { DESIGNER_HOST } from "../server/designer-host";
import { NgxReportmanLibService, REPORT_SERVICE_PARAMS } from "./ngx-reportman-lib.service";
import { TranslationService } from "./translator.service";

/** The preview's call: the stream with its progress, and the servers that do not have it. */
describe("running a report", () => {
  const URL_ = "/api/designer";
  const session: HttpInterceptorFn = (request, next) => next(request.clone({ setHeaders: { "X-Company": "12" } }));
  let calls: { url: string; init: RequestInit }[];
  let answer: (url: string, init: RequestInit) => Promise<Response>;
  let service: NgxReportmanLibService;
  let http: HttpTestingController;
  let url: string;

  const sse = (...frames: string[]) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const f of frames) controller.enqueue(new TextEncoder().encode("data: " + f + "\n\n"));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
  };
  const request = () => Object.assign(new ExecuteReportRequest(), { reportName: "A/b.rep" });
  const run = (options: { signal?: AbortSignal; onProgress?: (p: ReportRunProgress) => void } = { onProgress: () => undefined }) =>
    service.getExecuteReportResponse(request(), undefined, options);

  beforeEach(async () => {
    calls = [];
    url = URL_;
    answer = async () => new Response("", { status: 500 });
    vi.stubGlobal("fetch", (u: string, init: RequestInit) => {
      calls.push({ url: u, init });
      return answer(u, init);
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withInterceptors([session])),
        provideHttpClientTesting(),
        { provide: REPORT_SERVICE_PARAMS, useValue: { getApiUrl: () => url, getProperties: () => [{ name: "p", value: "1" }] } },
        { provide: DESIGNER_HOST, useValue: { aiInstallId: () => "", getToken: async () => "abc" } },
      ],
    });
    await TestBed.inject(TranslationService).setLang("es");
    service = TestBed.inject(NgxReportmanLibService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
  });

  /** Answers the old call when it comes, and says whether it carried what the interceptor adds. */
  const answerOld = async (body: object | HttpErrorResponse, base = URL_): Promise<string | null> => {
    const call = await vi.waitFor(() => http.expectOne(base + "/ExecuteReport"));
    if (body instanceof HttpErrorResponse) call.flush(body.error, { status: body.status, statusText: "x" });
    else call.flush(body);
    return call.request.headers.get("X-Company");
  };

  it("gives the progress and the result, with the host's session", async () => {
    const told: ReportRunProgress[] = [];
    answer = async () =>
      sse(
        '{"progress":{"stage":"Opening","dataset":"ARTIC"}}',
        '{"progress":{"stage":"Processing","dataset":"ARTIC","record":3200,"recordCount":null,"page":41,"pageCount":0}}',
        '{"progress":{"stage":"SomethingNew"}}',
        "not json",
        '{"result":{"base64Pdf":"JVBERg==","pageCount":2},"noData":false}',
        "[DONE]"
      );
    const response = await run({ onProgress: (p) => told.push(p) });
    expect(response.result!.pageCount).toBe(2);
    expect(told).toEqual([
      { stage: "Opening", dataset: "ARTIC" },
      { stage: "Processing", dataset: "ARTIC", record: 3200, page: 41 },
    ]);
    expect(calls[0]!.url).toBe(URL_ + "/ExecuteReportStream");
    expect((calls[0]!.init.headers as Record<string, string>)["Authorization"]).toBe("Bearer abc");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ reportName: "A/b.rep", properties: [{ name: "p", value: "1" }] });
  });

  it("gives the errors of the report as ExecuteReport does", async () => {
    answer = async () => sse('{"noData":false,"errorMessage":"Bad","errorComponentName":"TRPEXPRESSION1","errorComponentProperty":"EXPRESSION"}', "[DONE]");
    expect(await run()).toMatchObject({ errorMessage: "Bad", errorComponentName: "TRPEXPRESSION1", errorComponentProperty: "EXPRESSION" });
    answer = async () => sse('{"noData":true,"errorMessage":"No data"}', "[DONE]");
    expect((await run()).noData).toBe(true);
  });

  it("without options it is the call of always", async () => {
    const running = service.getExecuteReportResponse(request());
    expect(await answerOld({ noData: true })).toBe("12");
    expect((await running).noData).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it.each([404, 405])("a server without the route (%i) runs it as always, and is not asked again", async (status) => {
    answer = async () => new Response("", { status });
    let running = run();
    expect(await answerOld({ noData: false, result: { pageCount: 1 } })).toBe("12");
    expect((await running).result!.pageCount).toBe(1);
    running = run();
    await answerOld({ noData: true });
    await running;
    expect(calls).toHaveLength(1);
    // Another server (another company in its address) is another matter
    url = "/api/other/designer";
    answer = async () => sse('{"noData":true}', "[DONE]");
    expect((await run()).noData).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("a site that answers its page for any address has no route either", async () => {
    answer = async () => new Response("<html></html>", { status: 200, headers: { "Content-Type": "text/html" } });
    const running = run();
    await answerOld({ noData: true });
    expect((await running).noData).toBe(true);
  });

  it("refused for the session, it goes through the host's interceptors", async () => {
    answer = async () => new Response('{"error":"LoginRequired"}', { status: 401 });
    // The session really ended: the host learns it as always, and the stream is tried again next time
    let running = run();
    running.catch(() => undefined);
    await answerOld(new HttpErrorResponse({ status: 401, error: { code: "LoginRequired" } }));
    await expect(running).rejects.toBeInstanceOf(HttpErrorResponse);
    // Only the interceptor puts the session: it works there, and goes there from now on
    running = run();
    await answerOld({ noData: true });
    await running;
    expect(calls).toHaveLength(2);
    running = run();
    await answerOld({ noData: true });
    await running;
    expect(calls).toHaveLength(2);
  });

  it("says that the server cut the run", async () => {
    answer = async () => sse('{"progress":{"stage":"Opening"}}');
    await expect(run()).rejects.toThrow("El servidor cortó el cálculo");
    answer = async () => {
      const body = new ReadableStream<Uint8Array>({ pull: (c) => c.error(new TypeError("network error")) });
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    };
    await expect(run()).rejects.toThrow("El servidor cortó el cálculo");
  });

  it("says the server's own error", async () => {
    answer = async () => new Response('{"error":"Broken"}', { status: 500 });
    await expect(run()).rejects.toThrow("Broken");
  });

  it("stopped, the connection closes and nothing else is asked", async () => {
    const stop = new AbortController();
    let cancelled = false;
    answer = async (_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"progress":{"stage":"Opening"}}\n\n'));
          init.signal!.addEventListener("abort", () => {
            cancelled = true;
            controller.error(init.signal!.reason);
          });
        },
      });
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    };
    await expect(run({ signal: stop.signal, onProgress: () => stop.abort() })).rejects.toHaveProperty("name", "AbortError");
    expect(cancelled).toBe(true);
    // Before it answers: no fallback either
    const early = new AbortController();
    answer = (_url, init) =>
      new Promise((_, reject) => {
        const signal = init.signal!;
        if (signal.aborted) reject(signal.reason);
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    const running = run({ signal: early.signal });
    running.catch(() => undefined);
    early.abort();
    await expect(running).rejects.toHaveProperty("name", "AbortError");
  });

  it("stopped with an old server, its call is cancelled", async () => {
    const stop = new AbortController();
    answer = async () => new Response("", { status: 404 });
    const running = run({ signal: stop.signal });
    running.catch(() => undefined);
    const call = await vi.waitFor(() => http.expectOne(URL_ + "/ExecuteReport"));
    stop.abort();
    await expect(running).rejects.toHaveProperty("name", "AbortError");
    expect(call.cancelled).toBe(true);
  });

  it("a service of the host's own gets the options and nobody goes round it", async () => {
    const own = { getExecuteReportResponse: vi.fn(async () => ({ noData: true })) };
    service.reportService = own as unknown as IReportService;
    const options = { onProgress: () => undefined };
    await run(options);
    expect(own.getExecuteReportResponse).toHaveBeenCalledWith(expect.anything(), URL_, options);
    expect(calls).toHaveLength(0);
  });
});
