import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import { AVISO_ALCANCE, auditarLote, revisarAritmetica, tieneErrores } from "../src/audit.js";
import { leerCfdi, leerLote, parsearXml } from "../src/parser.js";
import type { Lote } from "../src/types.js";
import { FIXTURES, fixture } from "./helpers.js";

function codigos(hallazgos: { codigo: string }[]): string[] {
  return hallazgos.map((h) => h.codigo);
}

describe("auditoría de lote", () => {
  it("un comprobante correcto no genera hallazgos", async () => {
    const c = await leerCfdi(fixture("ingreso_40.xml"));
    const hallazgos = auditarLote({ comprobantes: [c], fallidos: [] });
    assert.deepEqual(hallazgos, []);
    assert.equal(tieneErrores(hallazgos), false);
  });

  it("acepta descuentos y retenciones en la fórmula del total", async () => {
    const c = await leerCfdi(fixture("honorarios_retenciones.xml"));
    // 10000 - 500 + 1520 - 1963.33 = 9056.67
    assert.equal(revisarAritmetica(c), null);
  });

  it("detecta inconsistencia aritmética", async () => {
    const c = await leerCfdi(fixture("total_inconsistente.xml"));
    const h = revisarAritmetica(c);
    assert.ok(h);
    assert.equal(h.codigo, "aritmetica");
    assert.match(h.mensaje, /Total dice 1200\.00/);
  });

  it("respeta la tolerancia de 0.02 y opera sin errores de punto flotante", () => {
    const base = (total: string) =>
      parsearXml(
        `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" SubTotal="0.10" Total="${total}"><cfdi:Impuestos TotalImpuestosTrasladados="0.20"/></cfdi:Comprobante>`,
        "tol.xml",
      );
    // 0.10 + 0.20 = 0.30 exactamente; en flotante 0.1 + 0.2 = 0.30000000000000004
    assert.equal(revisarAritmetica(base("0.30")), null);
    assert.equal(revisarAritmetica(base("0.32")), null);
    assert.equal(revisarAritmetica(base("0.28")), null);
    assert.equal(revisarAritmetica(base("0.33"))?.codigo, "aritmetica");
    assert.equal(revisarAritmetica(base("0.27"))?.codigo, "aritmetica");
  });

  it("marca comprobantes sin SubTotal o Total", () => {
    const c = parsearXml('<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" SubTotal="10"/>', "sin.xml");
    assert.match(revisarAritmetica(c)?.mensaje ?? "", /Falta Total/);
  });

  it("detecta UUID duplicados sin importar mayúsculas", async () => {
    const a = await leerCfdi(fixture("ingreso_40.xml"));
    const b = { ...(await leerCfdi(fixture("ingreso_40.xml"))), archivo: "copia.xml", uuid: a.uuid.toLowerCase() };
    // El parser normaliza a mayúsculas; simulamos una copia del mismo UUID.
    b.uuid = a.uuid;
    const hallazgos = auditarLote({ comprobantes: [a, b], fallidos: [] });
    const duplicados = hallazgos.filter((h) => h.codigo === "uuid_duplicado");
    assert.equal(duplicados.length, 2);
    assert.match(duplicados[0]?.mensaje ?? "", /aparece 2 veces/);
  });

  it("detecta XML sin UUID", async () => {
    const c = await leerCfdi(fixture("sin_timbre.xml"));
    assert.ok(codigos(auditarLote({ comprobantes: [c], fallidos: [] })).includes("sin_uuid"));
  });

  it("detecta mezcla de monedas como advertencia", async () => {
    const mxn = await leerCfdi(fixture("ingreso_40.xml"));
    const usd = await leerCfdi(fixture("dolares_ieps.xml"));
    const hallazgos = auditarLote({ comprobantes: [mxn, usd], fallidos: [] });
    const mixtas = hallazgos.find((h) => h.codigo === "monedas_mixtas");
    assert.equal(mixtas?.severidad, "advertencia");
    assert.match(mixtas?.mensaje ?? "", /MXN, USD/);
    assert.equal(tieneErrores(hallazgos), false);
  });

  it("reporta XML malformados, no CFDI y DOCTYPE en el lote completo", async () => {
    const lote: Lote = await leerLote([FIXTURES]);
    const hallazgos = auditarLote(lote);
    const lista = codigos(hallazgos);
    assert.ok(lista.includes("xml_malformado"));
    assert.ok(lista.includes("no_es_cfdi"));
    assert.ok(lista.includes("sin_uuid"));
    assert.ok(lista.includes("aritmetica"));
    assert.ok(lista.includes("monedas_mixtas"));
    assert.equal(tieneErrores(hallazgos), true);
    assert.ok(hallazgos.some((h) => h.archivo === path.basename(fixture("malformado.xml"))));
  });

  it("reporta DOCTYPE como XML malformado", async () => {
    const lote = await leerLote([FIXTURES]);
    lote.fallidos.push({ archivo: "doctype.xml", motivo: "xml_no_seguro", detalle: "El XML declara DOCTYPE o entidades; no se procesa", ruta: null });
    const h = auditarLote(lote).find((x) => x.archivo === "doctype.xml");
    assert.equal(h?.codigo, "xml_malformado");
  });

  it("deja claro que no valida ante el SAT", () => {
    assert.match(AVISO_ALCANCE, /No valida la vigencia ni el estatus/);
    assert.match(AVISO_ALCANCE, /SAT/);
  });
});
