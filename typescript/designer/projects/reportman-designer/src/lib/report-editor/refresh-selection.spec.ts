import { Report, ReportItem, Section, SectionType, SubReport, UndoCue, hydrateReport } from "@reportman/lib";
import { ReportStructureTreeComponent } from "../report-structure-tree/report-structure-tree.component";
import { CanvasService } from "../services/canvas.service";
import { ReportEditorComponent } from "./report-editor.component";

/**
 * What the editor shows after a deletion, an undo or a redo: they take items out of the report or create them again, so
 * the subreport on the canvas and the selected item have to be the ones of the report. The editor and the structure
 * tree without their templates, on a canvas that draws nothing.
 */
describe("the editor after a deletion, an undo or a redo", () => {
  const section = (name: string, sectionType: SectionType, groupName = "", childSubReportName = "") => ({
    className: "TRPSECTION", name, sectionType, groupName, childSubReportName,
    components: [{ className: "TRPLABEL", name: "LABEL_" + name }],
  });

  // The tree looks for its nodes with it, and jsdom does not have it
  beforeAll(() => vi.stubGlobal("CSS", { escape: String }));
  afterAll(() => vi.unstubAllGlobals());

  function open() {
    const report = hydrateReport({
      dataInfo: [{ className: "TRPDATAINFOITEM", name: "TRPDATAINFOITEM1", alias: "DATOS" }],
      databaseInfo: [],
      params: [{ className: "TRPPARAM", name: "TRPPARAM1", alias: "PARAM" }],
      subReports: [
        { className: "TRPSUBREPORT", name: "TRPSUBREPORT1", alias: "", sections: [section("CABECERA", SectionType.GroupHeader, "G"), section("DETALLE", SectionType.Detail, "", "HIJO"), section("PIE", SectionType.GroupFooter, "G")] },
        { className: "TRPSUBREPORT", name: "Hijo", alias: "", sections: [section("DETALLEHIJO", SectionType.Detail)] },
      ],
    } as never);
    report.undoCue = new UndoCue();
    const canvasService = new CanvasService();
    canvasService.canvas = { discardActiveObject: () => undefined, requestRenderAll: () => undefined, setActiveObject: () => undefined, getActiveObject: () => undefined, getActiveObjects: () => [], getObjects: () => [] } as never;
    const drawn: SubReport[] = [];
    const editor = Object.assign(Object.create(ReportEditorComponent.prototype), {
      report,
      canvasService,
      canvas: canvasService.canvas,
      reportDesign: { subreportEditor: { subReport: report.subReports[0], sectionEditors: [] } },
      selectSubReport(subReport: SubReport) {
        drawn.push(subReport);
        this.reportDesign.subreportEditor = { subReport, sectionEditors: [] };
      },
    });
    canvasService.selectionChanged.subscribe(() => editor.selectionChanged());
    const translator = { TranslateStr: String, t: String };
    const answers = { pedirConfirmacion: async () => true };
    const tree = new ReportStructureTreeComponent(translator as never, canvasService, {} as never, answers as never, {} as never, { detectChanges: () => undefined } as never, { nativeElement: { querySelector: () => null } } as never, null, null);
    tree.report = report;
    tree.reportEditor = editor;
    const item = (name: string) => report.components.get(name) as ReportItem;
    const visible = () => editor.reportDesign.subreportEditor.subReport as SubReport;
    const step = async (action: () => unknown) => {
      vi.useFakeTimers();
      try {
        await action();
        vi.runAllTimers();
      } finally {
        vi.useRealTimers();
      }
      // Nothing that is not in the report, whatever was done
      expect(report.subReports).toContain(visible());
      if (drawn.length > 0) expect(drawn[drawn.length - 1]).toBe(visible());
      for (const selected of [canvasService.selectedItem, tree.selectedItem, editor.activeSection]) {
        if (selected) expect(report.currentItem(selected as ReportItem)).toBe(selected);
      }
    };
    return { report, canvasService, tree: tree as any, editor, item, visible, step };
  }

  it.each(["CABECERA", "TRPPARAM1", "TRPDATAINFOITEM1"])("%s deleted from the tree is not selected any more", async (name) => {
    const { canvasService, tree, editor, item, visible, step, report } = open();
    canvasService.selectItem(item(name));
    await step(() => tree.deleteItem(item(name)));
    expect(canvasService.selectedItem).toBeUndefined();
    expect(tree.selectedItem).toBeUndefined();
    await step(() => editor.undoClick());
    expect(visible()).toBe(report.subReports[0]);
    // Selected, and redone and undone: the new one
    canvasService.selectItem(item(name));
    await step(() => editor.redoClick());
    expect(canvasService.selectedItem).toBeUndefined();
  });

  it("the visible subreport deleted leaves another one, and undone and redone too", async () => {
    const { report, canvasService, tree, editor, item, visible, step } = open();
    const child = item("HIJO");
    canvasService.selectItem(child);
    expect(visible()).toBe(child);
    await step(() => tree.deleteItem(child));
    expect(visible()).toBe(report.subReports[0]);
    expect(canvasService.selectedItem).toBeUndefined();
    await step(() => editor.undoClick());
    expect(item("HIJO")).not.toBe(child);
    canvasService.selectItem(item("HIJO"));
    expect(visible()).toBe(item("HIJO"));
    await step(() => editor.redoClick());
    expect(visible()).toBe(report.subReports[0]);
    expect(canvasService.selectedItem).toBeUndefined();
  });

  it("what an undo and a redo create again is the new one with the same name", async () => {
    const { report, canvasService, tree, editor, item, visible, step } = open();
    // Shown and selected as they were before being created again
    for (const name of ["HIJO", "DETALLEHIJO", "LABEL_DETALLEHIJO"]) {
      const old = item(name);
      const child = item("HIJO") as SubReport;
      canvasService.selectItem(old);
      const group = report.undoCue!.getGroupId();
      report.deleteItem(child, group);
      report.undoCue!.undo(report);
      expect(visible()).toBe(child);
      await step(() => editor.afterUndoDo([]));
      expect(visible()).toBe(item("HIJO"));
      expect(canvasService.selectedItem).toBe(item(name));
      expect(canvasService.selectedItem).not.toBe(old);
    }
    expect(tree.selectedItem).toBe(item("DETALLEHIJO") as Section);
  });

  it("renames a subreport and what its section says of it in one undo step", async () => {
    const { report, tree, editor, item, step } = open();
    const detail = item("DETALLE") as Section;
    tree.editingSubreportName = item("HIJO");
    tree.editingName = " Lineas ";
    tree.subReportNameEnter();
    expect(report.subReports[1].name).toBe("Lineas");
    expect(detail.childSubReportName).toBe("LINEAS");
    expect(Report.subreportByName(report, detail.childSubReportName)).toBe(report.subReports[1]);
    expect(report.components.has("HIJO")).toBe(false);
    expect(tree.editingSubreportName).toBeUndefined();
    await step(() => editor.undoClick());
    expect(report.subReports[1].name).toBe("Hijo");
    expect(detail.childSubReportName).toBe("HIJO");
    expect(report.undoCue!.undoOperations.length).toBe(0);
    expect(report.components.has("LINEAS")).toBe(false);
  });
});
