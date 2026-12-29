import { ApplicationRef, provideZonelessChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { MATERIAL_ANIMATIONS } from "@angular/material/core";
import { ExecuteReportOptions, ReportRunProgress, designerLanguages } from "@reportman/lib";
import { ReportEditorComponent } from "../report-editor/report-editor.component";
import { TranslationService } from "../services/translator.service";
import { PresentacionService } from "./presentacion.service";
import { RunProgressModal } from "./run-progress.modal";
import { runProgressText } from "./run-progress-text";

let translator: TranslationService;
const words = (progress?: ReportRunProgress) => runProgressText(progress, (key, params) => translator.t(key, params), translator.lang());

beforeEach(async () => {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), { provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } }] });
  translator = TestBed.inject(TranslationService);
  await translator.setLang("es");
});

describe("the words of a running report", () => {
  it("says each stage in Spanish", () => {
    expect(words()).toEqual({ text: "Calculando el informe…", detail: "", percent: null });
    expect(words({ stage: "Opening", dataset: "ARTIC" }).text).toBe("Abriendo ARTIC…");
    expect(words({ stage: "Opening" }).text).toBe("Abriendo los datos…");
    expect(words({ stage: "Reading", dataset: "ARTIC", record: 12400 }).text).toBe("Leyendo ARTIC: 12.400 registros");
    expect(words({ stage: "Reading", dataset: "ARTIC", record: 1 }).text).toBe("Leyendo ARTIC…");
    expect(words({ stage: "Finishing" }).text).toBe("Terminando el documento…");
  });

  it("says the record, with its total only when it is known, and the page without one", () => {
    expect(words({ stage: "Processing", dataset: "ARTIC", record: 3200, page: 12 })).toEqual({ text: "Procesando registro 3.200 de ARTIC", detail: "Página 12", percent: null });
    expect(words({ stage: "Processing", dataset: "ARTIC", record: 3100, recordCount: 12400, page: 41, pageCount: 87 })).toEqual({
      text: "Procesando registro 3.100 de 12.400 de ARTIC",
      detail: "Página 41",
      percent: 25,
    });
    // Totals that say nothing are left out
    for (const recordCount of [0, 5]) expect(words({ stage: "Processing", dataset: "ARTIC", record: 10, recordCount }).text).toBe("Procesando registro 10 de ARTIC");
    expect(words({ stage: "Processing", page: 3 })).toEqual({ text: "Calculando el informe…", detail: "Página 3", percent: null });
  });

  it("says that it draws the pages, which are all known then", () => {
    expect(words({ stage: "Rendering", page: 12, pageCount: 48 })).toEqual({ text: "Dibujando página 12 de 48", detail: "", percent: 25 });
    expect(words({ stage: "Rendering", page: 12 })).toEqual({ text: "Dibujando página 12", detail: "", percent: null });
  });

  it("has every text in the eight languages, with its numbers in theirs", async () => {
    const stages: ReportRunProgress[] = [
      { stage: "Opening", dataset: "ARTIC" },
      { stage: "Opening" },
      { stage: "Reading", dataset: "ARTIC" },
      { stage: "Reading", dataset: "ARTIC", record: 12400 },
      { stage: "Processing", dataset: "ARTIC", record: 3200, page: 41 },
      { stage: "Processing", dataset: "ARTIC", record: 3200, recordCount: 12400 },
      { stage: "Rendering", page: 12, pageCount: 87 },
      { stage: "Rendering", page: 12 },
      { stage: "Finishing" },
    ];
    const said: Record<string, string> = {};
    for (const { code } of designerLanguages) {
      await translator.setLang(code);
      const texts = [words(), ...stages.map(words)].flatMap((w) => [w.text, w.detail]);
      texts.push(...["Stop", "Stopping", "Stopped", "Interrupted"].map((key) => translator.t("RunProgress_" + key)));
      expect(texts.join("|")).not.toMatch(/RunProgress_|\{\{|undefined/);
      said[code] = texts.join("|");
      expect(new Set(texts.filter((s) => s)).size).toBe(texts.filter((s) => s).length);
    }
    expect(new Set(Object.values(said)).size).toBe(8);
    expect(said["en"]).toContain("Processing record 3,200 of 12,400 in ARTIC");
    expect(said["en"]).toContain("Drawing page 12 of 87");
    await translator.setLang("es");
  });
});

describe("the window of a running report", () => {
  let app: ApplicationRef;
  let run: RunProgressModal;
  const surface = () => document.querySelector(".rp-run-progress-dialog");
  const button = () => document.querySelector<HTMLButtonElement>(".rp-run button");
  const text = () => document.querySelector(".rp-run-text")?.textContent;
  const pass = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    app.tick();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    app = TestBed.inject(ApplicationRef);
    run = TestBed.inject(PresentacionService).mostrarProgresoInforme();
    app.tick();
  });
  afterEach(() => {
    run.cancel();
    vi.useRealTimers();
  });

  it("blocks the editor at once and shows itself after half a second", async () => {
    expect(document.querySelector(".cdk-overlay-backdrop")).not.toBeNull();
    run.update({ stage: "Opening", dataset: "ARTIC" });
    await pass(490);
    expect(button()).toBeNull();
    expect(surface()!.classList).not.toContain("rp-run-progress-visible");
    await pass(20);
    expect(surface()!.classList).toContain("rp-run-progress-visible");
    expect(text()).toBe("Abriendo ARTIC…");
    expect(button()!.textContent!.trim()).toBe("Detener");
    expect(document.activeElement).toBe(button());
  });

  it("a quick run closes it unseen", async () => {
    await pass(100);
    await run.close();
    await pass(1000);
    expect(run.visible()).toBe(false);
    expect(surface()).toBeNull();
  });

  it("shows the wheel while the server tells nothing", async () => {
    await pass(600);
    expect(document.querySelector(".rp-run mat-spinner")).not.toBeNull();
    expect(text()).toBe("Calculando el informe…");
    expect(button()).not.toBeNull();
  });

  it("stops with the button and with Escape", async () => {
    await pass(600);
    button()!.click();
    app.tick();
    expect(run.signal.aborted).toBe(true);
    expect(button()!.disabled).toBe(true);
    expect(button()!.textContent!.trim()).toBe("Deteniendo…");
    await expect(run.aborted).rejects.toHaveProperty("name", "AbortError");
    const closing = run.close();
    await pass(300);
    await closing;
    expect(surface()).toBeNull();

    run = TestBed.inject(PresentacionService).mostrarProgresoInforme();
    app.tick();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(run.stopping()).toBe(true);
  });

  it("moves the numbers twice a second and does not flash a stage that is over at once", async () => {
    await pass(600);
    const record = (n: number) => run.update({ stage: "Processing", dataset: "ARTIC", record: n });
    record(1);
    app.tick();
    expect(text()).toBe("Procesando registro 1 de ARTIC");
    let painted = 0;
    let last = text();
    for (let i = 2; i <= 101; i++) {
      record(i);
      await pass(20);
      if (text() !== last) painted++;
      last = text();
    }
    expect(painted).toBe(4);
    await pass(500);
    expect(text()).toBe("Procesando registro 101 de ARTIC");
    // Long after the last text, drawing begins and ends: nobody sees it
    await pass(2000);
    run.update({ stage: "Rendering", page: 1, pageCount: 87 });
    await pass(30);
    run.update({ stage: "Finishing" });
    await pass(30);
    expect(text()).toBe("Procesando registro 101 de ARTIC");
    // One that lasts is told
    await pass(300);
    expect(text()).toBe("Terminando el documento…");
  });
});

/** The editor's preview over the window, with a server the test answers for. */
describe("the preview of the editor", () => {
  let editor: any;
  let answer: (options: ExecuteReportOptions) => Promise<any>;
  const said: string[] = [];
  const results: unknown[] = [];
  const preview = (): Promise<void> => ReportEditorComponent.prototype.preview.call(editor);

  beforeEach(() => {
    said.length = results.length = 0;
    const pres = TestBed.inject(PresentacionService);
    editor = Object.create(ReportEditorComponent.prototype);
    Object.assign(editor, {
      report: { modified: true },
      currentReportName: "A/b.rep",
      runError: { set: (e: { message: string } | null) => e && said.push("run error: " + e.message) },
      translator,
      executed: { emit: (r: unknown) => results.push(r) },
      selectComponentByName: (name: string) => said.push("selected " + name),
      reportService: { getExecuteReportResponse: (_request: unknown, _url: unknown, options: ExecuteReportOptions) => answer(options) },
      pres: {
        mostrarProgresoInforme: () => pres.mostrarProgresoInforme(),
        mostrarAviso: (text: string) => said.push(text),
        mostrarError: async (e: Error) => said.push("error: " + e.message),
      },
    });
  });

  it("gives the result and frees the editor", async () => {
    answer = async () => ({ noData: false, result: { pageCount: 3 } });
    await preview();
    expect(results).toEqual([{ pageCount: 3 }]);
    expect(said).toEqual([]);
    expect(editor.currentRun).toBeUndefined();
  });

  it("says no data, and the component that fails, as before", async () => {
    answer = async () => ({ noData: true, errorMessage: "x" });
    await preview();
    answer = async () => ({ noData: false, errorMessage: "Bad", errorComponentName: "TRPEXPRESSION1" });
    await preview();
    expect(said).toEqual(["error: " + translator.TranslateStr(799), "run error: Bad", "selected TRPEXPRESSION1"]);
    expect(results).toEqual([]);
  });

  it("stopped, it says so, previews nothing and drops what comes late", async () => {
    let finish!: (r: unknown) => void;
    answer = () => new Promise((r) => (finish = r));
    const running = preview();
    editor.currentRun.stop();
    await running;
    expect(said).toEqual(["Cálculo detenido"]);
    expect(editor.currentRun).toBeUndefined();
    expect(editor.report).toEqual({ modified: true });
    // Again at once, and then the answer of the first one arrives
    const late = finish;
    answer = async () => ({ noData: false, result: { pageCount: 2 } });
    const second = preview();
    late({ noData: false, result: { pageCount: 1 } });
    await second;
    expect(results).toEqual([{ pageCount: 2 }]);
  });

  it("closing the designer, another report or asking again stop it without a word", async () => {
    const signals: AbortSignal[] = [];
    answer = (options) => {
      signals.push(options.signal as AbortSignal);
      return new Promise(() => undefined);
    };
    const first = preview();
    const second = preview();
    await first;
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
    editor.ngOnChanges({ reportName: { currentValue: "A/c.rep" } });
    await second;
    expect(signals[1]!.aborted).toBe(true);
    expect(document.querySelector(".rp-run-progress-dialog")).toBeNull();
    expect(said).toEqual([]);
    expect(results).toEqual([]);
  });
});
