// Everything a report saves comes back when a deletion is undone: the .rep is written, something is deleted (or a
// subreport renamed), undone and written again, and it is the same document; also after a redo and another undo.
// tests/UndoRoundTripTest does it with the C# engine.
import { describe, expect, it } from "vitest";
import { ParamType, PrintItemText, Report, ReportItem, Section, SectionType, SubReport, UndoCue, VariantType, hydrateReport, readReportXml, updateReferences, writeReportXml, writeReportXmlBytes } from "@reportman/lib";

const COMPONENTS = ["TRPLABEL", "TRPEXPRESSION", "TRPSHAPE", "TRPIMAGE", "TRPCHART", "TRPBARCODE"];
/** What gives an item its place in the report, or is not a value a user edits. */
const STRUCTURE = ["name", "className", "sections", "components", "sectionType", "groupName", "childSubReportName", "subReportName", "parentSub", "parentSec", "bidiModes", "rightToLeft"];

/** Another value than the one a new item has, for every property of its class: one that is not recorded is lost. */
function fill(item: ReportItem): void {
  const target = item as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(target)) {
    if (STRUCTURE.includes(key)) continue;
    if (typeof value === "boolean") target[key] = !value;
    else if (typeof value === "number") target[key] = value === 1 ? 2 : 1;
    else if (key === "streamBase64") target[key] = "QUJD";
    else if (key === "seriesColorsText") target[key] = "255\r\n65280";
    else if (typeof value === "string") target[key] = (item.name + "_" + key).toUpperCase();
    else if (Array.isArray(value)) target[key] = [key + "1", key + "2"];
  }
}

function subReport(n: number, name: string, child = ""): SubReport {
  const section = (suffix: string, sectionType: SectionType, groupName = "", childSubReportName = "") => ({
    className: "TRPSECTION", name: `TRPSECTION${n}${suffix}`, sectionType, groupName, childSubReportName,
    components: COMPONENTS.map((className) => ({ className, name: `${className}${n}${suffix}` })),
  });
  return {
    className: "TRPSUBREPORT", name, alias: "D" + n,
    sections: [
      section("1", SectionType.PageHeader),
      section("2", SectionType.GroupHeader, "G"),
      section("3", SectionType.Detail, "", child),
      section("4", SectionType.Detail),
      section("5", SectionType.GroupFooter, "G"),
      section("6", SectionType.PageFooter),
    ],
  } as unknown as SubReport;
}

/** A report with every class of item, none of its values the one of a new item, as it is read from its XML. */
function build(): Report {
  const report = hydrateReport({
    databaseInfo: [{ className: "TRPDATABASEINFOITEM", name: "TRPDATABASEINFOITEM1" }],
    dataInfo: [1, 2, 3].map((n) => ({ className: "TRPDATAINFOITEM", name: "TRPDATAINFOITEM" + n })),
    params: [1, 2, 3].map((n) => ({ className: "TRPPARAM", name: "TRPPARAM" + n })),
    subReports: [subReport(1, "TRPSUBREPORT1", "SUBINFORMEFECHAS"), subReport(2, "SubInformeFechas", "TRPSUBREPORT3"), subReport(3, "TRPSUBREPORT3")],
  } as never);
  for (const item of [...report.components.values()] as ReportItem[]) {
    const alias = (item as SubReport).alias;
    fill(item);
    if (item instanceof SubReport) item.alias = alias;
    // Every language of the text, that rightToLeft alone can not say
    if (item instanceof PrintItemText) item.bidiModes = ["BidiPartial", "BidiFull"];
  }
  report.databaseInfo[0].alias = "BASE";
  report.dataInfo.forEach((data, i) => {
    data.alias = "D" + (i + 1);
    data.databaseAlias = "BASE";
    data.dataSource = i === 1 ? "D1" : "";
  });
  report.params.forEach((param, i) => {
    param.alias = "P" + (i + 1);
    param.paramType = ParamType.String;
    param.value = { type: VariantType.String, value: "value " + i };
    param.datasets = i === 0 ? ["D1", "D2"] : ["D" + i];
  });
  return read(writeReportXmlBytes(updateReferences(report)));
}

function read(xml: Uint8Array): Report {
  const report = readReportXml(xml);
  report.undoCue ??= new UndoCue();
  return report;
}

/** The .rep without the undo history, that is another one after each step. */
function rep(report: Report): string {
  const history = report.undoCue;
  report.undoCue = undefined;
  try {
    return writeReportXml(report);
  } finally {
    report.undoCue = history;
  }
}

/** The lines that are not the same, to read a failure at a glance. */
function differences(before: string, after: string): string[] {
  const a = before.split("\n"), b = after.split("\n");
  if (a.length !== b.length) return [`${a.length} lines and now ${b.length}`, ...a.filter((line) => !b.includes(line)).slice(0, 40)];
  return a.flatMap((line, i) => (line === b[i] ? [] : [`${line.trim()} -> ${b[i].trim()}`]));
}

function roundTrip(report: Report, change: () => void): void {
  const before = rep(report);
  change();
  const after = rep(report);
  expect(after).not.toBe(before);
  // Also from the file, that is saved with its history and opened again, and from the JSON the designer sends
  for (const opened of [read(writeReportXmlBytes(report)), updateReferences(hydrateReport(JSON.parse(JSON.stringify(report))))]) {
    opened.undoCue!.undo(opened);
    expect(differences(before, rep(updateReferences(opened)))).toEqual([]);
    opened.undoCue!.redo(opened);
    expect(differences(after, rep(updateReferences(opened)))).toEqual([]);
  }
  for (let i = 0; i < 2; i++) {
    report.undoCue!.undo(report);
    expect(differences(before, rep(report))).toEqual([]);
    report.undoCue!.redo(report);
    expect(differences(after, rep(report))).toEqual([]);
  }
  report.undoCue!.undo(report);
  expect(differences(before, rep(report))).toEqual([]);
  expect(report.undoCue!.undoOperations).toEqual([]);
}

const byName = (report: Report, name: string) => report.components.get(name.toUpperCase()) as ReportItem;

describe("a deletion undone leaves the same .rep", () => {
  const names = [
    ...COMPONENTS.map((c) => c + "13"),
    "TRPSECTION11", "TRPSECTION12", "TRPSECTION13", "TRPSECTION14", "TRPSECTION15",
    "TRPSUBREPORT1", "SubInformeFechas", "TRPSUBREPORT3",
    "TRPPARAM1", "TRPPARAM2", "TRPDATAINFOITEM1", "TRPDATAINFOITEM2", "TRPDATABASEINFOITEM1",
  ];
  it.each(names)("%s", (name) => {
    const report = build();
    roundTrip(report, () => report.deleteItem(byName(report, name), report.undoCue!.getGroupId()));
  });

  it.each(["TRPSUBREPORT1", "SubInformeFechas"])("%s with its datasets and parameters", (name) => {
    const report = build();
    roundTrip(report, () => report.deleteItem(byName(report, name), report.undoCue!.getGroupId(), true));
  });

  it("several items of a section, one by one", () => {
    const report = build();
    roundTrip(report, () => {
      const group = report.undoCue!.getGroupId();
      for (const name of ["TRPIMAGE13", "TRPLABEL13", "TRPBARCODE13"]) report.deleteItem(byName(report, name), group);
    });
  });

  it("a group leaves the items of the other sections", () => {
    const report = build();
    const count = (section: Section) => section.components.length;
    report.deleteItem(byName(report, "TRPSECTION12"), report.undoCue!.getGroupId());
    expect(report.subReports[0].sections.map((s) => s.name)).toEqual(["TRPSECTION11", "TRPSECTION13", "TRPSECTION14", "TRPSECTION16"]);
    expect(report.subReports[0].sections.map(count)).toEqual([6, 6, 6, 6]);
  });
});

describe("a subreport renamed", () => {
  const section = (report: Report) => byName(report, "TRPSECTION13") as Section;

  it.each(["Lineas", "OTRO"])("is still the child of its section, as %s", (name) => {
    const report = build();
    const child = report.subReports[1];
    roundTrip(report, () => report.renameSubReport(child, name, report.undoCue!.getGroupId()));
    expect(section(report).childSubReportName).toBe("SUBINFORMEFECHAS");
    expect(report.components.get("SUBINFORMEFECHAS")).toBe(child);

    report.undoCue!.redo(report);
    expect(section(report).childSubReportName).toBe(name.toUpperCase());
    expect(report.components.get(name.toUpperCase())).toBe(child);
    expect(report.components.has("SUBINFORMEFECHAS")).toBe(false);
    // Its own child knows its parent by the new name
    expect(report.subReports[2].parentSub).toBe(name.toUpperCase());
    // The JSON has only the names: what the server saves from it
    const saved = updateReferences(hydrateReport(JSON.parse(JSON.stringify(report))));
    expect(writeReportXml(saved)).toContain(`<CHILDSUBREPORT type="String">${name}</CHILDSUBREPORT>`);
    expect(rep(read(writeReportXmlBytes(saved)))).toBe(rep(report));
  });

  it("and deleted after, everything undone and redone", () => {
    const report = build();
    const before = rep(report);
    const steps = [
      () => report.renameSubReport(report.subReports[1], "Lineas", report.undoCue!.getGroupId()),
      () => report.deleteItem(byName(report, "LINEAS"), report.undoCue!.getGroupId()),
      () => report.renameSubReport(report.subReports[0], "Principal", report.undoCue!.getGroupId()),
    ];
    const states = [before, ...steps.map((step) => (step(), rep(report)))];
    for (const state of states.slice(0, -1).reverse()) {
      report.undoCue!.undo(report);
      expect(differences(state, rep(report))).toEqual([]);
    }
    for (const state of states.slice(1)) {
      report.undoCue!.redo(report);
      expect(differences(state, rep(report))).toEqual([]);
    }
  });
});

describe("the item that is in the report now", () => {
  it.each(["TRPLABEL13", "TRPSECTION14", "SubInformeFechas", "TRPPARAM1", "TRPDATAINFOITEM1", "TRPDATABASEINFOITEM1"])("%s", (name) => {
    const report = build();
    const item = byName(report, name);
    expect(report.currentItem(item)).toBe(item);
    report.deleteItem(item, report.undoCue!.getGroupId());
    expect(report.currentItem(item)).toBeUndefined();
    report.undoCue!.undo(report);
    const again = report.currentItem(item);
    expect(again).toBe(byName(report, name));
    expect(again).not.toBe(item);
  });
});
