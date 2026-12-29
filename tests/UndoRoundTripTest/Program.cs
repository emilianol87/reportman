using System.Reflection;
using System.Text;
using Reportman.Drawing;
using Reportman.Reporting;
using Reportman.Reporting.Design;

// Everything a report saves comes back when a deletion is undone: the .rep is written, something is deleted (or a
// subreport renamed), undone and written again, and it is the same document; also after a redo and another undo, and
// from the file, saved with its history. test/undo-round-trip.test.ts does it with the TypeScript engine.
// Exit code 0 when every check passes.

int failures = 0;

void Check(string difference, string name)
{
    Console.WriteLine((difference.Length == 0 ? "[PASS] " : "[FAIL] ") + name + (difference.Length == 0 ? "" : " -> " + difference));
    if (difference.Length > 0) failures++;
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

// The .rep without the undo history, that is another one after each step
string Rep(Report report)
{
    var history = report.UndoCue;
    report.UndoCue = null;
    try { return Encoding.UTF8.GetString(Write(report)); }
    finally { report.UndoCue = history; }
}

string Difference(string expected, string actual)
{
    string[] a = expected.Split('\n'), b = actual.Split('\n');
    var lines = a.Length != b.Length
        ? a.Except(b).Concat(b.Except(a)).Prepend($"{a.Length} lines and now {b.Length}")
        : a.Zip(b).Where(pair => pair.First != pair.Second).Select(pair => pair.First.Trim() + " => " + pair.Second.Trim());
    return string.Join(" | ", lines.Take(12));
}

// What gives an item its place in the report, or is not a value a user edits
string[] structure = { "Name", "SectionType", "GroupName", "ChildSubReportName", "SubReportName", "ParentSub", "ParentSec", "Alias", "RightToLeft", "BidiMode" };

// Another value than the one a new item has, for every value of its class: one that is not recorded is lost
void Fill(ReportItem item)
{
    var members = item.GetType().GetProperties(BindingFlags.Public | BindingFlags.Instance).Where(p => p.CanWrite && p.GetIndexParameters().Length == 0)
        .Select(p => (p.Name, Type: p.PropertyType, Get: (Func<object>)(() => p.GetValue(item)), Set: (Action<object>)(v => p.SetValue(item, v))))
        .Concat(item.GetType().GetFields(BindingFlags.Public | BindingFlags.Instance).Where(f => !f.IsInitOnly)
            .Select(f => (f.Name, Type: f.FieldType, Get: (Func<object>)(() => f.GetValue(item)), Set: (Action<object>)(v => f.SetValue(item, v)))));
    foreach (var member in members.ToList())
    {
        if (structure.Contains(member.Name)) continue;
        object value = member.Get();
        if (value is bool flag) member.Set(!flag);
        else if (value is Enum) member.Set(Enum.GetValues(member.Type).Cast<object>().First(v => !v.Equals(value)));
        else if (value is int or short or long or double or decimal) member.Set(Convert.ChangeType(Convert.ToDouble(value) == 1 ? 2 : 1, member.Type));
        else if (member.Name == "StreamBase64") member.Set("QUJD");
        else if (member.Name == "SeriesColorsText") member.Set("255\r\n65280");
        else if (member.Type == typeof(string)) member.Set((item.Name + "_" + member.Name).ToUpper());
        else if (member.Type == typeof(Strings)) member.Set(new Strings { member.Name + "1", member.Name + "2" });
    }
    // ReportBatchEditor wants the same one in the header and the footer of a group
    if (item is Section section) section.ChangeExpression = "D1.CUSTOMER";
    if (item is PrintItemText text) text.BidiModes = new Strings { "BidiPartial", "BidiFull" };
}

string[] components = { "TRPLABEL", "TRPEXPRESSION", "TRPSHAPE", "TRPIMAGE", "TRPCHART", "TRPBARCODE" };

SubReport AddSubReport(Report report, int n, string name)
{
    var subreport = new SubReport { Name = name, Alias = "D" + n, Report = report };
    void AddSection(string suffix, SectionType type, string group = "")
    {
        var section = new Section { Name = "TRPSECTION" + n + suffix, SectionType = type, GroupName = group, SubReport = subreport, SubReportName = name, Report = report };
        foreach (string className in components)
        {
            var item = (PrintPosItem)BaseReport.NewComponentByClassName(className);
            (item.Name, item.Report, item.Section) = (className + n + suffix, report, section);
            section.Components.Add(item);
            report.Components[item.Name] = item;
        }
        subreport.Sections.Add(section);
        report.Components[section.Name] = section;
    }
    AddSection("1", SectionType.PageHeader);
    AddSection("2", SectionType.GroupHeader, "G");
    AddSection("3", SectionType.Detail);
    AddSection("4", SectionType.Detail);
    AddSection("5", SectionType.GroupFooter, "G");
    AddSection("6", SectionType.PageFooter);
    report.SubReports.Add(subreport);
    report.Components[name.ToUpper()] = subreport;
    return subreport;
}

// A report with every class of item, none of its values the one of a new item, as it is read from its file
Report Build()
{
    var report = new Report();
    var database = new DatabaseInfo { Name = "TRPDATABASEINFOITEM1", Report = report };
    report.DatabaseInfo.Add(database);
    report.Components[database.Name] = database;
    for (int n = 1; n <= 3; n++)
    {
        var data = new DataInfo { Name = "TRPDATAINFOITEM" + n, Report = report };
        report.DataInfo.Add(data);
        report.Components[data.Name] = data;
        var param = new Param { Name = "TRPPARAM" + n, Report = report };
        report.Params.Add(param);
        report.Components[param.Name] = param;
    }
    var subreports = new[] { AddSubReport(report, 1, "TRPSUBREPORT1"), AddSubReport(report, 2, "SubInformeFechas"), AddSubReport(report, 3, "TRPSUBREPORT3") };
    foreach (ReportItem item in report.Components.Values.ToList())
        Fill(item);
    database.Alias = "BASE";
    for (int i = 0; i < 3; i++)
    {
        DataInfo data = report.DataInfo[i];
        (data.Alias, data.DatabaseAlias, data.DataSource) = ("D" + (i + 1), "BASE", i == 1 ? "D1" : "");
        Param param = report.Params[i];
        (param.Alias, param.ParamType, param.Value) = ("P" + (i + 1), ParamType.String, "value " + i);
        param.Datasets = i == 0 ? new Strings { "D1", "D2" } : new Strings { "D" + i };
        if (i == 0) continue;
        // The detail of a subreport prints the next one
        Section detail = subreports[i - 1].Sections[2];
        (detail.ChildSubReport, detail.ChildSubReportName) = (subreports[i], subreports[i].Name.ToUpper());
        (subreports[i].ParentSubReport, subreports[i].ParentSection) = (subreports[i - 1], detail);
    }
    return Read(Write(report));
}

// The names of the list that are not the one of their item, and the items of the list that are not in the report
string WrongComponents(Report report)
{
    var sections = report.SubReports.SelectMany(s => s.Sections);
    var items = report.DatabaseInfo.Cast<ReportItem>().Concat(report.DataInfo).Concat(report.Params.Cast<Param>()).Concat(report.SubReports)
        .Concat(sections).Concat(sections.SelectMany(s => s.Components)).ToHashSet();
    return string.Join(" ", report.Components.Where(pair => pair.Key != pair.Value.Name.ToUpper() || !items.Contains(pair.Value)).Select(pair => pair.Key));
}

void RoundTrip(string name, Action<Report> change)
{
    Report report = Build();
    string before = Rep(report);
    change(report);
    string after = Rep(report);
    Check(after == before ? "nothing changed" : "", name);
    Report opened = Read(Write(report));
    foreach (var (way, target) in new[] { ("", report), (", from the file", opened) })
    {
        for (int turn = 1; turn <= 2; turn++)
        {
            target.UndoCue.Undo(target);
            Check(Difference(before, Rep(target)), $"{name}{way}, undone {turn}");
            Check(WrongComponents(target), $"{name}{way}, undone {turn}: the list of components");
            target.UndoCue.Redo(target);
            Check(Difference(after, Rep(target)), $"{name}{way}, redone {turn}");
            Check(WrongComponents(target), $"{name}{way}, redone {turn}: the list of components");
        }
    }
}

ReportItem Item(Report report, string name) => report.Components[name.ToUpper()];

foreach (string name in components.Select(c => c + "13").Concat(new[] {
    "TRPSECTION11", "TRPSECTION12", "TRPSECTION13", "TRPSECTION14", "TRPSECTION15", "TRPSUBREPORT1", "SubInformeFechas", "TRPSUBREPORT3",
    "TRPPARAM1", "TRPPARAM2", "TRPDATAINFOITEM1", "TRPDATAINFOITEM2", "TRPDATABASEINFOITEM1" }))
{
    RoundTrip(name, r => r.DeleteItem(Item(r, name), r.UndoCue.GetGroupId()));
    // It does not delete a dataset that a subreport reads
    if (name.StartsWith("TRPDATAINFO")) continue;
    RoundTrip(name + " with ReportBatchEditor", r =>
    {
        var result = new ReportBatchEditor().Apply(r, new[] { new ReportBatchOperation { Type = ReportBatchOperationType.RemoveObject, TargetName = Item(r, name).Name } });
        foreach (var issue in result.Issues) Console.WriteLine("       " + issue.Code + ": " + issue.Message);
    });
}
RoundTrip("several items of a section", r =>
{
    int group = r.UndoCue.GetGroupId();
    foreach (string name in new[] { "TRPIMAGE13", "TRPLABEL13", "TRPBARCODE13" }) r.DeleteItem(Item(r, name), group);
});
{
    Report report = Build();
    report.DeleteItem(Item(report, "TRPSECTION12"), report.UndoCue.GetGroupId());
    string left = string.Join(" ", report.SubReports[0].Sections.Select(s => s.Name + ":" + s.Components.Count));
    Check(left == "TRPSECTION11:6 TRPSECTION13:6 TRPSECTION14:6 TRPSECTION16:6" ? "" : left, "a group leaves the items of the other sections");
}
// Renamed as the web designer records it: the subreport and what its section says of it
foreach (string name in new[] { "Lineas", "OTRO" })
{
    RoundTrip("renamed as " + name, r =>
    {
        int group = r.UndoCue.GetGroupId();
        SubReport child = r.SubReports[1];
        Section section = r.SubReports[0].Sections[2];
        r.UndoCue.AddOperation(new ChangeObjectOperation(OperationType.Rename, group) { ComponentClass = child.ClassName, ComponentName = name, OldParentName = child.Name }, r);
        var modify = new ChangeObjectOperation(OperationType.Modify, group) { ComponentClass = section.ClassName, ComponentName = section.Name };
        modify.AddProperty("childSubreportName", PropertyType.String, section.ChildSubReportName, name.ToUpper());
        r.UndoCue.AddOperation(modify, r);
        r.DeleteComponent(child);
        child.Name = name;
        r.Components[name.ToUpper()] = child;
        section.ChildSubReportName = name.ToUpper();
    });
}

// Added, that a redo creates again
foreach (var (className, parent) in new[] { ("TRPSECTION", "SubInformeFechas"), ("TRPLABEL", "TRPSECTION14") })
{
    RoundTrip(className + " added", r =>
    {
        var operation = new ReportBatchOperation { Type = ReportBatchOperationType.AddObject, ObjectClass = className, ParentName = parent, InsertIndex = 3, TargetName = "Added" };
        if (className == "TRPSECTION") operation.Properties.Add(new ReportBatchProperty { PropertyName = "SectionType", Value = "Detail" });
        var result = new ReportBatchEditor().Apply(r, new[] { operation });
        foreach (var issue in result.Issues) Console.WriteLine("       " + issue.Code + ": " + issue.Message);
    });
}

Console.WriteLine(failures == 0 ? "ALL PASSED" : failures + " FAILED");
return failures == 0 ? 0 : 1;
