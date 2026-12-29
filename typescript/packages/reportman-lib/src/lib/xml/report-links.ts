import { Report } from "../models/report.js";
import { Section } from "../models/section.js";
import { SubReport } from "../models/sub-report.js";
import { csToUpper } from "../../util/cs.js";
import { csComponentList } from "./report-names.js";

/*
 * The object references between subreports and sections the C# engine keeps besides their names
 * (Section.SubReport, SubReport.ParentSubReport and SubReport.ParentSection) and its writer saves:
 * the JSON of the model has only the names, so a report read from its JSON has none of them until
 * UpdateReferences links the sections, while the reader sets them as it reads (the parents of a
 * child subreport included). They are kept here, by object, so that a report written after being
 * read, or after updateReferences, gives the C# document.
 */

const sectionSubReports = new WeakMap<Section, SubReport>();
const parentSubReports = new WeakMap<SubReport, SubReport>();
const parentSections = new WeakMap<SubReport, Section>();

/** C# Section.SubReport: the subreport the writer saves as the section's SUBREPORT. */
export function getSectionSubReport(section: Section): SubReport | undefined {
  return sectionSubReports.get(section);
}

export function setSectionSubReport(section: Section, subReport: SubReport | undefined): void {
  if (subReport) sectionSubReports.set(section, subReport);
  else sectionSubReports.delete(section);
}

/** C# SubReport.ParentSubReport: saved as PARENTSUBREPORT. */
export function getParentSubReport(subReport: SubReport): SubReport | undefined {
  return parentSubReports.get(subReport);
}

export function setParentSubReport(subReport: SubReport, parent: SubReport | undefined): void {
  if (parent) parentSubReports.set(subReport, parent);
  else parentSubReports.delete(subReport);
}

/** C# SubReport.ParentSection: saved as PARENTSECTION. */
export function getParentSection(subReport: SubReport): Section | undefined {
  return parentSections.get(subReport);
}

export function setParentSection(subReport: SubReport, section: Section | undefined): void {
  if (section) parentSections.set(subReport, section);
  else parentSections.delete(subReport);
}

const childSubReports = new WeakMap<Section, { name: string; subReport: SubReport | undefined }>();

/**
 * Links a section to the subreport it prints (C# Section.ChildSubReport), for the name the section
 * has now: the writer saves that subreport's name while the section keeps that name, even if the
 * subreport was renamed since (as C# writes its reference). Deleting the subreport removes the link
 * (unlinkSubReport).
 */
export function setChildSubReport(section: Section, subReport: SubReport | undefined): void {
  childSubReports.set(section, { name: section.childSubReportName ?? "", subReport });
}

/**
 * C# Section.ChildSubReport: the subreport the reader or updateReferences linked to the section;
 * a section never linked (or whose childSubReportName changed since) is resolved by its name as
 * UpdateReferences does.
 */
export function getChildSubReport(report: Report, section: Section): SubReport | undefined {
  const link = childSubReports.get(section);
  if (link && link.name === (section.childSubReportName ?? "")) return link.subReport;
  return resolveChildSubReport(report, section)?.subReport;
}

/**
 * UpdateReferences' lookup of a ChildSubReportName in the component list: the key as it is
 * written, else (the last) one that is the same without letter case; anything but a subreport is no
 * subreport.
 */
function resolveChildSubReport(report: Report, section: Section): { subReport: SubReport | undefined } | undefined {
  const name = section.childSubReportName ?? "";
  if (name.length === 0) return undefined;
  const components = csComponentList(report);
  if (components.has(name)) {
    const item = components.get(name);
    return { subReport: item instanceof SubReport ? item : undefined };
  }
  let found: { subReport: SubReport | undefined } | undefined = undefined;
  const upper = csToUpper(name);
  for (const [key, item] of components) if (csToUpper(key) === upper) found = { subReport: item instanceof SubReport ? item : undefined };
  return found;
}

/**
 * The names of the subreports are compared without letter case: the reader leaves the name a section
 * has of its child in upper case, and the one of the subreport as it is written.
 */
export function sameSubReportName(name: string | undefined | null, other: string | undefined | null): boolean {
  return !!name && !!other && csToUpper(name) === csToUpper(other);
}

/** The subreport linked to a section, while the section keeps the name it was linked with. */
function linkedChild(section: Section): SubReport | undefined {
  const link = childSubReports.get(section);
  return link && link.name === (section.childSubReportName ?? "") ? link.subReport : undefined;
}

function prints(section: Section, child: SubReport): boolean {
  return linkedChild(section) === child || sameSubReportName(section.childSubReportName, child.name);
}

/** The sections that print a subreport. */
export function sectionsOfChild(report: Report, child: SubReport): Section[] {
  return report.subReports.flatMap((subReport) => subReport.sections.filter((section) => prints(section, child)));
}

/**
 * BaseReport.SetParent: the parent of a child subreport is the section that prints it, of the ones
 * that stay. Without any it is a main subreport.
 */
function setParent(report: Report, child: SubReport, stays: (section: Section) => boolean): void {
  for (const subReport of report.subReports) {
    for (const section of subReport.sections) {
      if (stays(section) && prints(section, child)) {
        setParentSubReport(child, subReport);
        setParentSection(child, section);
        child.parentSub = csToUpper(subReport.name);
        child.parentSec = csToUpper(section.name);
        return;
      }
    }
  }
  setParentSubReport(child, undefined);
  setParentSection(child, undefined);
  child.parentSub = "";
  child.parentSec = "";
}

/**
 * BaseReport.UnlinkSubReport: removes the links with a subreport that is going to be deleted. The
 * sections that print it do not print any subreport, and the ones it prints become main subreports
 * (unless another section prints them): a report saved with a link to a deleted subreport does not
 * open. `unlinked` is told each section before it loses its child, for the undo history.
 */
export function unlinkSubReport(report: Report, subReport: SubReport, unlinked?: (section: Section) => void): void {
  for (const other of report.subReports) {
    for (const section of other.sections) {
      if (!prints(section, subReport)) continue;
      unlinked?.(section);
      section.childSubReportName = "";
      childSubReports.delete(section);
    }
  }
  for (const child of report.subReports) {
    const parentSection = getParentSection(child);
    if (
      getParentSubReport(child) === subReport ||
      sameSubReportName(child.parentSub, subReport.name) ||
      (parentSection !== undefined && subReport.sections.includes(parentSection))
    )
      setParent(report, child, (section) => !subReport.sections.includes(section));
  }
}

/**
 * BaseReport.UnlinkSection: a section is going to be deleted, and the subreport it prints becomes a
 * main one, unless another section prints it.
 */
export function unlinkSection(report: Report, section: Section): void {
  for (const child of report.subReports) {
    if (getParentSection(child) === section || sameSubReportName(child.parentSec, section.name))
      setParent(report, child, (other) => other !== section);
  }
}

/** The name of the child subreport each section has, for relinkSubReports. */
export function childSubReportNames(report: Report): Map<Section, string> {
  const names = new Map<Section, string>();
  for (const subReport of report.subReports) for (const section of subReport.sections) names.set(section, section.childSubReportName ?? "");
  return names;
}

/**
 * BaseReport.RelinkSubReports, after an undo or a redo, that change the names and create the
 * subreports and the sections again: links each section to the subreport it prints and each child to
 * its parent, with the objects that are in the report. `before` are the names before the operations:
 * a section they did not change keeps its subreport, whose name may be another one now.
 */
export function relinkSubReports(report: Report, before: Map<Section, string>): void {
  const children = new Set<SubReport>();
  for (const subReport of report.subReports) {
    for (const section of subReport.sections) {
      const name = section.childSubReportName ?? "";
      const last = childSubReports.get(section)?.subReport;
      if (last) children.add(last);
      const linked = linkedChild(section);
      if (linked && report.subReports.includes(linked) && before.get(section) === name) {
        if (!sameSubReportName(name, linked.name)) section.childSubReportName = csToUpper(linked.name);
        setChildSubReport(section, linked);
        continue;
      }
      const child = report.subReports.find((s) => sameSubReportName(name, s.name));
      if (child) {
        children.add(child);
        setChildSubReport(section, child);
      } else childSubReports.delete(section);
    }
  }
  for (const child of report.subReports) {
    const parent = getParentSubReport(child);
    const parentSection = getParentSection(child);
    const linked = parent !== undefined && parentSection !== undefined && report.subReports.includes(parent) && parent.sections.includes(parentSection);
    if (linked && prints(parentSection, child)) continue;
    // One with a parent in the report that no section printed, before nor now, is left as its file has it
    const parentSub = child.parentSub ?? "";
    const lost = parent !== undefined ? !linked : parentSub.length > 0 && !report.subReports.some((s) => sameSubReportName(parentSub, s.name));
    if (lost || children.has(child)) setParent(report, child, () => true);
  }
}

/**
 * BaseReport.UpdateReferences, what the designer's server does to a report it receives as JSON:
 * removes the datasets and connections whose alias repeats one before it, links every section to
 * its subreport (so that the writer saves its SUBREPORT, as C# does) and to the subreport its
 * ChildSubReportName names.
 */
export function updateReferences(report: Report): Report {
  // C# parity: a SortedList by alias, the first one is kept (removed in place).
  removeRepeatedAliases(report.dataInfo);
  removeRepeatedAliases(report.databaseInfo);
  for (const subReport of report.subReports) {
    for (const section of subReport.sections) {
      setSectionSubReport(section, subReport);
      // C# parity: a name that names nothing leaves the link as it was.
      const child = resolveChildSubReport(report, section);
      if (child !== undefined) setChildSubReport(section, child.subReport);
      // The links the JSON does not carry, as the XML reader sets them (the parent subreport is
      // what makes a subreport a child when the report runs)
      if ((section.childSubReportName ?? "").length > 0) {
        const linked = childSubReports.get(section)?.subReport;
        if (linked) {
          setParentSubReport(linked, subReport);
          setParentSection(linked, section);
        }
      }
    }
  }
  return report;
}

function removeRepeatedAliases(list: { alias: string }[]): void {
  const aliases = new Set<string>();
  let i = 0;
  while (i < list.length) {
    if (aliases.has(list[i].alias)) list.splice(i, 1);
    else {
      aliases.add(list[i].alias);
      i++;
    }
  }
}
