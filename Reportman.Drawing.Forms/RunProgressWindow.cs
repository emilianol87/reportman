using System;
using System.Drawing;
using System.Globalization;
using System.Runtime.ExceptionServices;
using System.Threading;
using System.Windows.Forms;

namespace Reportman.Drawing.Forms
{
    /// <summary>
    /// The calculation of a report, its drawing and its exports with a window that tells where they are and a button
    /// that stops them, also while the database has not answered. The work goes to another thread, so the program
    /// keeps painting; the window only shows when it takes more than half a second.
    /// <para>
    /// It is used by <see cref="PrintOutWinForms.ShowProgress"/>. The expressions and the events of the report run in
    /// that other thread: a program whose functions touch its windows must not turn it on.
    /// </para>
    /// </summary>
    public sealed class RunProgressWindow
    {
        private const int ShowMilliseconds = 500;

        private readonly MetaFile meta;
        private readonly CancellationToken host;
        // One for the queries the report keeps open from one page to the next: they look at the token they were opened with
        private CancellationTokenSource source;
        private Thread worker;

        private RunProgressWindow(MetaFile meta)
        {
            this.meta = meta;
            host = meta.RunCancellation;
        }

        /// <summary>
        /// From now on, what the metafile asks to its report (<see cref="MetaFile.RunWith"/>) goes through this window.
        /// </summary>
        /// <param name="meta">The metafile of the report.</param>
        public static void Attach(MetaFile meta)
        {
            if (meta.RunWith == null)
                meta.RunWith = new RunProgressWindow(meta).Run;
        }

        private void Run(Action work)
        {
            // Asked by the work itself: the drawing that asks for another page
            if (worker != null)
            {
                work();
                return;
            }
            if (source == null || source.IsCancellationRequested)
            {
                source = CancellationTokenSource.CreateLinkedTokenSource(host);
                meta.RunCancellation = source.Token;
            }
            CancellationTokenSource running = source;
            IProgress<ReportRunProgress> listener = meta.RunProgress;
            LastNotice last = new LastNotice(listener);
            meta.RunProgress = last;
            ExceptionDispatchInfo error = null;
            CultureInfo culture = Thread.CurrentThread.CurrentCulture;
            CultureInfo uiculture = Thread.CurrentThread.CurrentUICulture;
            worker = new Thread(delegate ()
            {
                Thread.CurrentThread.CurrentCulture = culture;
                Thread.CurrentThread.CurrentUICulture = uiculture;
                try
                {
                    work();
                }
                catch (Exception E)
                {
                    error = ExceptionDispatchInfo.Capture(E);
                }
            });
            worker.IsBackground = true;
            worker.Name = "Report run";
            try
            {
                worker.Start();
                if (!worker.Join(ShowMilliseconds))
                {
                    using (RunProgressForm form = new RunProgressForm(worker, last, running))
                        form.ShowDialog(Form.ActiveForm);
                    worker.Join();
                }
            }
            finally
            {
                worker = null;
                meta.RunProgress = listener;
            }
            if (error != null)
                error.Throw();
        }

        private sealed class LastNotice : IProgress<ReportRunProgress>
        {
            private readonly IProgress<ReportRunProgress> next;
            private volatile ReportRunProgress value;

            public LastNotice(IProgress<ReportRunProgress> next)
            {
                this.next = next;
            }

            public ReportRunProgress Value
            {
                get { return value; }
            }

            public void Report(ReportRunProgress progress)
            {
                value = progress;
                if (next != null)
                    next.Report(progress);
            }
        }

        private sealed class RunProgressForm : Form
        {
            private const int Steps = 1000;

            private readonly Thread worker;
            private readonly LastNotice last;
            private readonly CancellationTokenSource source;
            private readonly Label maintext = new Label();
            private readonly Label detail = new Label();
            private readonly ProgressBar bar = new ProgressBar();
            private readonly Button stop = new Button();
            private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();

            public RunProgressForm(Thread worker, LastNotice last, CancellationTokenSource source)
            {
                this.worker = worker;
                this.last = last;
                this.source = source;

                AutoScaleDimensions = new SizeF(96F, 96F);
                AutoScaleMode = AutoScaleMode.Dpi;
                Font = SystemFonts.MessageBoxFont;
                Text = Translator.TranslateStr(2084);
                FormBorderStyle = FormBorderStyle.FixedDialog;
                MinimizeBox = false;
                MaximizeBox = false;
                ShowInTaskbar = false;
                ShowIcon = false;
                StartPosition = Form.ActiveForm == null ? FormStartPosition.CenterScreen : FormStartPosition.CenterParent;
                ClientSize = new Size(440, 128);

                maintext.SetBounds(16, 14, 408, 20);
                maintext.AutoEllipsis = true;
                maintext.UseMnemonic = false;
                bar.SetBounds(16, 42, 408, 14);
                bar.Maximum = Steps;
                detail.SetBounds(16, 64, 408, 20);
                detail.ForeColor = SystemColors.GrayText;
                stop.SetBounds(314, 88, 110, 28);
                stop.Text = Translator.TranslateStr(2094);
                stop.Click += delegate { Stop(); };
                // Escape does the same as the button
                CancelButton = stop;
                Controls.AddRange(new Control[] { maintext, bar, detail, stop });

                timer.Interval = 100;
                timer.Tick += delegate { UpdateProgress(); };
                UpdateProgress();
            }

            protected override void OnShown(EventArgs e)
            {
                base.OnShown(e);
                timer.Start();
                UpdateProgress();
            }

            private void Stop()
            {
                stop.Enabled = false;
                stop.Text = Translator.TranslateStr(2095);
                source.Cancel();
            }

            private void UpdateProgress()
            {
                if (!worker.IsAlive)
                {
                    timer.Stop();
                    if (Visible)
                        Close();
                    return;
                }
                ReportRunProgress progress = last.Value;
                maintext.Text = RunProgressText.Main(progress);
                detail.Text = RunProgressText.Detail(progress);
                double? fraction = RunProgressText.Fraction(progress);
                ProgressBarStyle style = fraction.HasValue ? ProgressBarStyle.Continuous : ProgressBarStyle.Marquee;
                if (bar.Style != style)
                    bar.Style = style;
                if (fraction.HasValue)
                    bar.Value = (int)(fraction.Value * Steps);
            }

            protected override void OnFormClosing(FormClosingEventArgs e)
            {
                // The window goes away when the work ends: closing it is asking it to stop
                if (worker.IsAlive)
                {
                    e.Cancel = true;
                    if (stop.Enabled)
                        Stop();
                }
                base.OnFormClosing(e);
            }

            protected override void Dispose(bool disposing)
            {
                if (disposing)
                    timer.Dispose();
                base.Dispose(disposing);
            }
        }
    }
}
