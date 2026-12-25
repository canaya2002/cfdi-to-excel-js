#!/usr/bin/env node
/** Interfaz de línea de comandos: cfdi-to-excel. */

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

import { AVISO_ALCANCE, auditarLote, tieneErrores } from "./audit.js";
import { exportarCsv, exportarXlsx } from "./exporters.js";
import { leerLote } from "./parser.js";

export const VERSION: string = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }
).version;

const AYUDA = `Uso: cfdi-to-excel <rutas...> [opciones]

Convierte CFDI 4.0 y 3.3 (XML) a un libro de Excel y, si se pide, a CSV.

Argumentos:
  RUTA                  archivos XML o carpetas con XML

Opciones:
  -o, --output ARCHIVO  libro .xlsx de salida (por defecto: cfdi.xlsx)
      --csv PREFIJO     además genera CSV (PREFIJO.csv, PREFIJO_conceptos.csv, ...)
      --no-xlsx         no genera el libro de Excel (requiere --csv)
  -r, --recursive       busca XML también en subcarpetas
      --strict          termina con código 2 si la auditoría encuentra errores
  -q, --quiet           no imprime el resumen
      --version         muestra la versión
  -h, --help            muestra esta ayuda

Ejemplo: cfdi-to-excel ./xmls -o reporte.xlsx --csv reporte --recursive

${AVISO_ALCANCE}
`;

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let valores;
  let positionals: string[];
  try {
    ({ values: valores, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        output: { type: "string", short: "o" },
        csv: { type: "string" },
        "no-xlsx": { type: "boolean" },
        recursive: { type: "boolean", short: "r" },
        strict: { type: "boolean" },
        quiet: { type: "boolean", short: "q" },
        version: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch (error) {
    console.error(`cfdi-to-excel: ${error instanceof Error ? error.message : String(error)}`);
    console.error("Usa --help para ver las opciones.");
    return 1;
  }

  if (valores.version) {
    console.log(`cfdi-to-excel ${VERSION}`);
    return 0;
  }
  if (valores.help) {
    console.log(AYUDA);
    return 0;
  }
  if (positionals.length === 0) {
    console.error("cfdi-to-excel: indica al menos un archivo XML o una carpeta. Usa --help para ver las opciones.");
    return 1;
  }
  if (valores["no-xlsx"] && !valores.csv) {
    console.error("cfdi-to-excel: --no-xlsx requiere --csv");
    return 1;
  }

  const lote = await leerLote(positionals, valores.recursive ?? false);
  if (lote.comprobantes.length === 0 && lote.fallidos.length === 0) {
    console.error("cfdi-to-excel: no se encontraron archivos .xml");
    return 1;
  }

  const hallazgos = auditarLote(lote);
  const generados: string[] = [];
  try {
    if (!valores["no-xlsx"]) {
      generados.push(await exportarXlsx(lote, hallazgos, valores.output ?? "cfdi.xlsx"));
    }
    if (valores.csv) {
      generados.push(...(await exportarCsv(lote, hallazgos, valores.csv)));
    }
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    console.error(`cfdi-to-excel: no se pudo escribir la salida: ${detalle}`);
    return 1;
  }

  const errores = hallazgos.filter((h) => h.severidad === "error").length;
  const advertencias = hallazgos.filter((h) => h.severidad === "advertencia").length;

  if (!valores.quiet) {
    console.log(`Comprobantes leídos: ${lote.comprobantes.length}`);
    if (lote.fallidos.length > 0) console.log(`Archivos no convertidos: ${lote.fallidos.length}`);
    console.log(`Auditoría: ${errores} error(es), ${advertencias} advertencia(s)`);
    for (const h of hallazgos) {
      if (h.severidad === "info") continue;
      const donde = h.archivo ? ` [${h.archivo}]` : "";
      console.log(`  ${h.severidad}: ${h.codigo}${donde}: ${h.mensaje}`);
    }
    for (const ruta of generados) console.log(`Generado: ${ruta}`);
    console.log(AVISO_ALCANCE);
  }

  if (valores.strict && tieneErrores(hallazgos)) return 2;
  return 0;
}

const ejecutadoDirectamente =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

// El bin de npm es un enlace simbólico; en ese caso argv[1] apunta al enlace.
async function esBin(): Promise<boolean> {
  if (ejecutadoDirectamente) return true;
  if (process.argv[1] === undefined) return false;
  try {
    const { realpathSync } = await import("node:fs");
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (await esBin()) {
  process.exitCode = await main();
}
