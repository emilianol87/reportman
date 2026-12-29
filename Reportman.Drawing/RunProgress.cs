using System;

namespace Reportman.Drawing
{
    /// <summary>
    /// What a report run is doing, for a progress window (<see cref="ReportRunProgress"/>).
    /// </summary>
    public enum ReportRunStage
    {
        /// <summary>Opening the query of a dataset: waiting for the database.</summary>
        Opening,
        /// <summary>Reading into memory a dataset that needs all its rows (a union, a host that asks for it).</summary>
        Reading,
        /// <summary>Calculating the pages from the records.</summary>
        Processing,
        /// <summary>Drawing the pages, all of them already calculated.</summary>
        Rendering,
        /// <summary>Writing the end of the document.</summary>
        Finishing
    }

    /// <summary>
    /// One notice of a report run: where it is. What is not known is null, never 0: the engine reads the
    /// queries forward only, so the total of records is known only for the datasets that are in memory, and
    /// the total of pages only when all of them were calculated before they began to be drawn.
    /// </summary>
    public sealed class ReportRunProgress
    {
        /// <summary>What the run is doing.</summary>
        public ReportRunStage Stage { get; set; }
        /// <summary>The alias of the dataset: the one of the main subreport while it is processed.</summary>
        public string Dataset { get; set; }
        /// <summary>The record of that dataset the run has reached, from 1.</summary>
        public int? Record { get; set; }
        /// <summary>The records of that dataset, or null when it is not known.</summary>
        public int? RecordCount { get; set; }
        /// <summary>The page the run has reached, from 1.</summary>
        public int? Page { get; set; }
        /// <summary>The pages of the document, or null when it is not known.</summary>
        public int? PageCount { get; set; }
    }
}
