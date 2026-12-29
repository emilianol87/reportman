#region Copyright
/*
 *  Report Manager:  Database Reporting tool for .Net and Mono
 *
 *     This Source Code Form is subject to the terms of the Mozilla
 *     Public License, v. 2.0. If a copy of the MPL was not distributed
 *     with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 *
 *  Copyright (c) 1994 - 2026 Toni Martir (toni@reportman.es)
 *  All Rights Reserved.
*/
#endregion

using Reportman.Drawing;
using Reportman.Drawing.Forms;
using Reportman.Reporting;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace Reportman.Designer
{
    /// <summary>
    /// Checks (designer.exe /runprogresstest) of the progress window of the preview (<see cref="RunProgressWindow"/>):
    /// what it says, its Stop button and Escape while the database has not answered and while the pages are
    /// calculated, a quick report without a window, and an export that is stopped. The reports run on a SQLite
    /// database in memory whose queries take as long as asked. The designer window is shown.
    /// </summary>
    public static class DesignerSelfTestRunProgress
    {
        private const string Numbers = "WITH RECURSIVE C(X) AS (SELECT 1 UNION ALL SELECT X + 1 FROM C WHERE X < {0}) ";

        /// <summary>Runs the checks; the text of the results, <paramref name="failed"/> the checks that failed.</summary>
        /// <param name="shotsFolder">A folder for a picture of each window (empty: none).</param>
        /// <param name="failed">The number of checks that failed.</param>
        public static string Run(string shotsFolder, out int failed)
        {
            var text = new StringBuilder();
            int fails = 0;
            Action<bool, string> check = (ok, what) =>
            {
                if (!ok)
                    fails++;
                string line = (ok ? "[OK] " : "[FAIL] ") + what;
                text.AppendLine(line);
                Console.WriteLine(line);
            };
            if (!string.IsNullOrEmpty(shotsFolder))
                Directory.CreateDirectory(shotsFolder);
            try
            {
                using (var form = new Form())
                {
                    form.StartPosition = FormStartPosition.Manual;
                    form.Location = new Point(0, 0);
                    form.Size = new Size(1100, 800);
                    using (var frame = new FrameMainDesigner())
                    {
                        frame.Dock = DockStyle.Fill;
                        form.Controls.Add(frame);
                        form.Show();
                        form.Activate();
                        Application.DoEvents();

                        // The database answers after a long time: stopped with the button, and with Escape
                        foreach (bool escape in new[] { false, true })
                        {
                            string name = escape ? "Escape while it opens" : "Stop while it opens";
                            var watcher = new Watcher(1200, escape, Shot(shotsFolder, escape ? "" : "opening"));
                            bool shown = Preview(frame, Build(string.Format(Numbers, 2000000000) + "SELECT COUNT(*) ID FROM C"), watcher, check, name);
                            check(!shown, name + ": there is no preview");
                            check(watcher.Seen, name + ": the window shows");
                            check(watcher.Texts.Contains(Translator.TranslateStr(2085).Replace("%s", "NUMBERS")), name + ": it says what it opens: " + string.Join(" | ", watcher.Texts));
                            check(watcher.StopMilliseconds < 2000, name + ": it stops, " + watcher.StopMilliseconds + " ms");
                        }

                        // A quick report: the preview, and no window
                        {
                            // Twice: the first preview of the program loads the fonts and takes longer
                            Preview(frame, Build("SELECT 1 ID UNION ALL SELECT 2"), new Watcher(int.MaxValue, false, ""), check, "First report");
                            var watcher = new Watcher(int.MaxValue, false, "");
                            bool shown = Preview(frame, Build("SELECT 1 ID UNION ALL SELECT 2"), watcher, check, "Quick report");
                            check(shown && !watcher.Seen, "Quick report: the preview, without the window");
                        }

                        // Stopped while it calculates the pages
                        {
                            var watcher = new Watcher(3500, false, Shot(shotsFolder, "processing"));
                            check(!Preview(frame, Build(string.Format(Numbers, 5000000) + "SELECT X ID FROM C"), watcher, check, "Long report"), "Long report: there is no preview");
                            check(watcher.StopMilliseconds < 2000, "Long report: stopped while it calculates, " + watcher.StopMilliseconds + " ms");
                            check(watcher.Details.Any(t => t.Length > 0), "Long report: it says the record and the page: "
                                + watcher.Texts.LastOrDefault() + " | " + watcher.Details.LastOrDefault());
                        }

                        // An export of a report already calculated
                        {
                            var watcher = new Watcher(int.MaxValue, false, "");
                            check(Preview(frame, Build(string.Format(Numbers, 1000000) + "SELECT X ID FROM C"), watcher, check, "Export"), "Export: the preview shows");
                            MetaFile meta = frame.PreviewedReport.MetaFile;
                            check(meta.Finished && !meta.Stopped, "Export: every page is calculated");

                            // Drawing them: they are all there, so it says the total. The stop leaves no file
                            string file = Path.Combine(Path.GetTempPath(), "rm_runprogress_" + Guid.NewGuid().ToString("N") + ".pdf");
                            watcher = new Watcher(1200, false, Shot(shotsFolder, "drawing"));
                            bool ended = true;
                            Guard(watcher, check, "Export", delegate
                            {
                                ended = meta.Run(delegate { new PrintOutPDF { FileName = file, Compressed = true }.Print(meta); });
                            });
                            check(!ended && !File.Exists(file), "Export: stopped, without a file");
                            string total = meta.Pages.CurrentCount.ToString("N0");
                            check(watcher.Texts.Any(t => t.EndsWith(" " + total)), "Export: it says the total of pages: " + watcher.Texts.LastOrDefault());
                        }

                        // An error of the report is still an error, with its message
                        {
                            Exception error = null;
                            try { frame.Report = Build("SELECT * FROM NOPE"); frame.PrintReport(true); }
                            catch (Exception ex) { error = ex; }
                            check(error != null && error.Message.Contains("NOPE"), "An error keeps its message: " + (error == null ? "none" : error.Message));
                        }
                    }
                    form.Close();
                }
            }
            catch (Exception ex)
            {
                check(false, "unexpected " + ex.GetType().Name + ": " + ex.Message + Environment.NewLine + ex.StackTrace);
            }
            string end = fails == 0 ? "All the checks passed." : fails + " check(s) failed.";
            text.AppendLine(end);
            Console.WriteLine(end);
            failed = fails;
            return text.ToString();
        }

        private static string Shot(string folder, string name)
        {
            return string.IsNullOrEmpty(folder) || name.Length == 0 ? "" : Path.Combine(folder, name + ".png");
        }

        private static bool Preview(FrameMainDesigner frame, Report report, Watcher watcher, Action<bool, string> check, string name)
        {
            bool shown = false;
            Guard(watcher, check, name, delegate { frame.Report = report; shown = frame.PrintReport(true); });
            return shown;
        }

        private static void Guard(Watcher watcher, Action<bool, string> check, string name, Action work)
        {
            string error = "";
            using (watcher)
            {
                try { work(); }
                catch (Exception ex) { error = ex.GetType().Name + ": " + ex.Message; }
                watcher.Ended();
            }
            check(error.Length == 0, name + ": without an error" + (error.Length > 0 ? " -> " + error : ""));
        }

        private static Report Build(string sql)
        {
            var report = new Report();
            report.CreateNew();
            var factory = System.Data.Common.DbProviderFactories.GetFactory("SQLiteCore");
            var connection = factory.CreateConnection();
            connection.ConnectionString = "Data Source=:memory:";
            connection.Open();
            var database = new DatabaseInfo { Report = report, Alias = "MAIN", Driver = DriverType.DotNet2, Connection = connection };
            report.GenerateNewName(database);
            report.DatabaseInfo.Add(database);
            var data = new DataInfo { Report = report, Alias = "NUMBERS", DatabaseAlias = "MAIN", SQL = sql };
            report.GenerateNewName(data);
            report.DataInfo.Add(data);
            var subreport = report.SubReports[0];
            subreport.Alias = "NUMBERS";
            var detail = subreport.Sections[subreport.FirstDetail];
            detail.Height = 300;
            var item = new ExpressionItem { Report = report, Section = detail, Width = 4000, Height = 275 };
            report.GenerateNewName(item);
            item.Expression = "NUMBERS.ID";
            detail.Components.Add(item);
            return report;
        }

        /// <summary>Looks at the progress window while it is modal, and stops it after a time.</summary>
        private sealed class Watcher : IDisposable
        {
            private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
            private readonly Stopwatch watch = new Stopwatch();
            private readonly Stopwatch stopping = new Stopwatch();
            private readonly int stopAfter;
            private readonly bool escape;
            private string shot;

            public readonly List<string> Texts = new List<string>();
            public readonly List<string> Details = new List<string>();
            public bool Seen;
            public long StopMilliseconds;

            public Watcher(int stopAfter, bool escape, string shot)
            {
                this.stopAfter = stopAfter;
                this.escape = escape;
                this.shot = shot;
                timer.Interval = 50;
                timer.Tick += delegate { Look(); };
                timer.Start();
            }

            private void Look()
            {
                Form window = Application.OpenForms.Cast<Form>().FirstOrDefault(f => f.GetType().Name == "RunProgressForm");
                if (window == null)
                    return;
                if (!Seen)
                {
                    Seen = true;
                    watch.Start();
                }
                List<Label> labels = window.Controls.OfType<Label>().ToList();
                if (!Texts.Contains(labels[0].Text))
                    Texts.Add(labels[0].Text);
                if (!Details.Contains(labels[1].Text))
                    Details.Add(labels[1].Text);
                if (stopping.IsRunning || watch.ElapsedMilliseconds < stopAfter)
                    return;
                if (shot.Length > 0)
                {
                    using (var bmp = new Bitmap(window.Width, window.Height))
                    {
                        window.DrawToBitmap(bmp, new Rectangle(0, 0, bmp.Width, bmp.Height));
                        bmp.Save(shot, System.Drawing.Imaging.ImageFormat.Png);
                    }
                    shot = "";
                }
                stopping.Start();
                if (escape)
                    window.CancelButton.PerformClick();
                else
                    window.Controls.OfType<Button>().First().PerformClick();
            }

            public void Ended()
            {
                StopMilliseconds = stopping.IsRunning ? stopping.ElapsedMilliseconds : long.MaxValue;
            }

            public void Dispose()
            {
                timer.Dispose();
            }
        }
    }
}
