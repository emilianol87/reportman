import { Injector, provideZonelessChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideHttpClient } from "@angular/common/http";
import { REPORT_SERVICE_PARAMS } from "../services/ngx-reportman-lib.service";
import { AgentAiEndpoint, AiConfigService } from "./ai-config.service";
import { CopilotApiService } from "./copilot-api.service";
import { DesignerAiBridgeService } from "./designer-ai-bridge.service";
import { closestLevel, defaultLevel, isReasoningLevel, levelForSwitch, levelNameKey } from "./reasoning-levels";

/** The reasoning levels of an Agent's model in place of Fast / Reasoning, and what each request says. */
describe("the reasoning levels of the assistants", () => {
  const agent = (id: number, reasoningEfforts?: string[] | null, defaultEffort?: string | null): AgentAiEndpoint =>
    ({ id, agentSecret: "test-secret", name: "Model " + id, engine: 0, agentName: "PC", isOnline: true, reasoningEfforts, defaultEffort });
  const agents = [
    agent(1, ["none", "low", "medium", "high"], "high"),
    agent(2, null, null),
    agent(3, ["low", "medium", "high"], null),
    agent(4),
  ];
  let injector: Injector;
  let config: AiConfigService;

  const start = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideHttpClient(), { provide: REPORT_SERVICE_PARAMS, useValue: {} }] });
    injector = TestBed.inject(Injector);
    config = injector.get(AiConfigService);
    config.setAgentEndpoints(agents);
  };
  const choices = () => config.reasoningOptions("report").map((o) => o.value);

  beforeEach(() => {
    localStorage.clear();
    start();
  });

  it("chooses the levels with the rules of the API", () => {
    expect(closestLevel("minimal", ["low", "high"])).toBe("low");
    expect(closestLevel("max", ["low", "high"])).toBe("high");
    expect(closestLevel("none", ["low", "high"])).toBe("low");
    expect(defaultLevel(["none", "low", "high", "xhigh"])).toBe("high");
    expect(levelForSwitch(true, ["none"])).toBe("none");
    expect(levelForSwitch(true, ["none", "high"], "none")).toBe("high");
    expect(isReasoningLevel("low", ["low", "high"])).toBe(false);
    expect(isReasoningLevel("medium", ["medium"])).toBe(true);
    expect(levelNameKey("medium", ["none", "medium"])).toBe("AiReasoning_on");
    expect(levelNameKey("medium", ["low", "medium"])).toBe("AiReasoning_medium");
  });

  it("offers Fast and Reasoning with the cloud and the model's levels with an Agent", () => {
    const report = config.selection("report");
    expect(choices()).toEqual(["Fast", "Reasoning"]);
    report.setProvider("Agent_1");
    expect(choices()).toEqual(["none", "low", "medium", "high"]);
    expect(report.effort()).toBe("high");
    expect(report.mode()).toBe("Reasoning");
    report.setProvider("Precision");
    expect(choices()).toEqual(["Fast", "Reasoning"]);
    expect(report.effort()).toBeNull();
  });

  it("offers with and without reasoning when the Agent does not say its levels", () => {
    const report = config.selection("report");
    for (const id of [2, 4]) {
      report.setProvider("Agent_" + id);
      expect(choices()).toEqual(["none", "medium"]);
      expect(report.effort()).toBe("medium");
    }
  });

  it("starts from the assistant's mode, and gives it back with the cloud", () => {
    const report = config.selection("report");
    report.setMode("Fast");
    report.setProvider("Agent_1");
    expect(report.effort()).toBe("none");
    report.setProvider("Agent_3");
    expect(report.effort()).toBe("low");
    expect(report.mode()).toBe("Fast");
    report.setEffort("high");
    expect(report.mode()).toBe("Reasoning");
    report.setProvider("Standard");
    expect(report.mode()).toBe("Fast");
  });

  it("remembers the level of each model, in each assistant", () => {
    const report = config.selection("report");
    report.setProvider("Agent_1");
    report.setEffort("low");
    report.setProvider("Agent_3");
    expect(report.effort()).toBe("medium");
    report.setEffort("high");
    config.selection("sql").setProvider("Agent_1");
    expect(config.selection("sql").effort()).toBe("high");
    start();
    expect(config.selection("report").effort()).toBe("high");
    config.selection("report").setProvider("Agent_1");
    expect(config.selection("report").effort()).toBe("low");
  });

  it("gives the header its choices through the designer's contract", () => {
    const selection = injector.get(DesignerAiBridgeService).selection("report");
    selection.setReasoning!("Fast");
    expect(selection.mode()).toBe("Fast");
    selection.setProvider("Agent_1");
    selection.setReasoning!("medium");
    expect(selection.reasoning!()).toBe("medium");
    expect(selection.reasoningOptions!().map((o) => o.value)).toEqual(["none", "low", "medium", "high"]);
    // An older host page only knows the two modes
    selection.setMode("Fast");
    expect(selection.reasoning!()).toBe("none");
  });

  it("sends reasoningEffort with an Agent, never with the cloud, in every request", async () => {
    const api = injector.get(CopilotApiService);
    const bodies: { url: string; body: any }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      bodies.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response('data: {"result":{}}\n\ndata: [DONE]\n\n', { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    const signal = new AbortController().signal;
    const none = () => undefined;
    const all = async () => {
      bodies.length = 0;
      const db = {} as any;
      await api.modifyReportStream({ reportDocument: "", config: null, userInstructions: ["x"], existingContextJson: "" }, none, signal);
      await api.preprocessSqlContextStream(null, [], none, signal);
      await api.translateToSqlStream(db, "x", "", none, signal);
      await api.explainSqlStream(db, "x", none, signal);
      await api.suggestSqlCodeStream(db, "x", 0, none, signal);
      await api.suggestExpressionStream("x", "", "", false, none, signal);
      await api.analyzeSchemaStream(db, none, signal);
      await api.generateSchemaStream({ domain: "x", clientExecutes: false, config: {} }, none, signal);
      expect(bodies.length).toBe(8);
    };
    try {
      await all();
      for (const { url, body } of bodies) expect("reasoningEffort" in body, url).toBe(false);
      for (const scope of ["report", "sql", "expression", "schemas"] as const) {
        config.selection(scope).setProvider("Agent_1");
        config.selection(scope).setEffort("low");
      }
      await all();
      for (const { url, body } of bodies)
        expect([body.aiTier, body.agentAiId, body.agentSecret, body.mode, body.reasoningEffort], url).toEqual(["LocalAgent", 1, "test-secret", "Reasoning", "low"]);
      config.selection("sql").setEffort("none");
      await api.translateToSqlStream({} as any, "x", "", none, signal);
      expect(bodies.at(-1)!.body).toMatchObject({ mode: "Fast", reasoningEffort: "none" });
    } finally {
      globalThis.fetch = real;
    }
  });
});
