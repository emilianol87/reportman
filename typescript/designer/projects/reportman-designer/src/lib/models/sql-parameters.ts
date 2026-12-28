import { DataInfo, DriverType, Param, ParamType, Report, Variant, VariantType } from "@reportman/lib";
import type { AiSqlParameter } from "../ai/ai-types";
import type { DesignerAiSqlRuntime } from "../shell/designer-ai";

/**
 * The runtime the SQL of a connection is written for, which decides how its parameters look: a connection of a Delphi
 * driver keeps `:name` in the report (the server converts it only to run, so the report still works in Delphi), one
 * of .NET and an Agent's take `@name`. The rule of the .NET designer (SQLEditor) and of the cloud's copilot.
 */
export function sqlRuntimeOf(report: Report | undefined, databaseAlias: string | undefined): DesignerAiSqlRuntime {
  const alias = (databaseAlias ?? "").toUpperCase();
  const db = report?.databaseInfo.find((d) => (d.alias ?? "").toUpperCase() === alias);
  if (!db) return "ADO_Net";
  switch (db.driver) {
    case DriverType.DotNet:
    case DriverType.DotNet2:
    case DriverType.HttpAgent:
      return "ADO_Net";
    default:
      return "Delphi";
  }
}

/** The character before a parameter's name in the SQL of that runtime. */
export function parameterPrefix(runtime: DesignerAiSqlRuntime | undefined): ":" | "@" {
  return runtime === "Delphi" ? ":" : "@";
}

/** A parameter as the SQL writes it: where its prefix is and its name as it is spelled. */
interface SqlPlaceholder {
  index: number;
  prefix: string;
  name: string;
}

// What is not a parameter goes first, whole: literals ('12:30'), quoted names, comments, casts (::) and @@variables.
const TOKENS = /'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|--[^\n]*|\/\*[\s\S]*?\*\/|::|@@\w*|[:@](?=[A-Za-z0-9_])\w+/g;

function placeholders(sql: string): SqlPlaceholder[] {
  const found: SqlPlaceholder[] = [];
  for (const m of sql.matchAll(TOKENS)) {
    const text = m[0];
    if ((text[0] === ":" || text[0] === "@") && text[1] !== text[0]) found.push({ index: m.index, prefix: text[0], name: text.slice(1) });
  }
  return found;
}

/**
 * The SQL the AI wrote, with its parameters as the document keeps them. Only for a connection of a Delphi driver: an
 * `@name` there would not be converted nor linked by the engine, and the saved report would not run in Delphi.
 */
export function withDocumentPlaceholders(sql: string, runtime: DesignerAiSqlRuntime): string {
  if (runtime !== "Delphi") return sql;
  let result = "";
  let last = 0;
  for (const p of placeholders(sql)) {
    result += sql.slice(last, p.index) + ":" + p.name;
    last = p.index + 1 + p.name.length;
  }
  return result + sql.slice(last);
}

/** The names of the parameters of a SQL as it spells them, each one once and in its order. */
export function parametersInSql(sql: string, runtime: DesignerAiSqlRuntime): string[] {
  const prefix = parameterPrefix(runtime);
  const names = new Map<string, string>();
  for (const p of placeholders(sql)) {
    if (p.prefix === prefix && !names.has(p.name.toUpperCase())) names.set(p.name.toUpperCase(), p.name);
  }
  return [...names.values()];
}

/** What the report needs for the parameters of a SQL of the AI: the new ones and the ones to link to its dataset. */
export interface SqlParameterChanges {
  /** Parameters the report does not have, with their type, value and dataset. */
  created: Param[];
  /** Parameters of the report the dataset did not use until now. */
  linked: Param[];
  /** Parameters the SQL no longer names: linked to the dataset, Delphi fails looking for them in the SQL. */
  unlinked: Param[];
}

/** Their value goes into the SQL as text: they are no parameters of the database. */
const SUBSTITUTIONS = new Set([ParamType.Subst, ParamType.SubstExpre, ParamType.SubsExpreList, ParamType.Multiple]);

/**
 * What accepting (or trying) a SQL with parameters of the AI changes in the report. `known` are the parameters the AI
 * gave with its SQL, by alias: only those are created or linked, and only while the SQL still names them; a parameter
 * written by hand is left as always (the person makes it in the report's tree). `previousSql` is the text the AI
 * changed: the parameters it took out of it leave the dataset, and stay in the report.
 */
export function parameterChanges(report: Report, dataInfo: DataInfo, sql: string, runtime: DesignerAiSqlRuntime, known: ReadonlyMap<string, AiSqlParameter>, previousSql = ""): SqlParameterChanges {
  const changes: SqlParameterChanges = { created: [], linked: [], unlinked: [] };
  const named = parametersInSql(sql, runtime).map((n) => n.toUpperCase());
  for (const name of parametersInSql(previousSql, runtime)) {
    const param = named.includes(name.toUpperCase()) ? undefined : report.params.find((p) => (p.alias ?? "").toUpperCase() === name.toUpperCase());
    if (param && !SUBSTITUTIONS.has(param.paramType) && (param.datasets ?? []).includes(dataInfo.alias)) changes.unlinked.push(param);
  }
  for (const alias of named) {
    const given = known.get(alias);
    if (!given) continue;
    const existing = report.params.find((p) => (p.alias ?? "").toUpperCase() === alias);
    if (existing) {
      if (!(existing.datasets ?? []).includes(dataInfo.alias)) changes.linked.push(existing);
      continue;
    }
    const param = new Param();
    param.alias = alias;
    param.paramType = paramTypeOf(given);
    param.value = valueOf(given.value, param.paramType);
    param.descriptions = [labelOf(given.name)];
    // The AI makes it for the person to choose its value: the parameters window has to show it
    param.visible = true;
    param.datasets = [dataInfo.alias];
    changes.created.push(param);
  }
  return changes;
}

/**
 * The report with those changes, to run a SQL that is not accepted yet: the report being edited is not touched, and
 * what does not change is shared with it.
 */
export function reportWith(report: Report, dataInfo: DataInfo, changes: SqlParameterChanges): Report {
  if (!changes.created.length && !changes.linked.length) return report;
  // The engine wants a name in every component; the ones of the report are given when they are accepted
  changes.created.forEach((p, i) => (p.name = "AI_PARAM" + (i + 1)));
  const copy = Object.assign(Object.create(Object.getPrototypeOf(report)), report) as Report;
  copy.params = report.params.map((p) => (changes.linked.includes(p) ? Object.assign(new Param(), p, { datasets: [...(p.datasets ?? []), dataInfo.alias] }) : p));
  copy.params.push(...changes.created);
  return copy;
}

/** «fechaAltaDesde», «fecha_alta_desde» → «Fecha alta desde». */
function labelOf(name: string): string {
  const words = name.replace(/^[@:?]+/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The type of the parameter: the one the AI says (System.Data.DbType), else its value's; the rule of the server's check. */
function paramTypeOf(p: AiSqlParameter): ParamType {
  switch (p.dbType) {
    case 3: return ParamType.Bool;
    case 2: case 10: case 11: case 12: case 14: case 18: case 19: case 20: return ParamType.Integer;
    case 4: case 7: case 21: return ParamType.Currency;
    case 8: case 15: return ParamType.Double;
    case 5: return ParamType.Date;
    case 17: return ParamType.Time;
    case 6: case 26: case 27: return ParamType.DateTime;
  }
  if (typeof p.value === "boolean") return ParamType.Bool;
  if (typeof p.value === "number") return Number.isInteger(p.value) ? ParamType.Integer : ParamType.Double;
  return ParamType.String;
}

/** The value the AI gave, as the model keeps one of that type; without a usable one, where a new parameter starts. */
function valueOf(value: unknown, type: ParamType): Variant {
  switch (type) {
    case ParamType.Bool:
      return { type: VariantType.Boolean, value: value === true || String(value).toLowerCase() === "true" || value === 1 };
    case ParamType.Integer:
      return { type: VariantType.Integer, value: Math.trunc(numberOf(value)) };
    case ParamType.Currency:
      return { type: VariantType.Decimal, value: numberOf(value) };
    case ParamType.Double:
      return { type: VariantType.Double, value: numberOf(value) };
    case ParamType.Date:
    case ParamType.DateTime:
    case ParamType.Time:
      return { type: VariantType.DateTime, value: dateOf(value, type) };
    default:
      return { type: VariantType.String, value: value == null ? "" : String(value) };
  }
}

function numberOf(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** A local date, as the model keeps them (a time, on 1899-12-30); today without a value that says one. */
function dateOf(value: unknown, type: ParamType): Date {
  const text = String(value ?? "");
  const time = /(?:^|[T ])(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(text);
  const [h, mi, s] = time ? [Number(time[1]), Number(time[2]), Number(time[3] ?? 0)] : [0, 0, 0];
  if (type === ParamType.Time) return new Date(1899, 11, 30, h, mi, s);
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  const today = new Date();
  const [y, mo, d] = day ? [Number(day[1]), Number(day[2]) - 1, Number(day[3])] : [today.getFullYear(), today.getMonth(), today.getDate()];
  return type === ParamType.Date ? new Date(y, mo, d) : new Date(y, mo, d, h, mi, s);
}
