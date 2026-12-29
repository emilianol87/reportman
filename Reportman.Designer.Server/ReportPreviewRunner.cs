using Reportman.Drawing;
using Reportman.Reporting;

namespace Reportman.Designer.Server;

/// <summary>
/// How the preview of the designer is calculated: what <c>ExecuteReport</c> and <c>ExecuteReportStream</c>
/// answer. The controller keeps the permissions, the format, the notices and the stop. A host that calculates
/// its reports its own way registers its own before <c>AddReportmanDesigner()</c>.
/// </summary>
public interface IReportPreviewRunner
{
    /// <summary>
    /// Calculates the report of a request the caller may run. An error of the report is an answer too
    /// (<see cref="ReportGenericResponse.ErrorMessage"/>, with the component that failed), and so is a report
    /// without data (<see cref="ExecuteReportResponse.NoData"/>).
    /// </summary>
    /// <param name="request">The report, or the name of a stored one, and the subreports to run.</param>
    /// <param name="progress">Receives where the calculation is; null when nobody listens. It never waits.</param>
    /// <param name="cancellationToken">
    /// Stops the calculation, also while it waits for the database. The task ends, cancelled, when nothing of it is
    /// left running: the connections of the request are closed after it.
    /// </param>
    Task<ExecuteReportResponse> RunAsync(ExecuteReportRequest request, IProgress<ReportRunProgress>? progress, CancellationToken cancellationToken);
}

/// <summary>The preview calculated by the engine in this process (<see cref="DesignerService.Execute(Report, List{int}?)"/>).</summary>
internal sealed class ReportPreviewRunner : IReportPreviewRunner
{
    private readonly DesignerService _designer;
    private readonly ILogger<ReportPreviewRunner> _logger;

    public ReportPreviewRunner(DesignerService designer, ILogger<ReportPreviewRunner> logger)
    {
        _designer = designer;
        _logger = logger;
    }

    // The engine is synchronous: in a thread of its own, so the request can write the notices meanwhile
    public Task<ExecuteReportResponse> RunAsync(ExecuteReportRequest request, IProgress<ReportRunProgress>? progress, CancellationToken cancellationToken) =>
        Task.Run(() => Run(request, progress, cancellationToken), cancellationToken);

    private ExecuteReportResponse Run(ExecuteReportRequest request, IProgress<ReportRunProgress>? progress, CancellationToken cancellationToken)
    {
        var response = new ExecuteReportResponse();
        try
        {
            var report = request.Report ?? _designer.ReadStored(request.ReportName ?? "").Report;
            response.Result = _designer.Execute(report, request.SubreportIndexes, progress, cancellationToken);
        }
        // Whatever error a stopped calculation ends with, it is a stop
        catch (Exception ex) when (cancellationToken.IsCancellationRequested)
        {
            throw new OperationCanceledException(ex.Message, ex, cancellationToken);
        }
        catch (ReportNoDataException ex)
        {
            response.ErrorMessage = ex.Message;
            response.NoData = true;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "ExecuteReport failed");
            response.SetError(ex);
        }
        return response;
    }
}
