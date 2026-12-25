/** Exportación de un lote de CFDI a Excel (.xlsx) y CSV. */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import writeXlsxFile from "write-excel-file/node";
import type { Cell, Row, Sheet } from "write-excel-file/node";

import { AVISO_ALCANCE, type Hallazgo } from "./audit.js";
import { aNumero } from "./decimal.js";
import { NOMBRES_IMPUESTO, type Lote } from "./types.js";

/** Caracteres con los que Excel o LibreOffice pueden interpretar un texto como fórmula. */
const PREFIJOS_FORMULA = ["=", "+", "-", "@", "\t", "\r"];

export const FORMATO_MONEDA = "#,##0.00";
export const FORMATO_CANTIDAD = "#,##0.00####";
export const FORMATO_TASA = "0.000000";

const COLOR_ENCABEZADO = "#1F4E78";

type TipoColumna = "texto" | "moneda" | "cantidad" | "tasa" | "entero";
type Valor = string | number | null;

/** Antepone un apóstrofo si el texto podría leerse como fórmula en una hoja de cálculo. */
export function textoSeguro(valor: string): string {
  if (valor && PREFIJOS_FORMULA.some((p) => valor.startsWith(p))) return "'" + valor;
  return valor;
}

/** Cada columna: [encabezado, tipo]. */
export type Columna = readonly [string, TipoColumna];

export const COLUMNAS_COMPROBANTES: readonly Columna[] = [
  ["Archivo", "texto"],
  ["Versión", "texto"],
  ["UUID", "texto"],
  ["Serie", "texto"],
  ["Folio", "texto"],
  ["Fecha", "texto"],
  ["Fecha timbrado", "texto"],
  ["Tipo", "texto"],
  ["Moneda", "texto"],
  ["Tipo de cambio", "cantidad"],
  ["Forma de pago", "texto"],
  ["Método de pago", "texto"],
  ["RFC emisor", "texto"],
  ["Nombre emisor", "texto"],
  ["Régimen emisor", "texto"],
  ["RFC receptor", "texto"],
  ["Nombre receptor", "texto"],
  ["Uso CFDI", "texto"],
  ["Subtotal", "moneda"],
  ["Descuento", "moneda"],
  ["Traslados", "moneda"],
  ["Retenciones", "moneda"],
  ["IVA trasladado", "moneda"],
  ["IEPS trasladado", "moneda"],
  ["ISR retenido", "moneda"],
  ["Total", "moneda"],
];

export const COLUMNAS_CONCEPTOS: readonly Columna[] = [
  ["Archivo", "texto"],
  ["UUID", "texto"],
  ["Serie", "texto"],
  ["Folio", "texto"],
  ["Partida", "entero"],
  ["ClaveProdServ", "texto"],
  ["No. identificación", "texto"],
  ["Cantidad", "cantidad"],
  ["Clave unidad", "texto"],
  ["Unidad", "texto"],
  ["Descripción", "texto"],
  ["Valor unitario", "moneda"],
  ["Importe", "moneda"],
  ["Descuento", "moneda"],
  ["ObjetoImp", "texto"],
];

export const COLUMNAS_IMPUESTOS: readonly Columna[] = [
  ["Archivo", "texto"],
  ["UUID", "texto"],
  ["Nivel", "texto"],
  ["Partida", "entero"],
  ["Tipo", "texto"],
  ["Impuesto", "texto"],
  ["Nombre", "texto"],
  ["Tipo factor", "texto"],
  ["Tasa o cuota", "tasa"],
  ["Base", "moneda"],
  ["Importe", "moneda"],
];

export const COLUMNAS_AUDITORIA: readonly Columna[] = [
  ["Severidad", "texto"],
  ["Código", "texto"],
  ["Archivo", "texto"],
  ["UUID", "texto"],
  ["Mensaje", "texto"],
];

export function filasComprobantes(lote: Lote): Valor[][] {
  return lote.comprobantes.map((c) => [
    c.archivo, c.version, c.uuid, c.serie, c.folio, c.fecha, c.fechaTimbrado,
    c.tipoComprobante, c.moneda, c.tipoCambio, c.formaPago, c.metodoPago,
    c.emisorRfc, c.emisorNombre, c.emisorRegimen,
    c.receptorRfc, c.receptorNombre, c.receptorUsoCfdi,
    c.subtotal, c.descuento, c.totalTraslados, c.totalRetenciones,
    c.ivaTrasladado, c.iepsTrasladado, c.isrRetenido, c.total,
  ]);
}

export function filasConceptos(lote: Lote): Valor[][] {
  const filas: Valor[][] = [];
  for (const c of lote.comprobantes) {
    c.conceptos.forEach((k, i) => {
      filas.push([
        c.archivo, c.uuid, c.serie, c.folio, i + 1, k.claveProdServ, k.noIdentificacion,
        k.cantidad, k.claveUnidad, k.unidad, k.descripcion, k.valorUnitario, k.importe,
        k.descuento, k.objetoImp,
      ]);
    });
  }
  return filas;
}

export function filasImpuestos(lote: Lote): Valor[][] {
  const filas: Valor[][] = [];
  for (const c of lote.comprobantes) {
    for (const imp of c.impuestos) {
      filas.push([
        c.archivo, c.uuid, imp.nivel, imp.concepto,
        imp.tipo, imp.impuesto, NOMBRES_IMPUESTO[imp.impuesto] ?? "", imp.tipoFactor,
        imp.tasaOCuota, imp.base, imp.importe,
      ]);
    }
  }
  return filas;
}

export function filasAuditoria(hallazgos: Hallazgo[]): Valor[][] {
  const filas: Valor[][] = hallazgos.map((h) => [h.severidad, h.codigo, h.archivo, h.uuid, h.mensaje]);
  if (hallazgos.length === 0) {
    filas.push(["info", "sin_hallazgos", "", "", "No se encontraron inconsistencias en el lote."]);
  }
  filas.push(["info", "alcance", "", "", AVISO_ALCANCE]);
  return filas;
}

function celdaEncabezado(titulo: string): Cell {
  return {
    value: titulo,
    type: String,
    fontWeight: "bold",
    textColor: "#FFFFFF",
    backgroundColor: COLOR_ENCABEZADO,
    alignVertical: "center",
  };
}

function celda(valor: Valor, tipo: TipoColumna): Cell {
  if (valor === null || valor === undefined) return null;
  if (tipo === "texto") {
    // type: String garantiza que el texto nunca se guarde como fórmula.
    return { value: textoSeguro(String(valor)), type: String };
  }
  const numero = typeof valor === "number" ? valor : aNumero(String(valor));
  if (numero === null || !Number.isFinite(numero)) return null;
  if (tipo === "entero") return { value: numero, type: Number, format: "0" };
  const format = tipo === "moneda" ? FORMATO_MONEDA : tipo === "tasa" ? FORMATO_TASA : FORMATO_CANTIDAD;
  return { value: numero, type: Number, format };
}

function largoTexto(valor: Valor, tipo: TipoColumna): number {
  if (valor === null) return 0;
  if (tipo === "moneda") {
    const n = Number(valor);
    if (Number.isFinite(n)) {
      return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).length;
    }
  }
  return String(valor).length;
}

interface Hoja {
  nombre: string;
  columnas: readonly Columna[];
  filas: Valor[][];
}

function construirHoja(hoja: Hoja): Sheet<Buffer> {
  const anchos = hoja.columnas.map(([titulo]) => titulo.length);
  const data: Row[] = [hoja.columnas.map(([titulo]) => celdaEncabezado(titulo))];

  for (const fila of hoja.filas) {
    data.push(
      hoja.columnas.map(([, tipo], col) => {
        const valor = fila[col] ?? null;
        anchos[col] = Math.max(anchos[col] ?? 0, largoTexto(valor, tipo));
        return celda(valor, tipo);
      }),
    );
  }

  return {
    sheet: hoja.nombre,
    data,
    columns: anchos.map((ancho) => ({ width: Math.min(Math.max(ancho + 2, 8), 60) })),
    stickyRowsCount: 1,
    ...(hoja.filas.length > 0
      ? {
          autoFilter: {
            from: { row: 1, column: 1 },
            to: { row: hoja.filas.length + 1, column: hoja.columnas.length },
          },
        }
      : {}),
  };
}

function hojas(lote: Lote, hallazgos: Hallazgo[]): Hoja[] {
  return [
    { nombre: "Comprobantes", columnas: COLUMNAS_COMPROBANTES, filas: filasComprobantes(lote) },
    { nombre: "Conceptos", columnas: COLUMNAS_CONCEPTOS, filas: filasConceptos(lote) },
    { nombre: "Impuestos", columnas: COLUMNAS_IMPUESTOS, filas: filasImpuestos(lote) },
    { nombre: "Auditoria", columnas: COLUMNAS_AUDITORIA, filas: filasAuditoria(hallazgos) },
  ];
}

/** Genera el libro con las hojas Comprobantes, Conceptos, Impuestos y Auditoria. */
export async function generarXlsx(lote: Lote, hallazgos: Hallazgo[]): Promise<Buffer> {
  const libro = writeXlsxFile(hojas(lote, hallazgos).map(construirHoja));
  return libro.toBuffer();
}

/** Escribe el libro .xlsx en disco y devuelve la ruta. */
export async function exportarXlsx(lote: Lote, hallazgos: Hallazgo[], destino: string): Promise<string> {
  const contenido = await generarXlsx(lote, hallazgos);
  await mkdir(path.dirname(path.resolve(destino)), { recursive: true });
  await writeFile(destino, contenido);
  return destino;
}

function textoCsv(valor: Valor, tipo: TipoColumna): string {
  if (valor === null || valor === undefined) return "";
  if (tipo === "texto") return textoSeguro(String(valor));
  return String(valor);
}

function escaparCsv(valor: string): string {
  return /[",\r\n]/.test(valor) ? `"${valor.replace(/"/g, '""')}"` : valor;
}

/** Genera un CSV en UTF-8 con BOM (para que Excel muestre bien los acentos). */
export function generarCsv(columnas: readonly Columna[], filas: Valor[][]): string {
  const lineas = [columnas.map(([titulo]) => escaparCsv(titulo)).join(",")];
  for (const fila of filas) {
    lineas.push(columnas.map(([, tipo], col) => escaparCsv(textoCsv(fila[col] ?? null, tipo))).join(","));
  }
  return "\uFEFF" + lineas.join("\r\n") + "\r\n";
}

export interface RutasCsv {
  comprobantes: string;
  conceptos: string;
  impuestos: string;
  auditoria: string;
}

/** reporte.csv -> reporte.csv, reporte_conceptos.csv, reporte_impuestos.csv, reporte_auditoria.csv. */
export function rutasCsv(destino: string): RutasCsv {
  const base = path.extname(destino).toLowerCase() === ".csv" ? destino.slice(0, -4) : destino;
  const dir = path.dirname(base);
  const nombre = path.basename(base);
  return {
    comprobantes: path.join(dir, `${nombre}.csv`),
    conceptos: path.join(dir, `${nombre}_conceptos.csv`),
    impuestos: path.join(dir, `${nombre}_impuestos.csv`),
    auditoria: path.join(dir, `${nombre}_auditoria.csv`),
  };
}

/** Escribe cuatro CSV en UTF-8 con BOM. Devuelve las rutas generadas. */
export async function exportarCsv(lote: Lote, hallazgos: Hallazgo[], destino: string): Promise<string[]> {
  const rutas = rutasCsv(destino);
  await mkdir(path.dirname(path.resolve(rutas.comprobantes)), { recursive: true });
  const contenido: Array<[string, readonly Columna[], Valor[][]]> = [
    [rutas.comprobantes, COLUMNAS_COMPROBANTES, filasComprobantes(lote)],
    [rutas.conceptos, COLUMNAS_CONCEPTOS, filasConceptos(lote)],
    [rutas.impuestos, COLUMNAS_IMPUESTOS, filasImpuestos(lote)],
    [rutas.auditoria, COLUMNAS_AUDITORIA, filasAuditoria(hallazgos)],
  ];
  for (const [ruta, columnas, filas] of contenido) {
    await writeFile(ruta, generarCsv(columnas, filas), "utf8");
  }
  return contenido.map(([ruta]) => ruta);
}
