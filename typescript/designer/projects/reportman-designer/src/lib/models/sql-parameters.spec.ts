import { DatabaseInfo, DataInfo, DriverType, Param, ParamType, Report, VariantType } from "@reportman/lib";
import { locateSqlError } from "../dialogs/sql-dialog/sql-dialog.component";
import type { AiSqlParameter } from "../ai/ai-types";
import { parameterChanges, parametersInSql, reportWith, sqlRuntimeOf, withDocumentPlaceholders } from "./sql-parameters";

/** The parameters of the SQL the AI writes in the dataset's window: how they are written and what they change in the report. */
describe("the parameters of a SQL of the AI", () => {
  const SAVED = "SELECT A.CODIGO, A.DESCRIPCION, F.NOMBRE\nFROM ARTICULO A\nWHERE f_rtrim(F.NOMBRE) BETWEEN :mpnomfamini AND :mpnomfamfin AND f_rtrim(T.NOMBRE) BETWEEN :mpnomtarifini AND :mpnomtariffin";
  const given = (...list: AiSqlParameter[]) => new Map(list.map((p) => [p.name.toUpperCase(), p]));
  let report: Report;
  let dataset: DataInfo;

  const param = (alias: string, type = ParamType.String, datasets = ["ARTIC"]) => {
    const p = new Param();
    p.alias = alias;
    p.paramType = type;
    p.datasets = datasets;
    p.name = "TRPPARAM" + (report.params.length + 1);
    report.params.push(p);
    return p;
  };

  beforeEach(() => {
    report = new Report();
    const db = new DatabaseInfo();
    db.alias = "TPV";
    db.driver = DriverType.IBX;
    report.databaseInfo.push(db);
    dataset = new DataInfo();
    dataset.alias = "ARTIC";
    dataset.databaseAlias = "TPV";
    dataset.sql = SAVED;
    report.dataInfo.push(dataset);
    ["MPNOMFAMINI", "MPNOMFAMFIN", "MPNOMTARIFINI", "MPNOMTARIFFIN"].forEach((a) => param(a));
  });

  it("writes them as the driver of the connection takes them", () => {
    expect(sqlRuntimeOf(report, "tpv")).toBe("Delphi");
    for (const driver of [DriverType.DotNet, DriverType.DotNet2, DriverType.HttpAgent]) {
      report.databaseInfo[0].driver = driver;
      expect(sqlRuntimeOf(report, "TPV")).toBe("ADO_Net");
    }
    expect(sqlRuntimeOf(report, "OTHER")).toBe("ADO_Net");
  });

  it("puts the document's prefix whatever the AI used, and touches nothing else", () => {
    const sql = "SELECT '12:30 a@b.com', \"A@B\", X::INT, @@ROWCOUNT -- it's @no\nFROM T /* @no */ WHERE A >= @desde AND B = :hasta";
    expect(withDocumentPlaceholders(sql, "Delphi")).toBe(sql.replace("@desde", ":desde"));
    expect(withDocumentPlaceholders(sql, "ADO_Net")).toBe(sql);
    expect(parametersInSql(withDocumentPlaceholders(sql, "Delphi"), "Delphi")).toEqual(["desde", "hasta"]);
    expect(parametersInSql(sql, "ADO_Net")).toEqual(["desde"]);
    expect(withDocumentPlaceholders(SAVED, "Delphi")).toBe(SAVED);
  });

  it("makes a new date with its type and value, linked and visible, and nothing of the ones the report has", () => {
    const sql = SAVED + " AND A.FECHA_ALTA >= :fechaAltaDesde";
    const changes = parameterChanges(report, dataset, sql, "Delphi", given({ name: "mpnomfamini" }, { name: "fechaAltaDesde", value: "2026-05-01", dbType: 5 }), SAVED);
    expect(changes.linked).toEqual([]);
    expect(changes.unlinked).toEqual([]);
    expect(changes.created.length).toBe(1);
    const made = changes.created[0];
    expect([made.alias, made.paramType, made.datasets, made.visible, made.descriptions]).toEqual(["FECHAALTADESDE", ParamType.Date, ["ARTIC"], true, ["Fecha alta desde"]]);
    expect(made.value).toEqual({ type: VariantType.DateTime, value: new Date(2026, 4, 1) });
  });

  it("gives every type a value to start with, also when the AI gives none", () => {
    const sql = "SELECT 1 WHERE :a=:b AND :c=:d AND :e=:f AND :g=1";
    const { created } = parameterChanges(report, dataset, sql, "Delphi", given(
      { name: "a", dbType: 11 }, { name: "b", value: "12.5", dbType: 7 }, { name: "c", value: true }, { name: "d" },
      { name: "e", value: 3 }, { name: "f", value: "09:30", dbType: 17 }, { name: "g", value: null, dbType: 5 }));
    expect(created.map((p) => p.paramType)).toEqual([ParamType.Integer, ParamType.Currency, ParamType.Bool, ParamType.String, ParamType.Integer, ParamType.Time, ParamType.Date]);
    expect(created.slice(0, 5).map((p) => p.value!.value)).toEqual([0, 12.5, true, "", 3]);
    expect(created[5].value!.value).toEqual(new Date(1899, 11, 30, 9, 30, 0));
    expect((created[6].value!.value as Date).getHours()).toBe(0);
  });

  it("links a parameter of the report the dataset did not use, and leaves one written by hand", () => {
    const stock = param("ALMACEN", ParamType.Integer, ["OTRO"]);
    const changes = parameterChanges(report, dataset, SAVED + " AND A.ALM = :almacen AND A.X = :aMano", "Delphi", given({ name: "almacen", value: 9 }));
    expect(changes.linked).toEqual([stock]);
    expect(changes.created).toEqual([]);
  });

  it("takes out of the dataset the ones the AI dropped, never a substitution", () => {
    param("ORDEN", ParamType.Subst);
    const previous = SAVED + " ORDER BY :ORDEN";
    const changes = parameterChanges(report, dataset, "SELECT 1 FROM T WHERE F BETWEEN :mpnomfamini AND :mpnomfamfin", "Delphi", new Map(), previous);
    expect(changes.unlinked.map((p) => p.alias)).toEqual(["MPNOMTARIFINI", "MPNOMTARIFFIN"]);
    expect(report.params.length).toBe(5);
  });

  it("tries the SQL with a copy: the report being edited does not change", () => {
    const stock = param("ALMACEN", ParamType.Integer, ["OTRO"]);
    const changes = parameterChanges(report, dataset, "SELECT :almacen, :nuevo", "Delphi", given({ name: "almacen" }, { name: "nuevo", value: "x" }));
    const copy = reportWith(report, dataset, changes);
    expect(copy.params.map((p) => p.alias + ":" + p.datasets.join())).toEqual(
      ["MPNOMFAMINI:ARTIC", "MPNOMFAMFIN:ARTIC", "MPNOMTARIFINI:ARTIC", "MPNOMTARIFFIN:ARTIC", "ALMACEN:OTRO,ARTIC", "NUEVO:ARTIC"]);
    expect(copy.params[5].name).not.toBe("");
    expect(report.params.length).toBe(5);
    expect(stock.datasets).toEqual(["OTRO"]);
    expect(reportWith(report, dataset, { created: [], linked: [], unlinked: [] })).toBe(report);
  });
});

describe("where the database's error is marked", () => {
  const sql = "SELECT A.CODIGO,\n A.DESCRIPCION\nFROM ARTICULO A\nWHERE A.F >= :mpnomfamini and A.NOPE = 1";
  const firebird = (name: string, line: number, column: number) => `Dynamic SQL Error\nSQL error code = -206\nColumn unknown\n${name}\nAt line ${line}, column ${column}`;
  const word = (m: { line?: number; column?: number }) => /^\w+/.exec(sql.split("\n")[m.line! - 1].slice(m.column! - 1))?.[0];

  it("is the unknown column, not where Firebird stopped", () => {
    expect(word(locateSqlError(firebird("MPNOMFAMINI", 2, 3), sql))).toBe("mpnomfamini");
    expect(word(locateSqlError(firebird("A.NOPE", 2, 1), sql))).toBe("NOPE");
    expect(word(locateSqlError(firebird('"A"."NOPE"', 2, 1), sql.replace("A.NOPE", '"A"."NOPE"')))).toBeDefined();
  });

  it("stays where the database says when the text does not have it, and with other messages", () => {
    expect(locateSqlError(firebird("NOT_THERE", 3, 6), sql)).toMatchObject({ line: 3, column: 6 });
    expect(locateSqlError("Token unknown - line 2, column 4", sql)).toMatchObject({ line: 2, column: 4 });
    expect(locateSqlError('42703: column "x" does not exist\n\nPOSITION: 18', sql)).toMatchObject({ line: 2, column: 1 });
  });
});
