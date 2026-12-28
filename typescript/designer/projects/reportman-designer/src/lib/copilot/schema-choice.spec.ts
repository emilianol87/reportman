import { Injector, provideZonelessChangeDetection, runInInjectionContext } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideHttpClient } from "@angular/common/http";
import { REPORT_SERVICE_PARAMS } from "../services/ngx-reportman-lib.service";
import { AiAccountService, AiProfile } from "../server/ai-account.service";
import { AiConfigService } from "../server/ai-config.service";
import { SchemaChoice } from "./schema-choice";

/**
 * Which schemas are too large to be sent (⚠, and the copilot sends nothing): only a guest's or a Free account's with
 * the cloud AI. With a paid plan the cloud searches the tables each request needs; the AI on an Agent has no limit.
 */
describe("a large schema and the plan of the account", () => {
  // As the cloud gives them
  const tiers = [
    { id: 1, name: "Guest", maxTables: 15, maxColumnsPerTable: 25 },
    { id: 2, name: "Free", maxTables: 15, maxColumnsPerTable: 25 },
    { id: 3, name: "Lite", maxTables: 15, maxColumnsPerTable: 25 },
    { id: 4, name: "Pro", maxTables: 100, maxColumnsPerTable: 120 },
    { id: 5, name: "Enterprise", maxTables: 300, maxColumnsPerTable: 250 },
    { id: 8, name: "erpenterprise", maxTables: 300, maxColumnsPerTable: 250 },
  ];
  let account: AiAccountService;
  let config: AiConfigService;
  let schemas: SchemaChoice;

  beforeEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideHttpClient(), { provide: REPORT_SERVICE_PARAMS, useValue: {} }] });
    const injector = TestBed.inject(Injector);
    account = injector.get(AiAccountService);
    config = injector.get(AiConfigService);
    account.tiers.set(tiers);
    schemas = runInInjectionContext(injector, () => new SchemaChoice());
    choose(835);
  });

  const choose = (tables: number, columns = 3) => {
    const list = Array.from({ length: tables }, (_, t) => ({ name: "T" + t, columns: Array.from({ length: columns }, (_, c) => ({ name: "C" + c })) }));
    schemas.startLocal("IFACTUREMP", { kind: "direct", source: "host", tables: list, schemas: [] } as any);
  };
  const warns = (profile: AiProfile | null) => {
    account.profile.set(profile);
    return schemas.selectedWarns();
  };

  it("does not stop any paid plan", () => {
    for (const tierId of [3, 4, 5, 8]) expect(warns({ email: "test@example.test", tierId })).toBe(false);
    // A paid plan of another product, over a Free account
    expect(warns({ email: "test@example.test", tierId: 2, dailyMax: 500 })).toBe(false);
  });

  it("stops a guest and a Free account with the cloud AI", () => {
    expect(warns({ email: "", tierId: 1 })).toBe(true);
    expect(warns({ email: "test@example.test", tierId: 2 })).toBe(true);
    choose(5);
    expect(warns({ email: "", tierId: 1 })).toBe(false);
    choose(5, 26);
    expect(warns({ email: "", tierId: 1 })).toBe(true);
  });

  it("does not take for a guest an account whose plan is not known", () => {
    expect(warns(null)).toBe(false);
    expect(warns({ email: "test@example.test" })).toBe(false);
  });

  it("stops nobody with the AI on an Agent", () => {
    config.setAgentEndpoints([{ id: 1, agentSecret: "test-secret", name: "Model", engine: 0, agentName: "PC", isOnline: true }]);
    config.selection("report").setProvider("Agent_1");
    expect(warns({ email: "", tierId: 1 })).toBe(false);
    expect(warns({ email: "test@example.test", tierId: 2 })).toBe(false);
  });
});
