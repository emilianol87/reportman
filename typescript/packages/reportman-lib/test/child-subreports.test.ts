// A subreport that prints another one (a section with its childSubReportName) when one of the two, or that section, is
// deleted, undone and redone, as tests/ChildSubReportTest does with the C# engine: at each step the report is written and
// read again, and it opens with the child subreports it should have.
import { describe, expect, it } from "vitest";
import {
  ChangeObjectOperation,
  OperationType,
  PropertyType,
  Report,
  ReportItem,
  Section,
  SectionType,
  SubReport,
  UndoCue,
  hydrateReport,
  readReportXml,
  updateReferences,
  writeReportXml,
} from "@reportman/lib";
import { getChildSubReport, getParentSection, getParentSubReport } from "../src/lib/xml/report-links.js";

const section = (name: string, childSubReportName = "", sectionType = SectionType.Detail, groupName = "") => ({
  className: "TRPSECTION",
  name,
  sectionType,
  groupName,
  childSubReportName,
  components: [],
});
/** A header and a footer around the sections: they are deleted together. */
const grouped = (n: number, ...details: ReturnType<typeof section>[]) => [
  section("TRPSECTION1" + n, "", SectionType.GroupHeader, "G" + n),
  ...details,
  section("TRPSECTION2" + n, "", SectionType.GroupFooter, "G" + n),
];

/** The section of a report with that name. */
const named = (report: Report, name: string): Section => report.components.get(name) as Section;

/** A main subreport, its child and the child of that one, read from their XML; the names of the children as given. */
function build(child: string, grandchild: string): Report {
  const report = hydrateReport({
    subReports: [
      { className: "TRPSUBREPORT", name: "TRPSUBREPORT1", alias: "", sections: grouped(1, section("TRPSECTION1", child.toUpperCase()), section("TRPSECTION9")) },
      { className: "TRPSUBREPORT", name: child, alias: "", sections: grouped(2, section("TRPSECTION2", grandchild.toUpperCase())) },
      { className: "TRPSUBREPORT", name: grandchild, alias: "", sections: grouped(3, section("TRPSECTION3")) },
    ],
    dataInfo: [],
    databaseInfo: [],
    params: [],
  });
  return read(writeReportXml(updateReferences(report)));
}

function read(xml: string): Report {
  const report = readReportXml(new TextEncoder().encode(xml));
  report.undoCue ??= new UndoCue();
  return report;
}

/** The subreports and what prints each one: "TRPSUBREPORT1; Child<TRPSUBREPORT1/TRPSECTION1". */
function tree(report: Report): string {
  return report.subReports
    .map((subreport) => {
      const by = report.subReports.flatMap((other) =>
        other.sections.filter((s) => getChildSubReport(report, s) === subreport).map((s) => other.name + "/" + s.name)
      );
      return subreport.name + (by.length > 0 ? "<" + by.join(",") : "");
    })
    .join("; ");
}

/** What is wrong in the links: objects or names of what is not in the report, and parents that do not match. */
function broken(report: Report): string[] {
  const problems: string[] = [];
  const sections = report.subReports.flatMap((s) => s.sections);
  for (const s of sections) {
    const child = getChildSubReport(report, s);
    if (child && !report.subReports.includes(child)) problems.push(s.name + " prints a deleted object");
    if (s.childSubReportName && !Report.subreportByName(report, s.childSubReportName)) problems.push(s.name + " names " + s.childSubReportName);
    if (child && (getParentSection(child) !== s || !getParentSubReport(child)!.sections.includes(s))) problems.push(child.name + " has another parent");
  }
  for (const subreport of report.subReports) {
    const printed = sections.some((s) => getChildSubReport(report, s) === subreport);
    if (!printed && (getParentSubReport(subreport) || getParentSection(subreport) || subreport.parentSub || subreport.parentSec))
      problems.push(subreport.name + " is a main one with a parent");
    if (report.components.get(subreport.name.toUpperCase()) !== subreport) problems.push(subreport.name + " is not in the components");
  }
  for (const item of report.components.values()) if (item instanceof SubReport && !report.subReports.includes(item)) problems.push("the components have the deleted " + item.name);
  return problems;
}

function step(report: Report, expected: string): void {
  expect(tree(report)).toBe(expected);
  expect(broken(report)).toEqual([]);
  const xml = writeReportXml(report);
  const again = read(xml);
  expect(tree(again)).toBe(expected);
  expect(broken(again)).toEqual([]);
}

describe.each([
  ["TRPSUBREPORT2", "TRPSUBREPORT3"],
  ["SubInformeFechas", "SubInformeLineas"],
])("the child subreport %s", (child, grandchild) => {
  const first = "TRPSUBREPORT1";
  const whole = `${first}; ${child}<${first}/TRPSECTION1; ${grandchild}<${child}/TRPSECTION2`;

  it("is linked as it is read", () => step(build(child, grandchild), whole));

  // What is deleted, and what is left: the children of what is deleted become main subreports
  it.each<[string, (r: Report) => ReportItem, string]>([
    ["the last child", (r) => r.subReports[2], `${first}; ${child}<${first}/TRPSECTION1`],
    ["a child with a child", (r) => r.subReports[1], `${first}; ${grandchild}`],
    ["the parent", (r) => r.subReports[0], `${child}; ${grandchild}<${child}/TRPSECTION2`],
    ["the section that prints it", (r) => named(r, "TRPSECTION1"), `${first}; ${child}; ${grandchild}<${child}/TRPSECTION2`],
  ])("deleting %s, undone and redone", (_, item, left) => {
    const report = build(child, grandchild);
    report.deleteItem(item(report), report.undoCue!.getGroupId());
    step(report, left);
    for (let turn = 0; turn < 2; turn++) {
      report.undoCue!.undo(report);
      step(report, whole);
      report.undoCue!.redo(report);
      step(report, left);
    }
    // The history goes with the report: undone in the one read again
    const later = read(writeReportXml(report));
    later.undoCue!.undo(later);
    step(later, whole);
  });

  it("gives its section back the name it had", () => {
    const report = build(child, grandchild);
    report.deleteItem(report.subReports[1], report.undoCue!.getGroupId());
    report.undoCue!.undo(report);
    expect(named(report, "TRPSECTION1").childSubReportName).toBe(child.toUpperCase());
  });

  it("deleted in a report that comes from its JSON, never linked", () => {
    const report = hydrateReport(JSON.parse(JSON.stringify({ subReports: build(child, grandchild).subReports, dataInfo: [], databaseInfo: [], params: [] })));
    report.undoCue ??= new UndoCue();
    report.deleteItem(report.subReports[0], report.undoCue.getGroupId());
    expect(tree(read(writeReportXml(report)))).toBe(`${child}; ${grandchild}<${child}/TRPSECTION2`);
    report.undoCue.undo(report);
    expect(tree(read(writeReportXml(report)))).toBe(whole);
  });

  it("a group whose header prints it, undone and redone", () => {
    let report = build(child, grandchild);
    named(report, "TRPSECTION11").childSubReportName = child.toUpperCase();
    named(report, "TRPSECTION1").childSubReportName = "";
    report = read(writeReportXml(updateReferences(report)));
    const before = tree(report);
    report.deleteItem(named(report, "TRPSECTION11"), report.undoCue!.getGroupId());
    const left = `${first}; ${child}; ${grandchild}<${child}/TRPSECTION2`;
    step(report, left);
    for (let turn = 0; turn < 2; turn++) {
      report.undoCue!.undo(report);
      step(report, before);
      expect(report.subReports[0].sections.map((s) => s.name)).toEqual(["TRPSECTION11", "TRPSECTION1", "TRPSECTION9", "TRPSECTION21"]);
      report.undoCue!.redo(report);
      step(report, left);
      expect(report.subReports[0].sections.map((s) => s.name)).toEqual(["TRPSECTION1", "TRPSECTION9"]);
    }
  });

  it("no child chosen in the inspector, undone and redone", () => {
    const report = build(child, grandchild);
    const changed = named(report, "TRPSECTION2");
    const op = new ChangeObjectOperation(OperationType.Modify, report.undoCue!.getGroupId());
    op.componentName = changed.name;
    op.componentClass = changed.className;
    op.addProperty("childSubReportName", PropertyType.String, changed.childSubReportName, "");
    report.undoCue!.addOperation(op, report);
    changed.childSubReportName = "";
    report.undoCue!.undo(report);
    step(report, whole);
    report.undoCue!.redo(report);
    step(report, `${first}; ${child}<${first}/TRPSECTION1; ${grandchild}`);
  });

  it("is found by its name without letter case", () => {
    const report = build(child, grandchild);
    expect(Report.subreportByName(report, child.toUpperCase())).toBe(report.subReports[1]);
    expect(Report.subreportByName(report, child.toLowerCase())).toBe(report.subReports[1]);
    expect(Report.subreportByName(report, "")).toBeUndefined();
  });
});
