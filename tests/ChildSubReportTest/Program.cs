using System.Text;
using Reportman.Drawing;
using Reportman.Reporting;
using Reportman.Reporting.Design;

// A subreport that prints another one (a section with its ChildSubReport) when one of the two, or that section, is
// deleted: with BaseReport.DeleteItem, ExternalReport.DeleteSubReport and ReportBatchEditor, and undone and redone. At
// each step the report is saved and read again: it opens, with the child subreports it should have.
// Exit code 0 when every check passes.

int failures = 0;

void Check(bool condition, string name, string detail = "")
{
    Console.WriteLine((condition ? "[PASS] " : "[FAIL] ") + name + (condition || detail.Length == 0 ? "" : " -> " + detail));
    if (!condition) failures++;
}

Report Read(byte[] bytes)
{
    var report = new Report();
    report.LoadFromStream(new MemoryStream(bytes));
    report.UndoCue ??= new UndoCue();
    return report;
}

byte[] Write(Report report)
{
    using var stream = new MemoryStream();
    report.SaveToStream(stream, StreamVersion.V2);
    return stream.ToArray();
}

// A main subreport, its child and the child of that one; the names of the children as given
Report Build(string child, string grandchild)
{
    var report = new Report();
    report.CreateNew();
    SubReport parent = report.SubReports[0];
    foreach (string name in new[] { child, grandchild })
    {
        SubReport added = report.AddSubReport();
        report.Components.Remove(added.Name.ToUpper());
        added.Name = name;
        report.Components[name.ToUpper()] = added;
        Section section = parent.Sections[parent.FirstDetail];
        section.ChildSubReport = added;
        section.ChildSubReportName = name;
        added.ParentSubReport = parent;
        added.ParentSection = section;
        parent = added;
    }
    // With a group each one: its header and its footer are deleted together
    for (int i = 0; i < report.SubReports.Count; i++)
        report.SubReports[i].AddGroup("G" + i);
    return Read(Write(report));
}

// The subreports of a report and what prints each one: "TRPSUBREPORT1; Child<TRPSUBREPORT1/TRPSECTION1"
string Tree(Report report)
{
    var text = new List<string>();
    foreach (SubReport subreport in report.SubReports)
    {
        var printed = new List<string>();
        foreach (SubReport other in report.SubReports)
            foreach (Section section in other.Sections)
            {
                if (section.ChildSubReport == subreport)
                    printed.Add(other.Name + "/" + section.Name);
            }
        text.Add(subreport.Name + (printed.Count > 0 ? "<" + string.Join(",", printed) : ""));
    }
    return string.Join("; ", text);
}

// What is wrong in the links of a report: objects or names of what is not in it, and parents that do not match
string Broken(Report report)
{
    var problems = new List<string>();
    var sections = report.SubReports.SelectMany(s => s.Sections).ToList();
    bool Exists(string name) => report.SubReports.Any(s => string.Equals(s.Name, name, StringComparison.OrdinalIgnoreCase));
    foreach (Section section in sections)
    {
        if (section.ChildSubReport != null && !report.SubReports.Contains(section.ChildSubReport)) problems.Add(section.Name + " prints a deleted object");
        if (section.ChildSubReportName.Length > 0 && !Exists(section.ChildSubReportName)) problems.Add(section.Name + " names " + section.ChildSubReportName);
        if (section.ChildSubReport == null != (section.ChildSubReportName.Length == 0)) problems.Add(section.Name + " has a name or an object, not both");
        if (section.ChildSubReport != null && (section.ChildSubReport.ParentSection != section || !section.ChildSubReport.ParentSubReport.Sections.Contains(section)))
            problems.Add(section.ChildSubReport.Name + " has another parent");
    }
    foreach (SubReport subreport in report.SubReports)
    {
        bool printed = sections.Any(s => s.ChildSubReport == subreport);
        if (!printed && (subreport.ParentSubReport != null || subreport.ParentSection != null || subreport.ParentSub.Length > 0 || subreport.ParentSec.Length > 0))
            problems.Add(subreport.Name + " is a main one with a parent");
        if (!report.Components.Values.Contains(subreport)) problems.Add(subreport.Name + " is not in the components");
    }
    foreach (ReportItem item in report.Components.Values)
    {
        if (item is SubReport deleted && !report.SubReports.Contains(deleted)) problems.Add("the components have the deleted " + deleted.Name);
    }
    return string.Join("; ", problems);
}

void Step(string name, Report report, string expected)
{
    Check(Tree(report) == expected, name, Tree(report) + "   and not   " + expected);
    string broken = Broken(report);
    Check(broken.Length == 0, name + ": its links", broken);
    try
    {
        byte[] saved = Write(report);
        Report again = Read(saved);
        Check(Tree(again) == expected && Broken(again).Length == 0, name + ": saved and read", Tree(again) + " " + Broken(again));
        // Without the history, whose group counter is not read
        var history = report.UndoCue;
        report.UndoCue = again.UndoCue = null;
        Check(Encoding.UTF8.GetString(Write(report)) == Encoding.UTF8.GetString(Write(again)), name + ": saved again is the same");
        report.UndoCue = history;
    }
    catch (Exception ex)
    {
        Check(false, name + ": saved and read", ex.GetType().Name + ": " + ex.Message);
    }
}

foreach (var (child, grandchild) in new[] { ("TRPSUBREPORT2", "TRPSUBREPORT3"), ("SubInformeFechas", "SubInformeLineas") })
{
    const string First = "TRPSUBREPORT1";
    string whole = Tree(Build(child, grandchild));
    Step(child + ", as built", Build(child, grandchild), whole);
    string Printer(int index) => Build(child, grandchild).SubReports[index].Sections.First(s => s.ChildSubReport != null).Name;
    string s1 = Printer(0), s2 = Printer(1);
    // What is deleted, and what is left: the children of what is deleted become main subreports
    var cases = new (string What, Func<Report, ReportItem> Item, string Left)[]
    {
        ("the last child", r => r.SubReports[2], $"{First}; {child}<{First}/{s1}"),
        ("a child with a child", r => r.SubReports[1], $"{First}; {grandchild}"),
        ("the parent", r => r.SubReports[0], $"{child}; {grandchild}<{child}/{s2}"),
    };
    foreach (var (what, item, left) in cases)
    {
        Report report = Build(child, grandchild);
        ExternalReport.DeleteSubReport(report, (SubReport)item(report));
        Step($"{child}, ExternalReport.DeleteSubReport of {what}", report, left);
        foreach (string way in new[] { "DeleteItem", "ReportBatchEditor" })
        {
            report = Build(child, grandchild);
            string name = $"{child}, {way} of {what}";
            if (way == "DeleteItem")
                report.DeleteItem(item(report), report.UndoCue.GetGroupId());
            else
            {
                var result = new ReportBatchEditor().Apply(report, new[] { new ReportBatchOperation { Type = ReportBatchOperationType.RemoveObject, TargetName = item(report).Name } });
                Check(result.UndoOperations.Count > 0 || report.UndoCue.UndoOperations.Count > 0, name + ": it can be undone");
            }
            Step(name, report, left);
            for (int turn = 1; turn <= 2; turn++)
            {
                report.UndoCue.Undo(report);
                Step($"{name}, undone {turn}", report, whole);
                report.UndoCue.Redo(report);
                Step($"{name}, redone {turn}", report, left);
            }
            // The history is saved with the report: undone in the one read again
            Report later = Read(Write(report));
            later.UndoCue.Undo(later);
            Step(name + ", undone after saving", later, whole);
        }
    }
    {
        // Only the section that prints the child, with another detail so that the subreport can lose it
        Report report = Build(child, grandchild);
        Section extra = report.SubReports[0].AddDetail();
        Section section = report.SubReports[0].Sections.First(s => s.ChildSubReport != null);
        string left = $"{First}; {child}; {grandchild}<{child}/{s2}";
        report.DeleteItem(section, report.UndoCue.GetGroupId());
        Step(child + ", the section that prints it", report, left);
        report.UndoCue.Undo(report);
        Step(child + ", the section undone", report, whole);
        report.UndoCue.Redo(report);
        Step(child + ", the section redone", report, left);
    }
    {
        // A group whose header prints the child
        Report report = Build(child, grandchild);
        SubReport main = report.SubReports[0];
        Section detail = main.Sections.First(s => s.ChildSubReport != null), header = main.Sections.First(s => s.SectionType == SectionType.GroupHeader);
        (header.ChildSubReport, header.ChildSubReportName) = (detail.ChildSubReport, detail.ChildSubReportName);
        (detail.ChildSubReport, detail.ChildSubReportName) = (null, "");
        report = Read(Write(report));
        string before = Tree(report), left = $"{First}; {child}; {grandchild}<{child}/{s2}";
        int sections = report.SubReports[0].Sections.Count;
        report.DeleteItem(report.SubReports[0].Sections.First(s => s.SectionType == SectionType.GroupHeader), report.UndoCue.GetGroupId());
        Step(child + ", the group that prints it", report, left);
        for (int turn = 1; turn <= 2; turn++)
        {
            report.UndoCue.Undo(report);
            Step($"{child}, the group undone {turn}", report, before);
            Check(report.SubReports[0].Sections.Count == sections, $"{child}, the group undone {turn}: its header and its footer");
            report.UndoCue.Redo(report);
            Step($"{child}, the group redone {turn}", report, left);
            Check(report.SubReports[0].Sections.Count == sections - 2, $"{child}, the group redone {turn}: without its header nor its footer");
        }
    }
    {
        // Another child chosen in the inspector, and undone: the name and the object change together
        Report report = Build(child, grandchild);
        Section section = report.SubReports[1].Sections.First(s => s.ChildSubReport != null);
        var operation = new ChangeObjectOperation(OperationType.Modify, report.UndoCue.GetGroupId()) { ComponentName = section.Name, ComponentClass = section.ClassName };
        operation.AddProperty("childSubReportName", PropertyType.String, section.ChildSubReportName, "");
        report.UndoCue.AddOperation(operation, report);
        section.ChildSubReportName = "";
        section.ChildSubReport = null;
        report.UndoCue.Undo(report);
        Step(child + ", no child chosen, undone", report, whole);
        report.UndoCue.Redo(report);
        Step(child + ", no child chosen, redone", report, $"{First}; {child}<{First}/{s1}; {grandchild}");
    }
    {
        // A renamed child: undoing it does not lose the link
        Report report = Build(child, grandchild);
        SubReport renamed = report.SubReports[1];
        var operation = new ChangeObjectOperation(OperationType.Rename, report.UndoCue.GetGroupId()) { ComponentName = "OTRO", OldParentName = renamed.Name, ComponentClass = renamed.ClassName };
        report.Components.Remove(renamed.Name.ToUpper());
        renamed.Name = "OTRO";
        report.Components["OTRO"] = renamed;
        report.UndoCue.AddOperation(operation, report);
        report.UndoCue.Undo(report);
        Check(Tree(report) == whole, child + ", renamed and undone", Tree(report));
        Check(Tree(Read(Write(report))) == whole, child + ", renamed, undone and saved");
    }
}

Console.WriteLine(failures == 0 ? "ALL PASSED" : failures + " FAILED");
return failures == 0 ? 0 : 1;
