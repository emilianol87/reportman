import { Report, ReportItem, Section, SectionType, SubReport } from "@reportman/lib";
import { TranslationService } from "../services/translator.service";
import { DesignUtils } from "./design-utils";
import { DesignerInterfaceSection } from "./designer-interface-section";

/**
 * The child subreport of a section: the inspector shows the name of the subreport as a person reads it,
 * and the section keeps the name of the subreport in upper case, as the reader of the .rep leaves it.
 */
describe("the child subreport of a section", () => {
  const translator = new TranslationService();
  const inspector = { refreshSubReport: () => undefined };

  function build(child: string) {
    const report = new Report();
    for (const name of ["TRPSUBREPORT1", "SubInformeFechas"]) {
      const subreport = new SubReport();
      subreport.className = "TRPSUBREPORT";
      subreport.name = name;
      report.subReports.push(subreport);
    }
    const section = new Section();
    section.className = "TRPSECTION";
    section.name = "TRPSECTION1";
    section.sectionType = SectionType.Detail;
    section.childSubReportName = child;
    report.subReports[0].sections.push(section);
    const inter = new DesignerInterfaceSection(report, new Map<number, ReportItem>([[0, section]]), inspector, translator);
    const listed = () => {
      const names: string[] = [];
      const values: any[] = [];
      inter.GetProperties(names, [], [], values, [], []);
      return values[names.indexOf("childSubReportName")];
    };
    return { report, section, inter, listed };
  }

  it("is shown as the subreport is written", () => {
    const { report, section, inter, listed } = build("SUBINFORMEFECHAS");
    expect(inter.GetProperty("childSubReportName")).toBe("SubInformeFechas");
    expect(listed()).toBe("SubInformeFechas");
    // And in the tree, next to the name of the section
    expect(DesignUtils.getSectionDisplayName(report, section, true, translator)).toContain("(SubInformeFechas)");
  });

  it("is kept as the name of the subreport, not as the text of the list", () => {
    const { section, inter, listed } = build("");
    const shown = DesignUtils.getSubreportDisplayName("TRPSUBREPORT1", translator, false);
    expect(shown).not.toBe("TRPSUBREPORT1");
    inter.SetProperty("childSubReportName", shown);
    expect(section.childSubReportName).toBe("TRPSUBREPORT1");
    expect(inter.GetProperty("childSubReportName")).toBe(shown);
    expect(listed()).toBe(shown);
    inter.SetProperty("childSubReportName", "SubInformeFechas");
    expect(section.childSubReportName).toBe("SUBINFORMEFECHAS");
  });

  it("is none when the blank is chosen, or something that is not in the list", () => {
    const { section, inter, listed } = build("SUBINFORMEFECHAS");
    inter.SetProperty("childSubReportName", "");
    expect(section.childSubReportName).toBe("");
    expect(listed()).toBe("");
    inter.SetProperty("childSubReportName", "NOPE");
    expect(section.childSubReportName).toBe("");
  });
});
