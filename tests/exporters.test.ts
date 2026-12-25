import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { auditarLote } from "../src/audit.js";
import { exportarCsv, exportarXlsx, rutasCsv, textoSeguro } from "../src/exporters.js";
import { leerCfdi, leerLote } from "../src/parser.js";
import { FIXTURES, fixture, leerXlsx } from "./helpers.js";

async function temporal(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), "cfdi-js-exp-"));
}

describe("exportación", () => {
  it("neutraliza textos que parecen fórmulas y respeta el resto", () => {
    for (const v of ["=HYPERLINK(\"http://ejemplo.invalid\",\"clic\")", "@SUM(1,2)", "+1", "-cmd", "\tx", "\rx"]) {
      assert.equal(textoSeguro(v), "'" + v);
    }
    assert.equal(textoSeguro("Servicio normal"), "Servicio normal");
    assert.equal(textoSeguro(""), "");
  });

  it("genera un .xlsx real con cuatro hojas, encabezados y números", async () => {
    const dir = await temporal();
    const lote = await leerLote([fixture("honorarios_retenciones.xml"), fixture("ingreso_40.xml")]);
    const salida = path.join(dir, "reporte.xlsx");
    await exportarXlsx(lote, auditarLote(lote), salida);

    const bytes = await readFile(salida);
    assert.equal(bytes.subarray(0, 2).toString("latin1"), "PK");

    const libro = await leerXlsx(salida);
    assert.deepEqual(libro.hojas, ["Comprobantes", "Conceptos", "Impuestos", "Auditoria"]);

    const comp = libro.celdas("Comprobantes");
    assert.equal(comp.get("A1")?.valor, "Archivo");
    assert.equal(comp.get("C1")?.valor, "UUID");
    assert.equal(comp.get("Z1")?.valor, "Total");
    assert.equal(comp.get("C2")?.valor, "A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D");
    assert.equal(comp.get("S2")?.valor, 10000);
    assert.equal(typeof comp.get("S2")?.valor, "number");
    assert.equal(comp.get("T2")?.valor, 500);
    assert.equal(comp.get("V2")?.valor, 1963.33);
    assert.equal(comp.get("Z2")?.valor, 9056.67);
    assert.equal(comp.get("Z3")?.valor, 1160);
    assert.equal(comp.get("M2")?.valor, "XAXX010101000");

    // Encabezado con estilo propio (negritas, fondo) distinto al de los datos.
    assert.notEqual(comp.get("A1")?.estilo, comp.get("A2")?.estilo ?? null);
    assert.match(libro.archivos["xl/styles.xml"] ?? "", /1F4E78/);
    assert.match(libro.archivos["xl/styles.xml"] ?? "", /#,##0\.00/);
    assert.match(libro.archivos["xl/worksheets/sheet1.xml"] ?? "", /<pane [^>]*state="frozen"/);
    assert.match(libro.archivos["xl/worksheets/sheet1.xml"] ?? "", /<cols>/);

    const conceptos = libro.celdas("Conceptos");
    assert.equal(conceptos.get("K2")?.valor, "Honorarios de consultoría");
    assert.equal(conceptos.get("E2")?.valor, 1);

    const impuestos = libro.celdas("Impuestos");
    assert.equal(impuestos.get("A1")?.valor, "Archivo");
    const nombres = [...impuestos.values()].map((c) => c.valor);
    assert.ok(nombres.includes("ISR"));
    assert.ok(nombres.includes("IVA"));

    const auditoria = libro.celdas("Auditoria");
    assert.equal(auditoria.get("B2")?.valor, "sin_hallazgos");
    const mensajes = [...auditoria.values()].map((c) => String(c.valor));
    assert.ok(mensajes.some((m) => m.includes("No valida la vigencia ni el estatus")));
  });

  it("neutraliza inyección de fórmulas en xlsx sin tocar montos", async () => {
    const dir = await temporal();
    const lote = await leerLote([fixture("inyeccion.xml")]);
    const salida = path.join(dir, "inyeccion.xlsx");
    await exportarXlsx(lote, auditarLote(lote), salida);
    const libro = await leerXlsx(salida);

    const comp = libro.celdas("Comprobantes");
    assert.equal(comp.get("D2")?.valor, "'=1+1");
    assert.equal(comp.get("E2")?.valor, "'-cmd");
    assert.equal(comp.get("N2")?.valor, "'@SUM(1,2)");
    assert.equal(comp.get("Q2")?.valor, "'=HYPERLINK(\"http://ejemplo.invalid\",\"clic\")");
    for (const c of comp.values()) assert.equal(c.formula, false);
    // El descuento es un número, no texto.
    assert.equal(comp.get("T2")?.valor, 50);

    const conceptos = libro.celdas("Conceptos");
    const descripciones = [...conceptos.entries()].filter(([ref]) => ref.startsWith("K")).map(([, c]) => c.valor);
    assert.ok(descripciones.includes("'+1 ajuste"));
    assert.ok(descripciones.includes("'-cmd | calc"));
    for (const c of conceptos.values()) assert.equal(c.formula, false);
  });

  it("conserva números negativos como números", async () => {
    const dir = await temporal();
    const c = await leerCfdi(fixture("ingreso_40.xml"));
    c.descuento = "-25.50";
    const lote = { comprobantes: [c], fallidos: [] };
    const salida = path.join(dir, "neg.xlsx");
    await exportarXlsx(lote, [], salida);
    const comp = (await leerXlsx(salida)).celdas("Comprobantes");
    assert.equal(comp.get("T2")?.valor, -25.5);
    assert.equal(typeof comp.get("T2")?.valor, "number");

    await exportarCsv(lote, [], path.join(dir, "neg.csv"));
    const csv = await readFile(path.join(dir, "neg.csv"), "utf8");
    assert.match(csv, /,-25\.50,/);
    assert.doesNotMatch(csv, /'-25\.50/);
  });

  it("escribe CSV UTF-8 con BOM y neutraliza fórmulas", async () => {
    const dir = await temporal();
    const lote = await leerLote([FIXTURES]);
    const generados = await exportarCsv(lote, auditarLote(lote), path.join(dir, "reporte.csv"));
    assert.deepEqual(generados.map((g) => path.basename(g)), [
      "reporte.csv",
      "reporte_conceptos.csv",
      "reporte_impuestos.csv",
      "reporte_auditoria.csv",
    ]);
    for (const g of generados) {
      const bytes = await readFile(g);
      assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    }
    const comp = await readFile(generados[0]!, "utf8");
    assert.ok(comp.startsWith("\uFEFF"));
    assert.match(comp, /Versión/);
    assert.match(comp, /Descripción|UUID/);
    assert.ok(comp.includes(",'=1+1,"));
    assert.ok(comp.includes(",'-cmd,"));
    assert.ok(comp.includes("\"'@SUM(1,2)\""));
    assert.ok(comp.includes("\"'=HYPERLINK(\"\"http://ejemplo.invalid\"\",\"\"clic\"\")\""));

    const conceptos = await readFile(generados[1]!, "utf8");
    assert.ok(conceptos.includes("'+1 ajuste"));
    assert.ok(conceptos.includes("'-cmd | calc"));
    assert.match(conceptos, /Descripción/);

    const auditoria = await readFile(generados[3]!, "utf8");
    assert.match(auditoria, /No valida la vigencia ni el estatus de los CFDI ante el SAT/);
  });

  it("calcula las rutas CSV a partir de un prefijo con o sin extensión", () => {
    assert.equal(path.basename(rutasCsv("salida/reporte").conceptos), "reporte_conceptos.csv");
    assert.equal(path.basename(rutasCsv("salida/reporte.csv").auditoria), "reporte_auditoria.csv");
  });
});
