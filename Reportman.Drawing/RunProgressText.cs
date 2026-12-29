using System;
using System.Globalization;

namespace Reportman.Drawing
{
    /// <summary>
    /// The texts of a <see cref="ReportRunProgress"/> for a person, in the language of the program: what is not known is
    /// not said.
    /// </summary>
    public static class RunProgressText
    {
        private const int Calculating = 2084;
        private const int Opening = 2085;
        private const int OpeningData = 2086;
        private const int ReadingRecords = 2087;
        private const int ProcessingOf = 2088;
        private const int Processing = 2089;
        private const int PageNumber = 2090;
        private const int DrawingOf = 2091;
        private const int Finishing = 2093;

        /// <summary>What the run is doing: "Processing record 3,200 in ARTIC".</summary>
        /// <param name="progress">The last notice, or null before the first one.</param>
        public static string Main(ReportRunProgress progress)
        {
            if (progress == null)
                return Translator.TranslateStr(Calculating);
            bool named = !string.IsNullOrEmpty(progress.Dataset);
            switch (progress.Stage)
            {
                case ReportRunStage.Opening:
                    return named ? Format(Opening, progress.Dataset) : Translator.TranslateStr(OpeningData);
                case ReportRunStage.Reading:
                    if (named && progress.Record.HasValue)
                        return Format(ReadingRecords, progress.Dataset, Number(progress.Record.Value));
                    return Translator.TranslateStr(OpeningData);
                case ReportRunStage.Rendering:
                    if (progress.Page.HasValue && progress.PageCount.HasValue)
                        return Format(DrawingOf, Number(progress.Page.Value), Number(progress.PageCount.Value));
                    break;
                case ReportRunStage.Finishing:
                    return Translator.TranslateStr(Finishing);
                case ReportRunStage.Processing:
                    if (named && progress.Record.HasValue)
                    {
                        if (progress.RecordCount.HasValue)
                            return Format(ProcessingOf, Number(progress.Record.Value), Number(progress.RecordCount.Value), progress.Dataset);
                        return Format(Processing, Number(progress.Record.Value), progress.Dataset);
                    }
                    break;
            }
            return Translator.TranslateStr(Calculating);
        }

        /// <summary>The page while the records are processed: "Page 41"; empty in the other stages.</summary>
        /// <param name="progress">The last notice, or null before the first one.</param>
        public static string Detail(ReportRunProgress progress)
        {
            if (progress == null || progress.Stage != ReportRunStage.Processing || !progress.Page.HasValue)
                return "";
            return Format(PageNumber, Number(progress.Page.Value));
        }

        /// <summary>How much of the stage is done, from 0 to 1, or null when it is not known.</summary>
        /// <param name="progress">The last notice, or null before the first one.</param>
        public static double? Fraction(ReportRunProgress progress)
        {
            if (progress == null)
                return null;
            int? done = progress.Stage == ReportRunStage.Rendering ? progress.Page : progress.Record;
            int? total = progress.Stage == ReportRunStage.Rendering ? progress.PageCount : progress.RecordCount;
            if (!done.HasValue || !total.HasValue || total.Value <= 0)
                return null;
            return Math.Min(1.0, (double)done.Value / total.Value);
        }

        private static string Number(int value)
        {
            return value.ToString("N0", CultureInfo.CurrentCulture);
        }

        // The %s of the texts, in order: the table is shared with the Delphi engine
        private static string Format(int text, params string[] values)
        {
            string result = Translator.TranslateStr(text);
            int start = 0;
            foreach (string value in values)
            {
                int position = result.IndexOf("%s", start, StringComparison.Ordinal);
                if (position < 0)
                    break;
                result = result.Substring(0, position) + value + result.Substring(position + 2);
                start = position + value.Length;
            }
            return result;
        }
    }
}
