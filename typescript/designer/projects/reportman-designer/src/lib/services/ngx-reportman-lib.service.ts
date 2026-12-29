import { Injectable, InjectionToken, NgZone, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, firstValueFrom, merge } from 'rxjs';
import {
  ReportService,
  IReportService,
  ReadReportRequest,
  ReadReportResponse,
  WriteReportRequest,
  WriteReportResponse,
  ExecuteReportOptions,
  ExecuteReportRequest,
  ExecuteReportResponse,
  ReportGenericRequest,
  IReportServiceParams,
  RunSignal,
} from '@reportman/lib';
import { DESIGNER_HOST, designerHostHeaders } from '../server/designer-host';
import { NoRunStreamError, RunInterruptedError, executeReportStream } from '../server/execute-report-stream';
import { TranslationService } from './translator.service';

export const REPORT_SERVICE_PARAMS = new InjectionToken<IReportServiceParams>('REPORT_SERVICE_PARAMS');

/**
 * The designer's door to its server: the three calls of the wire contract, sent through Angular's
 * HttpClient so the host's interceptors add the session. It also remembers the version tag of the
 * last report read and sends it back on save, so the server can refuse a stale write.
 *
 * A run with `options` goes with fetch instead (HttpClient gives a stream only whole), with the
 * session of the host's `getToken` or its cookie; a server without that route, or a host whose
 * session only an interceptor puts, runs it as always.
 */
@Injectable({ providedIn: 'root' })
export class NgxReportmanLibService implements IReportService {
  private params = inject(REPORT_SERVICE_PARAMS);
  private http = inject(HttpClient);
  private t = inject(TranslationService);
  private host = inject(DESIGNER_HOST, { optional: true });
  private zone = inject(NgZone);
  public reportService: IReportService;
  /** Version tag per report name, as returned by the last ReadReport. */
  private eTags = new Map<string, string>();
  private readonly ownService: IReportService;
  /** The servers (by their address) that cannot tell how a run goes: not asked again. */
  private readonly withoutStream = new Set<string>();

  constructor() {
    this.ownService = new ReportService((url, body, signal) => {
      const call = this.http.post(url, body);
      return firstValueFrom(signal ? merge(call, failWhenAborted(signal)) : call);
    });
    this.reportService = this.ownService;
  }

  public async getReadReportResponse(request: ReadReportRequest): Promise<ReadReportResponse> {
    this.updateRequest(request);
    const response = await this.reportService.getReadReportResponse(request, this.getApiUrl());
    const eTag = (response as any)?.eTag as string | undefined;
    if (request.reportName && eTag) this.eTags.set(request.reportName, eTag);
    // The function list comes in the server's language; what has an engine string number is said
    // in the designer's (the categories, the operators).
    for (const f of response?.functions ?? []) {
      if (f.categoryKey) f.category = this.t.TranslateStr(f.categoryKey);
      if (f.modelKey) f.model = this.t.TranslateStr(f.modelKey);
      if (f.hintKey) f.hint = this.t.TranslateStr(f.hintKey);
    }
    return response;
  }

  public async getWriteReportResponse(request: WriteReportRequest): Promise<WriteReportResponse> {
    this.updateRequest(request);
    const eTag = request.reportName ? this.eTags.get(request.reportName) : undefined;
    if (eTag) (request.properties ??= []).push({ name: 'eTag', value: eTag });
    const response = await this.reportService.getWriteReportResponse(request, this.getApiUrl());
    const newTag = (response as any)?.eTag as string | undefined;
    if (request.reportName && newTag) this.eTags.set(request.reportName, newTag);
    return response;
  }

  /** Runs a report; with `options` it can be stopped and says how it goes, when the server can. */
  public async getExecuteReportResponse(request: ExecuteReportRequest, url: string = this.getApiUrl(), options?: ExecuteReportOptions): Promise<ExecuteReportResponse> {
    this.updateRequest(request);
    // A service the host put in the place of this one's has its own way to the server
    const canStream = options !== undefined && this.reportService === this.ownService && !this.withoutStream.has(url);
    let refused: NoRunStreamError | undefined;
    if (canStream) {
      try {
        return await this.runStream(request, url, options);
      } catch (error) {
        if (options.signal?.aborted) throw error;
        if (error instanceof RunInterruptedError) throw new Error(this.t.t('RunProgress_Interrupted'));
        if (!(error instanceof NoRunStreamError)) throw error;
        refused = error;
        if (refused.missing) this.withoutStream.add(url);
      }
    }
    const response = await this.reportService.getExecuteReportResponse(request, url, options);
    // Refused there and run here: the next run goes straight
    if (refused) this.withoutStream.add(url);
    return response;
  }

  /** Outside Angular's zone: a large PDF arrives in thousands of pieces, and each would check every view. */
  private async runStream(request: ExecuteReportRequest, url: string, options: ExecuteReportOptions): Promise<ExecuteReportResponse> {
    const headers = this.host ? await designerHostHeaders(this.host) : {};
    return this.zone.runOutsideAngular(() =>
      executeReportStream(url + '/ExecuteReportStream', request, { headers, signal: options.signal as AbortSignal | undefined, onProgress: options.onProgress }),
    );
  }

  private getApiUrl(): string {
    const url = this.params?.getApiUrl();
    if (!url) throw new Error('No Url provided in ReportServiceParams, injection needed');
    return url;
  }

  private updateRequest(request: ReportGenericRequest): void {
    const newProperties = this.params.getProperties();
    if (!newProperties?.length) return;
    (request.properties ??= []).push(...newProperties);
  }
}

/** Fails with the signal's reason when it aborts, which unsubscribes (cancels) the call it is merged with. */
function failWhenAborted(signal: RunSignal): Observable<never> {
  return new Observable<never>((subscriber) => {
    const fail = () => subscriber.error(signal.reason);
    if (signal.aborted) return fail();
    signal.addEventListener('abort', fail, { once: true });
    return () => signal.removeEventListener('abort', fail);
  });
}
