import {
  ReadReportRequest,
  WriteReportRequest,
  ExecuteReportRequest,
  ReportRequestProperty,
} from "../models/requests.js";
import {
  ReadReportResponse,
  WriteReportResponse,
  ExecuteReportResponse,
} from "../models/responses.js";
import { ExecuteReportOptions } from "../models/run-progress.js";

export interface IReportService {
  getReadReportResponse(request: ReadReportRequest, url: string): Promise<ReadReportResponse>;
  getWriteReportResponse(request: WriteReportRequest, url: string): Promise<WriteReportResponse>;
  /** `options` stops the run and follows it; a service that takes no options just runs the report. */
  getExecuteReportResponse(
    request: ExecuteReportRequest,
    url: string,
    options?: ExecuteReportOptions
  ): Promise<ExecuteReportResponse>;
}

export interface IReportServiceParams {
  getProperties(): ReportRequestProperty[];
  getApiUrl(): string;
}
