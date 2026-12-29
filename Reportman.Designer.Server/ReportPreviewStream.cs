using System.Text;
using System.Threading.Channels;
using Microsoft.AspNetCore.Http.Features;
using Newtonsoft.Json;
using Reportman.Drawing;
using Reportman.Reporting.Design.Json;

namespace Reportman.Designer.Server;

/// <summary>
/// The answer of <c>ExecuteReportStream</c>, as server-sent events: <c>{"progress":{...}}</c> while the preview is
/// calculated, the JSON of <c>ExecuteReport</c> at the end, and <c>[DONE]</c>.
/// </summary>
internal static class ReportPreviewStream
{
    // A frame a second even when nothing changes: writing is how a browser that left is noticed, also behind a proxy
    private static readonly TimeSpan Beat = TimeSpan.FromSeconds(1);
    // The engine tells twice a second; the runner of a host may do it at each record
    private static readonly TimeSpan BetweenFrames = TimeSpan.FromMilliseconds(200);

    /// <summary>
    /// Writes the notices of a calculation and its answer. It does not end before the calculation does, neither when
    /// the browser leaves: the services and the connections of the request are closed when the action returns.
    /// </summary>
    /// <param name="context">The request to answer.</param>
    /// <param name="run">Starts the calculation, with where to tell its progress and its stop.</param>
    public static async Task WriteAsync(HttpContext context, Func<IProgress<ReportRunProgress>, CancellationToken, Task<ExecuteReportResponse>> run)
    {
        var response = context.Response;
        response.ContentType = "text/event-stream; charset=utf-8";
        response.Headers.CacheControl = "no-cache";
        // A reverse proxy in front of the server (nginx) must not hold the frames either
        response.Headers["X-Accel-Buffering"] = "no";
        context.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();

        using var stop = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
        // Only the last notice: with a slow browser the old ones are dropped, the calculation never waits for it
        var notices = Channel.CreateBounded<ReportRunProgress>(new BoundedChannelOptions(1) { FullMode = BoundedChannelFullMode.DropOldest, SingleReader = true });
        var calculation = run(new ChannelProgress(notices.Writer), stop.Token);
        try
        {
            var last = new ReportRunProgress { Stage = ReportRunStage.Opening };
            var next = notices.Reader.WaitToReadAsync(stop.Token).AsTask();
            await WriteFrameAsync(response, ProgressJson(last), stop.Token);
            while (!calculation.IsCompleted)
            {
                using (var beat = CancellationTokenSource.CreateLinkedTokenSource(stop.Token))
                {
                    await Task.WhenAny(calculation, next, Task.Delay(Beat, beat.Token));
                    beat.Cancel();
                }
                stop.Token.ThrowIfCancellationRequested();
                if (calculation.IsCompleted) break;
                if (next.IsCompleted)
                {
                    while (notices.Reader.TryRead(out var notice)) last = notice;
                    next = notices.Reader.WaitToReadAsync(stop.Token).AsTask();
                }
                await WriteFrameAsync(response, ProgressJson(last), stop.Token);
                await Task.WhenAny(calculation, Task.Delay(BetweenFrames, stop.Token));
            }
            var answer = await calculation;
            await WriteFrameAsync(response, JsonConvert.SerializeObject(answer, Formatting.None, ReportBatchJsonAdapter.ReportJsonSettings), stop.Token);
            await WriteFrameAsync(response, "[DONE]", stop.Token);
        }
        finally
        {
            stop.Cancel();
            // Its error was given above, or it is the stop
            await calculation.ContinueWith(static task => _ = task.Exception, CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.Default);
        }
    }

    private static string ProgressJson(ReportRunProgress progress) => JsonConvert.SerializeObject(new
    {
        progress = new
        {
            stage = progress.Stage.ToString(),
            dataset = string.IsNullOrEmpty(progress.Dataset) ? null : progress.Dataset,
            record = progress.Record,
            recordCount = progress.RecordCount,
            page = progress.Page,
            pageCount = progress.PageCount,
        },
    }, Formatting.None, new JsonSerializerSettings { NullValueHandling = NullValueHandling.Ignore });

    private static async Task WriteFrameAsync(HttpResponse response, string json, CancellationToken cancellationToken)
    {
        await response.WriteAsync("data: ", Encoding.UTF8, cancellationToken);
        await response.WriteAsync(json, Encoding.UTF8, cancellationToken);
        await response.WriteAsync("\n\n", Encoding.UTF8, cancellationToken);
        await response.Body.FlushAsync(cancellationToken);
    }

    private sealed class ChannelProgress(ChannelWriter<ReportRunProgress> writer) : IProgress<ReportRunProgress>
    {
        public void Report(ReportRunProgress value) => writer.TryWrite(value);
    }
}
