/** Convierte CFDI 4.0 y 3.3 (XML del SAT) a Excel y CSV, con auditoría local del lote. */

export { AVISO_ALCANCE, TOLERANCIA, auditarLote, revisarAritmetica, tieneErrores } from "./audit.js";
export type { Hallazgo, Severidad } from "./audit.js";
export {
  COLUMNAS_AUDITORIA,
  COLUMNAS_COMPROBANTES,
  COLUMNAS_CONCEPTOS,
  COLUMNAS_IMPUESTOS,
  exportarCsv,
  exportarXlsx,
  generarCsv,
  generarXlsx,
  rutasCsv,
  textoSeguro,
} from "./exporters.js";
export type { Columna, RutasCsv } from "./exporters.js";
export { CfdiError, MAX_BYTES, buscarXml, leerCfdi, leerLote, parsearXml } from "./parser.js";
export type { ArchivoFallido, Comprobante, Concepto, Impuesto, Lote } from "./types.js";
export { NOMBRES_IMPUESTO } from "./types.js";

export const VERSION = "0.1.0";
