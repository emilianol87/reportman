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

using Reportman.Reporting;
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Reportman.Designer
{
    /// <summary>
    /// Headless checks (designer.exe /reasoningtest) of the reasoning levels of the Agents' models: what the AI selection
    /// offers with the cloud and with each Agent, what it remembers, and what every request says, against a server made
    /// here (nothing leaves the computer, and the configuration of the user is not touched).
    /// </summary>
    public static class DesignerSelfTestReasoning
    {
        private const string Databases = @"{""databases"":[],""aiEndpoints"":[
            {""id"":1,""agentSecret"":""test"",""name"":""Qwen"",""agentName"":""PC"",""isOnline"":true,""reasoningEfforts"":[""none"",""low"",""high"",""xhigh""],""defaultEffort"":""high""},
            {""id"":2,""agentSecret"":""test"",""name"":""Old"",""agentName"":""PC"",""isOnline"":true},
            {""id"":3,""agentSecret"":""test"",""name"":""Gpt"",""agentName"":""PC"",""isOnline"":true,""reasoningEfforts"":[""low"",""medium"",""high""],""defaultEffort"":null},
            {""id"":4,""agentSecret"":""test"",""name"":""Off"",""agentName"":""PC"",""isOnline"":false,""reasoningEfforts"":null,""defaultEffort"":null}]}";

        /// <summary>Runs the checks; the text of the results, <paramref name="failed"/> the checks that failed.</summary>
        /// <param name="shotsFolder">Where to save the pictures of the selection (empty: none).</param>
        /// <param name="failed">The number of checks that failed.</param>
        public static string Run(string shotsFolder, out int failed)
        {
            var text = new StringBuilder();
            int fails = 0;
            Action<string, string, string> check = (what, expected, got) =>
            {
                bool ok = expected == got;
                if (!ok)
                    fails++;
                text.AppendLine((ok ? "[OK] " : "[FAIL] ") + what + ": " + got + (ok ? "" : " (expected " + expected + ")"));
            };
            CheckRules(check);
            using (var form = new Form { StartPosition = FormStartPosition.Manual, Location = new Point(-3000, -3000), ShowInTaskbar = false, ClientSize = new Size(460, 70) })
            using (var selection = new AISelectionControl { Dock = DockStyle.Top })
            {
                form.Controls.Add(selection);
                form.Show();
                CheckSelection(selection, check, name => Shot(form, shotsFolder, name));
                CheckRequests(selection, check);
            }
            failed = fails;
            text.AppendLine("REASONING: " + fails.ToString() + " failed");
            return text.ToString();
        }

        private static void CheckRules(Action<string, string, string> check)
        {
            check("known levels, sorted", "none,low,max", string.Join(",", ReasoningLevels.Known(new[] { "max", "LOW", "other", "none", "low" })));
            check("no levels", "none,medium", string.Join(",", ReasoningLevels.Known(new string[0])));
            check("the closest one above", "low", ReasoningLevels.Closest("minimal", new[] { "low", "high" }));
            check("else the highest one", "high", ReasoningLevels.Closest("max", new[] { "low", "high" }));
            check("never without reasoning by default", "high", ReasoningLevels.ForMode(true, new[] { "none", "high" }, "none"));
            check("only without reasoning", "none", ReasoningLevels.ForMode(true, new[] { "none" }, null));
            check("the lowest one of a model that cannot stop", "False", ReasoningLevels.IsReasoning("low", new[] { "low", "high" }).ToString());
            check("a single level", "True", ReasoningLevels.IsReasoning("medium", new[] { "medium" }).ToString());
        }

        private static string State(AISelectionControl s)
        {
            return s.SelectedTier + " " + s.SelectedMode + " " + s.ReasoningEffort + " " + s.ModeTexts;
        }

        private static void CheckSelection(AISelectionControl s, Action<string, string, string> check, Action<string> shot)
        {
            Func<int, string> tr = n => DesignerText.Tr(n);
            string cloud = tr(1520) + "|" + tr(1521);
            string qwen = tr(2076) + "|" + tr(2078) + "|" + tr(2080) + "|" + tr(2081);
            string gpt = tr(2078) + "|" + tr(2079) + "|" + tr(2080);
            int changes = 0;
            s.ModeChanged += (sender, e) => changes++;
            List<string> agents = RpAuthManager.AgentsFromJson(Databases);
            check("an Agent with levels", "Qwen (PC)=1|test|1|none,low,high,xhigh|high", agents[0]);
            check("an Agent from before", "Old (PC)=2|test|1||", agents[1]);

            check("the cloud", "Standard Reasoning  " + cloud, State(s));
            shot("cloud");
            s.ApplyUserAgents(agents, "Standard", 0);
            check("only the Agents online", "3", s.AgentEndpointCount.ToString());
            s.RestoreProviderSelection("LocalAgent", 1);
            check("its levels, its own one selected", "LocalAgent Reasoning high " + qwen, State(s));
            shot("agent");
            s.RestoreProviderSelection("LocalAgent", 2);
            check("an Agent that does not say them", "LocalAgent Reasoning medium " + tr(2076) + "|" + tr(2083), State(s));
            shot("old-agent");
            s.RestoreProviderSelection("Precision", 0);
            check("the cloud again", "Precision Reasoning  " + cloud, State(s));
            check("filling the list is not a change of the user", "0", changes.ToString());

            s.SelectedMode = "Fast";
            check("the user changes it", "1", changes.ToString());
            s.RestoreProviderSelection("LocalAgent", 1);
            check("who had Fast", "LocalAgent Fast none " + qwen, State(s));
            s.RestoreProviderSelection("LocalAgent", 3);
            check("who had Fast, a model that cannot stop", "LocalAgent Fast low " + gpt, State(s));
            s.SelectModeIndex(2);
            check("a level chosen", "LocalAgent Reasoning high " + gpt, State(s));
            s.RestoreProviderSelection("Standard", 0);
            check("the mode the cloud had", "Standard Fast  " + cloud, State(s));
            s.RestoreProviderSelection("LocalAgent", 3);
            check("the level of that model", "high", s.ReasoningEffort);
            // The panels load the Agents again while one is selected
            s.ClearAgentEndpoints();
            s.ApplyUserAgents(agents, "LocalAgent", 3);
            check("the Agents loaded again", "LocalAgent Reasoning high " + gpt, State(s));
            check("what a screen keeps", "Fast 3=high", s.CloudMode + " " + s.ChosenEfforts);
            using (var other = new AISelectionControl())
            {
                other.CloudMode = "Fast";
                other.ChosenEfforts = s.ChosenEfforts;
                other.ApplyUserAgents(agents, "LocalAgent", 3);
                check("and brings back", "LocalAgent Reasoning high " + gpt, State(other));
                other.RestoreProviderSelection("LocalAgent", 1);
                check("another model keeps its own", "none", other.ReasoningEffort);
            }
        }

        private static void CheckRequests(AISelectionControl s, Action<string, string, string> check)
        {
            var bodies = new List<string>();
            var listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            var thread = new Thread(() => Serve(listener, bodies)) { IsBackground = true };
            thread.Start();
            try
            {
                string url = "http://127.0.0.1:" + ((IPEndPoint)listener.LocalEndpoint).Port.ToString();
                foreach (string tier in new[] { "LocalAgent", "Standard" })
                {
                    s.RestoreProviderSelection(tier, tier == "LocalAgent" ? 3 : 0);
                    LocalSchemaAnalysisSettings ai = LocalSchemaAnalysisSettings.From(s);
                    var client = new ReportmanAgentClient
                    {
                        BaseUrl = url,
                        AITier = ai.Tier,
                        AgentSecret = ai.AgentSecret,
                        AgentAiId = ai.AgentAiId,
                        ReasoningEffort = ai.ReasoningEffort
                    };
                    bodies.Clear();
                    var calls = new Func<Task<JsonDocument>>[]
                    {
                        () => client.SuggestSqlAsync("x", 0, ai.Mode, null, null, CancellationToken.None),
                        () => client.TranslateToSqlAsync("x", "", ai.Mode, "English", null, null, CancellationToken.None),
                        () => client.ModifyReportAsync("x", "", ai.Mode, "English", "", null, null, CancellationToken.None),
                        () => client.ModifyReportTurnAsync("x", "", ai.Mode, "English", "", "", null, null, null, CancellationToken.None),
                        () => client.SuggestExpressionAsync("x", "", false, 0, ai.Mode, "", null, null, CancellationToken.None),
                        () => client.AnalyzeSchemaAsync(ai.Mode, "en", null, null, CancellationToken.None),
                        () => client.GenerateSchemaTurnAsync("x", "", ai.Mode, "en", "", true, null, "", null, null, null, CancellationToken.None)
                    };
                    foreach (Func<Task<JsonDocument>> call in calls)
                        using (Task.Run(call).GetAwaiter().GetResult()) { }
                    check(tier + ", requests", calls.Length.ToString(), bodies.Count.ToString());
                    foreach (string body in bodies)
                        using (JsonDocument doc = JsonDocument.Parse(body))
                        {
                            JsonElement effort;
                            string sent = doc.RootElement.TryGetProperty("reasoningEffort", out effort) ? effort.GetString() : "(not sent)";
                            check("  " + tier, tier == "LocalAgent" ? "Reasoning high" : "Fast (not sent)", doc.RootElement.GetProperty("mode").GetString() + " " + sent);
                        }
                }
            }
            finally
            {
                listener.Stop();
            }
        }

        private static void Serve(TcpListener listener, List<string> bodies)
        {
            try
            {
                while (true)
                    using (TcpClient client = listener.AcceptTcpClient())
                    using (NetworkStream stream = client.GetStream())
                    {
                        var head = new StringBuilder();
                        int b;
                        while (!head.ToString().EndsWith("\r\n\r\n", StringComparison.Ordinal) && (b = stream.ReadByte()) >= 0)
                            head.Append((char)b);
                        if (head.Length == 0)
                            continue;
                        int length = 0;
                        foreach (string line in head.ToString().Split('\n'))
                            if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                                length = int.Parse(line.Substring(15).Trim());
                        var body = new byte[length];
                        int read = 0, n;
                        while (read < length && (n = stream.Read(body, read, length - read)) > 0)
                            read += n;
                        bodies.Add(Encoding.UTF8.GetString(body));
                        byte[] answer = Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n" +
                            "data: {\"result\":{}}\n\ndata: [DONE]\n\n");
                        stream.Write(answer, 0, answer.Length);
                    }
            }
            catch (Exception ex) when (ex is SocketException || ex is IOException || ex is ObjectDisposedException)
            {
                // The checks have ended
            }
        }

        private static void Shot(Form form, string folder, string name)
        {
            if (string.IsNullOrEmpty(folder))
                return;
            Application.DoEvents();
            using (var picture = new Bitmap(form.ClientSize.Width, form.ClientSize.Height))
            {
                form.DrawToBitmap(picture, new Rectangle(0, 0, picture.Width, picture.Height));
                picture.Save(Path.Combine(folder, name + ".png"), ImageFormat.Png);
            }
        }
    }
}
