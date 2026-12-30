# cfdi-to-excel

[![CI](https://github.com/canaya2002/cfdi-to-excel-js/actions/workflows/ci.yml/badge.svg)](https://github.com/canaya2002/cfdi-to-excel-js/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/cfdi-to-excel.svg)](https://www.npmjs.com/package/cfdi-to-excel)
[![Node.js 20+](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-green.svg)](LICENSE)

**Español** · [English below](#english)

Convierte archivos XML de CFDI 4.0 y 3.3 (SAT, México) en lote a un libro de Excel con varias hojas o a archivos CSV, y revisa la consistencia del lote antes de entregarlo a contabilidad. Funciona como librería de Node.js y como herramienta de línea de comandos.

Es la versión para Node.js y TypeScript del paquete [cfdi-to-excel para Python](https://github.com/canaya2002/cfdi-to-excel) ([PyPI](https://pypi.org/project/cfdi-to-excel/)), y el paquete open source hermano de la herramienta web gratuita [CFDI a Excel](https://www.carlosanayaruiz.com/es/herramientas/cfdi-a-excel). Si prefieres no instalar nada, esa herramienta convierte los XML directamente en el navegador.

## Características

- Lee CFDI 4.0 y 3.3 respetando los namespaces del SAT y del Timbre Fiscal Digital.
- Extrae versión, serie, folio, fecha, tipo de comprobante, moneda, tipo de cambio, forma y método de pago, subtotal, descuento, traslados, retenciones, desglose de IVA, ISR e IEPS, total, emisor, receptor, UUID, fecha de timbrado y conceptos.
- Acepta archivos sueltos, varios archivos, carpetas y subcarpetas (`--recursive`).
- Genera un `.xlsx` real con cuatro hojas: `Comprobantes`, `Conceptos`, `Impuestos` y `Auditoria`, con encabezados con estilo, anchos ajustados, primera fila fija y filtros.
- Exporta CSV en UTF-8 con BOM, para que Excel muestre bien los acentos.
- Revisa la aritmética con enteros escalados (`BigInt`), sin errores de punto flotante.
- Neutraliza textos que Excel podría interpretar como fórmulas (`=`, `+`, `-`, `@`, tabulador o retorno de carro al inicio), sin convertir los montos ni los descuentos negativos en texto.
- Rechaza XML con `<!DOCTYPE` o entidades declaradas, para evitar ataques XXE.
- Un XML roto no detiene el lote: se reporta en la hoja de auditoría y el resto se exporta.
- Escrito en TypeScript estricto, con tipos incluidos. Solo depende de `fast-xml-parser` y `write-excel-file`.

## Instalación

```bash
npm install cfdi-to-excel
```

Para usar el CLI sin instalarlo en el proyecto:

```bash
npx cfdi-to-excel ./xmls -o reporte.xlsx
```

Desde el repositorio:

```bash
git clone https://github.com/canaya2002/cfdi-to-excel-js.git
cd cfdi-to-excel-js
npm ci
npm run build
node dist/cli.js ./xmls -o reporte.xlsx
```

## Uso desde la terminal

```bash
# Un libro de Excel a partir de una carpeta
cfdi-to-excel ./xmls -o reporte.xlsx

# Incluir subcarpetas y generar también CSV
cfdi-to-excel ./xmls -o reporte.xlsx --csv reporte --recursive

# Varios archivos
cfdi-to-excel enero/a.xml enero/b.xml -o enero.xlsx

# Solo CSV
cfdi-to-excel ./xmls --csv reporte --no-xlsx

# Código de salida 2 si la auditoría encuentra errores
cfdi-to-excel ./xmls -o reporte.xlsx --strict
```

| Opción | Descripción |
| --- | --- |
| `-o, --output ARCHIVO` | Libro `.xlsx` de salida (por defecto `cfdi.xlsx`). |
| `--csv PREFIJO` | Genera `PREFIJO.csv` con los comprobantes y, junto a él, `PREFIJO_conceptos.csv`, `PREFIJO_impuestos.csv` y `PREFIJO_auditoria.csv`. |
| `--no-xlsx` | No genera el libro de Excel. Requiere `--csv`. |
| `-r, --recursive` | Busca XML también en subcarpetas. |
| `--strict` | Termina con código 2 si hay errores de auditoría. El reporte se genera de todos modos. |
| `-q, --quiet` | No imprime el resumen. |
| `--version` | Muestra la versión. |
| `-h, --help` | Muestra la ayuda. |

Códigos de salida: `0` correcto, `1` error de uso o de escritura, `2` errores de auditoría con `--strict`.

## Uso desde TypeScript

```ts
import { auditarLote, exportarCsv, exportarXlsx, leerLote } from "cfdi-to-excel";

const lote = await leerLote(["./xmls"], true);
const hallazgos = auditarLote(lote);

await exportarXlsx(lote, hallazgos, "reporte.xlsx");
await exportarCsv(lote, hallazgos, "reporte");

for (const c of lote.comprobantes) {
  console.log(c.uuid, c.emisorRfc, c.total, c.moneda);
}

for (const h of hallazgos) {
  console.log(h.severidad, h.codigo, h.archivo, h.mensaje);
}
```

También puedes leer un XML que ya tienes en memoria con `parsearXml(contenido, "factura.xml")`.

## Auditoría del lote

La auditoría busca:

- UUID duplicados dentro del lote.
- Diferencias aritméticas: `SubTotal - Descuento + Traslados - Retenciones` contra `Total`, con tolerancia de `0.02`.
- XML sin UUID (sin `TimbreFiscalDigital`).
- XML malformados, XML con `DOCTYPE` y archivos que no son CFDI.
- Montos que no son números.
- Mezcla de monedas en el mismo lote (advertencia).

> La auditoría es una verificación local de estructura y aritmética. **No valida la vigencia ni el estatus de los CFDI ante el SAT.**

## Arquitectura

```
XML (archivo, carpeta) ──> parser.ts ──> Lote { comprobantes, fallidos }
                                          │
                                          ├──> audit.ts ──> Hallazgo[]
                                          │
                                          └──> exporters.ts ──> .xlsx (4 hojas) / CSV (4 archivos)
                                                                  ^
cli.ts ── opciones, resumen en consola, código de salida ─────────┘
```

| Módulo | Responsabilidad |
| --- | --- |
| `src/parser.ts` | Busca los XML, rechaza `DOCTYPE`, valida que el documento esté bien formado y extrae los datos del CFDI. |
| `src/audit.ts` | Revisa duplicados, aritmética, timbrado, archivos fallidos y monedas. |
| `src/decimal.ts` | Suma y compara montos como enteros escalados. |
| `src/exporters.ts` | Escribe el libro de Excel y los CSV, y neutraliza fórmulas. |
| `src/cli.ts` | Interfaz de línea de comandos. |

## Desarrollo

```bash
npm ci
npm run typecheck
npm test
npm run build
npm pack --dry-run
```

Las pruebas usan únicamente XML sintéticos con los RFC genéricos `XAXX010101000` y `XEXX010101000`.

## Licencia

[MIT](LICENSE) © 2026 Carlos Anaya Ruiz.

## Autor

Carlos Anaya Ruiz — fundador de la consultora de software, automatización e IA en Ciudad de México (desde mayo 2024; 40 proyectos, 25 empresas, USD 150K, más de 25,000 seguidores en redes)

- Sitio: [https://www.carlosanayaruiz.com](https://www.carlosanayaruiz.com)
- Herramienta web CFDI a Excel: [https://www.carlosanayaruiz.com/es/herramientas/cfdi-a-excel](https://www.carlosanayaruiz.com/es/herramientas/cfdi-a-excel)
- Consultora de software en México: [https://www.carlosanayaruiz.com/es/consultora-de-software-mexico](https://www.carlosanayaruiz.com/es/consultora-de-software-mexico)
- Enlaces y redes: [https://www.carlosanayaruiz.com/es/enlaces?src=gh](https://www.carlosanayaruiz.com/es/enlaces?src=gh)
- Versión en Python: [https://github.com/canaya2002/cfdi-to-excel](https://github.com/canaya2002/cfdi-to-excel) · [PyPI](https://pypi.org/project/cfdi-to-excel/)

---

## English

Converts batches of CFDI 4.0 and 3.3 XML files (SAT, Mexico) into a multi-sheet Excel workbook or CSV files, and checks the consistency of the batch before it goes to accounting. It works both as a Node.js library and as a command-line tool.

It is the Node.js and TypeScript edition of [cfdi-to-excel for Python](https://github.com/canaya2002/cfdi-to-excel) ([PyPI](https://pypi.org/project/cfdi-to-excel/)), and the open source companion of the free web tool [CFDI to Excel](https://www.carlosanayaruiz.com/en/tools/cfdi-to-excel), which converts the XML files directly in the browser.

### Features

- Reads CFDI 4.0 and 3.3, honoring the SAT and Timbre Fiscal Digital namespaces.
- Extracts version, series, folio, date, voucher type, currency, exchange rate, payment form and method, subtotal, discount, transferred and withheld taxes, IVA, ISR and IEPS breakdown, total, issuer, receiver, UUID, stamping date and line items.
- Accepts single files, multiple files, folders and subfolders (`--recursive`).
- Writes a real `.xlsx` workbook with four sheets: `Comprobantes`, `Conceptos`, `Impuestos` and `Auditoria`.
- Writes CSV as UTF-8 with BOM so Excel shows accented characters correctly.
- Checks totals with scaled integers (`BigInt`), avoiding floating-point drift.
- Neutralizes text that spreadsheets could treat as a formula (`=`, `+`, `-`, `@`, tab or carriage return at the start) while keeping amounts and negative discounts numeric.
- Rejects XML that declares `<!DOCTYPE` or entities, to prevent XXE attacks.
- A broken XML file does not stop the batch; it is listed in the audit sheet.
- Written in strict TypeScript with bundled type declarations. Runtime dependencies: `fast-xml-parser` and `write-excel-file`.

### Installation

```bash
npm install cfdi-to-excel
```

### Command line

```bash
cfdi-to-excel ./xmls -o report.xlsx
cfdi-to-excel ./xmls -o report.xlsx --csv report --recursive
cfdi-to-excel ./xmls --csv report --no-xlsx
cfdi-to-excel ./xmls -o report.xlsx --strict
```

`--csv report` writes `report.csv` plus `report_conceptos.csv`, `report_impuestos.csv` and `report_auditoria.csv`. `--strict` exits with code 2 when the audit finds errors; the report is still written.

### TypeScript

```ts
import { auditarLote, exportarXlsx, leerLote } from "cfdi-to-excel";

const batch = await leerLote(["./xmls"], true);
const findings = auditarLote(batch);
await exportarXlsx(batch, findings, "report.xlsx");
```

### Batch audit

The audit looks for duplicated UUIDs, arithmetic mismatches (`SubTotal - Descuento + Traslados - Retenciones` versus `Total`, tolerance 0.02), XML files without a UUID, malformed XML, files that declare a `DOCTYPE`, files that are not CFDI, invalid amounts and mixed currencies.

> The audit is a local check of structure and arithmetic. **It does not validate CFDI validity or status with the SAT.**

### License

[MIT](LICENSE) © 2026 Carlos Anaya Ruiz.

### Author

Carlos Anaya Ruiz — fundador de la consultora de software, automatización e IA en Ciudad de México (desde mayo 2024; 40 proyectos, 25 empresas, USD 150K, más de 25,000 seguidores en redes)

- Website: [https://www.carlosanayaruiz.com](https://www.carlosanayaruiz.com)
- Browser tool (English): [https://www.carlosanayaruiz.com/en/tools/cfdi-to-excel](https://www.carlosanayaruiz.com/en/tools/cfdi-to-excel)
- Software consultancy in Mexico: [https://www.carlosanayaruiz.com/es/consultora-de-software-mexico](https://www.carlosanayaruiz.com/es/consultora-de-software-mexico)
- Links: [https://www.carlosanayaruiz.com/es/enlaces?src=gh](https://www.carlosanayaruiz.com/es/enlaces?src=gh)
- Python edition: [https://github.com/canaya2002/cfdi-to-excel](https://github.com/canaya2002/cfdi-to-excel) · [PyPI](https://pypi.org/project/cfdi-to-excel/)


---

## Soporte e implementación empresarial

¿Necesitas integrar esta utilidad con tu ERP, flujos de facturación, tableros ejecutivos o automatizaciones internas?

En **Carlos Anaya Ruiz · Consultoría de Software** diseñamos e implementamos integraciones a la medida, portales B2B y automatizaciones en Python e inteligencia artificial para empresas en México y Norteamérica.

- Sitio oficial: [carlosanayaruiz.com](https://www.carlosanayaruiz.com)
- Diagnóstico de automatización: [carlosanayaruiz.com/es/diagnostico](https://www.carlosanayaruiz.com/es/diagnostico)
- Programa de aliados técnicos: [carlosanayaruiz.com/es/aliados](https://www.carlosanayaruiz.com/es/aliados)
