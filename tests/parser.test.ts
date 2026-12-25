import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { CfdiError, buscarXml, leerCfdi, leerLote, parsearXml } from "../src/parser.js";
import { FIXTURES, fixture } from "./helpers.js";

describe("parser CFDI", () => {
  it("lee un CFDI 4.0 de ingreso con todos sus campos", async () => {
    const c = await leerCfdi(fixture("ingreso_40.xml"));
    assert.equal(c.version, "4.0");
    assert.equal(c.serie, "A");
    assert.equal(c.folio, "1001");
    assert.equal(c.fecha, "2026-03-02T10:15:00");
    assert.equal(c.tipoComprobante, "I");
    assert.equal(c.moneda, "MXN");
    assert.equal(c.formaPago, "03");
    assert.equal(c.metodoPago, "PUE");
    assert.equal(c.subtotal, "1000.00");
    assert.equal(c.descuento, null);
    assert.equal(c.totalTraslados, "160.00");
    assert.equal(c.ivaTrasladado, "160.00");
    assert.equal(c.total, "1160.00");
    assert.equal(c.emisorRfc, "XAXX010101000");
    assert.equal(c.emisorNombre, "EMISOR DE PRUEBA");
    assert.equal(c.emisorRegimen, "612");
    assert.equal(c.receptorRfc, "XEXX010101000");
    assert.equal(c.receptorUsoCfdi, "S01");
    assert.equal(c.uuid, "5F3A2B1C-9D8E-4F70-A1B2-C3D4E5F60718");
    assert.equal(c.fechaTimbrado, "2026-03-02T10:16:05");
    assert.equal(c.conceptos.length, 1);
    assert.equal(c.conceptos[0]?.descripcion, "Servicio de desarrollo de software");
    assert.equal(c.conceptos[0]?.noIdentificacion, "SERV-01");
    assert.equal(c.conceptos[0]?.cantidad, "2");
  });

  it("lee un CFDI 3.3", async () => {
    const c = await leerCfdi(fixture("ingreso_33.xml"));
    assert.equal(c.version, "3.3");
    assert.equal(c.serie, "B");
    assert.equal(c.folio, "15");
    assert.equal(c.total, "290.00");
    assert.equal(c.totalTraslados, "40.00");
    assert.equal(c.uuid, "0F1E2D3C-4B5A-4968-8776-655443322110");
    assert.equal(c.conceptos[0]?.objetoImp, "");
  });

  it("desglosa retenciones de ISR e IVA y el descuento", async () => {
    const c = await leerCfdi(fixture("honorarios_retenciones.xml"));
    assert.equal(c.descuento, "500.00");
    assert.equal(c.totalRetenciones, "1963.33");
    assert.equal(c.isrRetenido, "950.00");
    assert.equal(c.ivaTrasladado, "1520.00");
    const retenciones = c.impuestos.filter((i) => i.tipo === "Retención" && i.nivel === "comprobante");
    assert.equal(retenciones.length, 2);
    assert.ok(c.impuestos.some((i) => i.nivel === "concepto" && i.concepto === 1));
  });

  it("lee moneda extranjera, tipo de cambio e IEPS", async () => {
    const c = await leerCfdi(fixture("dolares_ieps.xml"));
    assert.equal(c.moneda, "USD");
    assert.equal(c.tipoCambio, "17.2500");
    assert.equal(c.iepsTrasladado, "16.00");
    assert.equal(c.ivaTrasladado, "6.40");
    assert.equal(c.totalTraslados, "22.40");
  });

  it("deja el UUID vacío cuando no hay timbre", async () => {
    const c = await leerCfdi(fixture("sin_timbre.xml"));
    assert.equal(c.uuid, "");
  });

  it("rechaza XML malformado", async () => {
    await assert.rejects(leerCfdi(fixture("malformado.xml")), (e: unknown) => e instanceof CfdiError && e.motivo === "malformado");
  });

  it("rechaza XML que no es CFDI", async () => {
    await assert.rejects(leerCfdi(fixture("no_cfdi.xml")), (e: unknown) => e instanceof CfdiError && e.motivo === "no_cfdi");
  });

  it("rechaza DOCTYPE y entidades externas (XXE)", () => {
    const xxe = `<?xml version="1.0"?>
<!DOCTYPE cfdi:Comprobante [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Total="&xxe;"/>`;
    assert.throws(() => parsearXml(xxe, "xxe.xml"), (e: unknown) => e instanceof CfdiError && e.motivo === "xml_no_seguro");
    const doctype = `<!doctype html><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0"/>`;
    assert.throws(() => parsearXml(doctype, "dt.xml"), (e: unknown) => e instanceof CfdiError && e.motivo === "xml_no_seguro");
  });

  it("rechaza versiones no soportadas y namespaces ajenos", () => {
    assert.throws(
      () => parsearXml('<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/2" Version="3.2"/>', "v32.xml"),
      (e: unknown) => e instanceof CfdiError && e.motivo === "version_no_soportada",
    );
    assert.throws(
      () => parsearXml('<cfdi:Comprobante xmlns:cfdi="http://ejemplo.invalid/otro" Version="4.0"/>', "ns.xml"),
      (e: unknown) => e instanceof CfdiError && e.motivo === "no_cfdi",
    );
  });

  it("rechaza montos que no son números", () => {
    assert.throws(
      () => parsearXml('<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" SubTotal="abc" Total="1"/>', "m.xml"),
      (e: unknown) => e instanceof CfdiError && e.motivo === "monto_invalido",
    );
  });

  it("acepta entidades predefinidas y decodifica acentos", () => {
    const xml = '<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Total="1"><cfdi:Emisor Rfc="XAXX010101000" Nombre="CAF&amp;Eacute; &lt;Prueba&gt;"/></cfdi:Comprobante>';
    const c = parsearXml(xml, "ent.xml");
    assert.equal(c.emisorNombre, "CAF&Eacute; <Prueba>");
  });

  it("busca archivos, carpetas y subcarpetas sin repetir", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "cfdi-js-"));
    await mkdir(path.join(dir, "sub", "mas"), { recursive: true });
    const contenido = await import("node:fs/promises").then((fs) => fs.readFile(fixture("ingreso_40.xml")));
    await writeFile(path.join(dir, "a.xml"), contenido);
    await writeFile(path.join(dir, "nota.txt"), "no es xml");
    await writeFile(path.join(dir, "sub", "b.XML"), contenido);
    await writeFile(path.join(dir, "sub", "mas", "c.xml"), contenido);

    const plano = await buscarXml([dir]);
    assert.deepEqual(plano.encontrados.map((p) => path.basename(p)), ["a.xml"]);

    const recursivo = await buscarXml([dir], true);
    assert.equal(recursivo.encontrados.length, 3);

    const repetido = await buscarXml([path.join(dir, "a.xml"), path.join(dir, "a.xml"), dir]);
    assert.equal(repetido.encontrados.length, 1);

    const lote = await leerLote([dir, path.join(dir, "nota.txt"), path.join(dir, "no-existe")], true);
    assert.equal(lote.comprobantes.length, 3);
    assert.deepEqual(lote.comprobantes.map((c) => c.archivo).sort(), ["a.xml", path.join("sub", "b.XML"), path.join("sub", "mas", "c.xml")].sort());
    assert.equal(lote.fallidos.length, 2);
  });

  it("lee un lote con archivos buenos y malos sin detenerse", async () => {
    const lote = await leerLote([FIXTURES]);
    assert.equal(lote.comprobantes.length, 7);
    assert.equal(lote.fallidos.length, 2);
  });
});
