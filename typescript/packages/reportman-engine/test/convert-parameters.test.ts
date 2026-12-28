// ReportReader.ConvertToDotNet: the `:name` parameters of a report of the Delphi engine become `@NAME`, and a ':' that
// is not a parameter (a literal, a quoted name, a comment, a cast) stays as it is.
import { describe, expect, it } from 'vitest';
import { DatasetType, DriverType } from '@reportman/lib';
import { convertToDotNet } from '../src/report/convert.js';
import type { ReportRuntime } from '../src/report/report.js';
import { ParamType } from '../src/variant/variant.js';

function convert(sql: string, substitution = ''): { sql: string; params: string[] } {
  const dinfo = { alias: 'ARTIC', databaseAlias: 'TPV', dataSource: '', sql, model: { bdeType: DatasetType.Query } };
  const params: any[] = substitution ? [{ alias: 'ORDEN', paramType: ParamType.Subst, datasets: ['ARTIC'], search: substitution }] : [];
  const rp = {
    dataInfos: [dinfo],
    databases: [{ alias: 'TPV', driver: DriverType.IBX, providerFactory: '', isEngineSqlite: () => false }],
    params,
    subReports: [],
    evaluator: null,
    paramIndexOf: (alias: string) => params.findIndex((p) => p.alias === alias),
  };
  convertToDotNet(rp as unknown as ReportRuntime);
  return { sql: dinfo.sql, params: params.map((p) => p.alias) };
}

describe('the parameters of a SQL of the Delphi engine', () => {
  it('become the ones of .Net, in upper case, and are linked to the dataset', () => {
    expect(convert('SELECT 1 FROM T WHERE A BETWEEN :ini AND :FIN AND B=:ini')).toEqual({ sql: 'SELECT 1 FROM T WHERE A BETWEEN @INI AND @FIN AND B=@INI', params: ['INI', 'FIN'] });
  });

  it('are not looked for in literals, quoted names, comments nor casts', () => {
    const sql = "SELECT '12:30', 'l''hora: 8:15', X \"A:B\", Y::int -- l'article :no\nFROM T /* :tampoco 'ni esto */ WHERE A = ";
    expect(convert(sql + ':ini')).toEqual({ sql: sql + '@INI', params: ['INI'] });
  });

  it('are found after a quote that is never closed', () => {
    expect(convert("SELECT 1 FROM T WHERE A <> \" AND B = :ini").sql).toBe("SELECT 1 FROM T WHERE A <> \" AND B = @INI");
  });

  it('leave the text of a substitution to be replaced', () => {
    expect(convert('SELECT 1 FROM T WHERE A = :ini ORDER BY :ORDEN', ':ORDEN')).toEqual({ sql: 'SELECT 1 FROM T WHERE A = @INI ORDER BY :ORDEN', params: ['ORDEN', 'INI'] });
  });
});
