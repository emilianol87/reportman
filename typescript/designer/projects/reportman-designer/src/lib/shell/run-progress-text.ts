import { ReportRunProgress } from "@reportman/lib";

/** What the window of a running report says. */
export interface RunProgressText {
  text: string;
  /** Smaller, under the text: the page reached while the records are processed. */
  detail: string;
  /** 0 to 100, whole; null when the total is not known (a bar without measure). */
  percent: number | null;
}

type Translate = (key: string, params?: Record<string, string>) => string;

/**
 * The words of a progress in the designer's language. A total is said only when it is known: the
 * records of a dataset in memory, and the pages once they are all calculated and are being drawn.
 * While the report is calculated nobody knows how many pages it will have.
 */
export function runProgressText(progress: ReportRunProgress | undefined, t: Translate, language: string): RunProgressText {
  // "always": Spanish and others leave 3200 without its separator otherwise
  const format = new Intl.NumberFormat(language, { useGrouping: "always" } as unknown as Intl.NumberFormatOptions);
  const said = (key: string, numbers: Record<string, number> = {}, dataset?: string) => {
    const params: Record<string, string> = dataset ? { dataset } : {};
    for (const [name, value] of Object.entries(numbers)) params[name] = format.format(value);
    return t("RunProgress_" + key, params);
  };
  const plain = (text: string): RunProgressText => ({ text, detail: "", percent: null });
  if (!progress) return plain(said("Running"));

  const { stage, dataset, record, page } = progress;
  switch (stage) {
    case "Opening":
      return plain(dataset ? said("Opening", {}, dataset) : said("OpeningData"));
    case "Reading":
      if (!dataset) return plain(said("OpeningData"));
      return plain(record && record > 1 ? said("ReadingRecords", { record }, dataset) : said("Reading", {}, dataset));
    case "Processing": {
      const detail = page ? said("Page", { page }) : "";
      if (!record || !dataset) return { text: said("Running"), detail, percent: null };
      const recordCount = total(record, progress.recordCount);
      return recordCount
        ? { text: said("ProcessingOf", { record, recordCount }, dataset), detail, percent: percent(record, recordCount) }
        : { text: said("Processing", { record }, dataset), detail, percent: null };
    }
    case "Rendering": {
      if (!page) return plain(said("Running"));
      const pageCount = total(page, progress.pageCount);
      return pageCount
        ? { text: said("RenderingOf", { page, pageCount }), detail: "", percent: percent(page, pageCount) }
        : plain(said("Rendering", { page }));
    }
    case "Finishing":
      return plain(said("Finishing"));
  }
}

/** A total that makes sense next to what is done; else none. */
function total(done: number, count: number | undefined): number | undefined {
  return count && count >= done ? count : undefined;
}

function percent(done: number, count: number): number {
  return Math.floor((done / count) * 100);
}
