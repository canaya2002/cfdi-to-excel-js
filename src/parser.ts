/** Lectura de CFDI 4.0 y 3.3 a partir de archivos XML. */

import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { XMLParser, XMLValidator } from "fast-xml-parser";

import { esDecimal, sumar } from "./decimal.js";
import type { ArchivoFallido, Comprobante, Concepto, Impuesto, Lote } from "./types.js";

export const NS_CFDI: Readonly<Record<string, string>> = {
  "4.0": "http://www.sat.gob.mx/cfd/4",
  "3.3": "http://www.sat.gob.mx/cfd/3",
};
export const NS_TFD = "http://www.sat.gob.mx/TimbreFiscalDigital";

/** Un CFDI normal pesa unos cuantos KB; algo mucho más grande casi siempre es otra cosa. */
export const MAX_BYTES = 20 * 1024 * 1024;

/** El archivo no se pudo leer como CFDI. `motivo` es una clave corta. */
export class CfdiError extends Error {
  readonly motivo: string;
  readonly detalle: string;

  constructor(motivo: string, detalle: string) {
    super(detalle);
    this.name = "CfdiError";
    this.motivo = motivo;
    this.detalle = detalle;
  }
}

type Nodo = Record<string, unknown>;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: false,
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: true,
  // Solo se expanden las entidades predefinidas de XML y referencias numéricas;
  // las entidades declaradas por el documento se rechazan antes de llegar aquí.
  processEntities: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
});

function esNodo(valor: unknown): valor is Nodo {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function nombreLocal(nombre: string): string {
  const i = nombre.indexOf(":");
  return i === -1 ? nombre : nombre.slice(i + 1);
}

function prefijo(nombre: string): string {
  const i = nombre.indexOf(":");
  return i === -1 ? "" : nombre.slice(0, i);
}

function hijos(nodo: Nodo | null, nombre: string): Nodo[] {
  if (nodo === null) return [];
  const resultado: Nodo[] = [];
  for (const [clave, valor] of Object.entries(nodo)) {
    if (clave.startsWith("@_") || nombreLocal(clave) !== nombre) continue;
    const lista = Array.isArray(valor) ? valor : [valor];
    for (const item of lista) {
      if (esNodo(item)) resultado.push(item);
      else if (typeof item === "string" || item === "") resultado.push({});
    }
  }
  return resultado;
}

function hijo(nodo: Nodo | null, nombre: string): Nodo | null {
  return hijos(nodo, nombre)[0] ?? null;
}

function attr(nodo: Nodo | null, nombre: string): string {
  if (nodo === null) return "";
  const valor = nodo[`@_${nombre}`];
  if (valor === undefined || valor === null) return "";
  return String(valor).trim();
}

function decimal(valor: string, campo: string): string | null {
  if (!valor) return null;
  if (!esDecimal(valor) || !Number.isFinite(Number(valor))) {
    throw new CfdiError("monto_invalido", `El atributo ${campo} no es un número: ${JSON.stringify(valor)}`);
  }
  return valor.startsWith("+") ? valor.slice(1) : valor;
}

function leerImpuestos(nodoImpuestos: Nodo | null, nivel: Impuesto["nivel"], concepto: number | null): Impuesto[] {
  if (nodoImpuestos === null) return [];
  const resultado: Impuesto[] = [];
  const grupos: Array<[string, Impuesto["tipo"], string]> = [
    ["Traslados", "Traslado", "Traslado"],
    ["Retenciones", "Retención", "Retencion"],
  ];
  for (const [grupo, tipo, nombre] of grupos) {
    const contenedor = hijo(nodoImpuestos, grupo);
    if (contenedor === null) continue;
    for (const nodo of hijos(contenedor, nombre)) {
      resultado.push({
        tipo,
        impuesto: attr(nodo, "Impuesto"),
        tipoFactor: attr(nodo, "TipoFactor"),
        tasaOCuota: decimal(attr(nodo, "TasaOCuota"), "TasaOCuota"),
        base: decimal(attr(nodo, "Base"), "Base"),
        importe: decimal(attr(nodo, "Importe"), "Importe"),
        nivel,
        concepto,
      });
    }
  }
  return resultado;
}

interface Encontrado {
  nombre: string;
  nodo: Nodo;
}

function buscarPorNombre(nodo: Nodo, nombre: string, salida: Encontrado[]): void {
  for (const [clave, valor] of Object.entries(nodo)) {
    if (clave.startsWith("@_")) continue;
    const lista = Array.isArray(valor) ? valor : [valor];
    for (const item of lista) {
      if (!esNodo(item)) continue;
      if (nombreLocal(clave) === nombre) salida.push({ nombre: clave, nodo: item });
      buscarPorNombre(item, nombre, salida);
    }
  }
}

function buscarTimbre(raiz: Nodo): Nodo | null {
  // El timbre vive en cfdi:Complemento, pero algunos PAC lo anidan distinto;
  // se busca en todo el árbol y se prefiere el que declara el namespace del TFD.
  const candidatos: Encontrado[] = [];
  buscarPorNombre(raiz, "TimbreFiscalDigital", candidatos);
  for (const c of candidatos) {
    const p = prefijo(c.nombre);
    const ns = p ? attr(c.nodo, `xmlns:${p}`) : attr(c.nodo, "xmlns");
    if (ns === NS_TFD) return c.nodo;
  }
  return candidatos[0]?.nodo ?? null;
}

function decodificar(datos: Uint8Array): string {
  const cabecera = Buffer.from(datos.subarray(0, 200)).toString("latin1");
  const m = /encoding\s*=\s*["']([^"']+)["']/i.exec(cabecera);
  const encoding = (m?.[1] ?? "utf-8").toLowerCase();
  if (encoding === "iso-8859-1" || encoding === "latin1" || encoding === "windows-1252") {
    return Buffer.from(datos).toString("latin1");
  }
  let texto = Buffer.from(datos).toString("utf8");
  if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);
  return texto;
}

/** Convierte el contenido de un XML en un Comprobante. */
export function parsearXml(datos: Uint8Array | string, archivo: string, ruta: string | null = null): Comprobante {
  const bytes = typeof datos === "string" ? Buffer.from(datos, "utf8") : Buffer.from(datos);
  const crudo = bytes.toString("latin1").toUpperCase();
  if (crudo.includes("<!DOCTYPE") || crudo.includes("<!ENTITY")) {
    throw new CfdiError("xml_no_seguro", "El XML declara DOCTYPE o entidades; no se procesa");
  }
  const texto = decodificar(bytes);

  const validacion = XMLValidator.validate(texto, { allowBooleanAttributes: false });
  if (validacion !== true) {
    const err = validacion.err;
    throw new CfdiError("malformado", `XML malformado: ${err.msg} (línea ${err.line})`);
  }

  let documento: Nodo;
  try {
    documento = xmlParser.parse(texto) as Nodo;
  } catch (error) {
    throw new CfdiError("malformado", `XML malformado: ${error instanceof Error ? error.message : String(error)}`);
  }

  const raices = Object.keys(documento).filter((k) => !k.startsWith("@_") && !k.startsWith("?"));
  const nombreRaiz = raices[0];
  if (nombreRaiz === undefined || raices.length !== 1) {
    throw new CfdiError("no_cfdi", "El XML no tiene un único elemento raíz");
  }
  if (nombreLocal(nombreRaiz) !== "Comprobante") {
    throw new CfdiError("no_cfdi", `El elemento raíz es <${nombreLocal(nombreRaiz)}>, no <cfdi:Comprobante>`);
  }
  const raizValor = documento[nombreRaiz];
  if (!esNodo(raizValor)) {
    throw new CfdiError("no_cfdi", "El elemento raíz <cfdi:Comprobante> está vacío");
  }
  const raiz = raizValor;

  const version = attr(raiz, "Version") || attr(raiz, "version");
  const p = prefijo(nombreRaiz);
  const ns = p ? attr(raiz, `xmlns:${p}`) : attr(raiz, "xmlns");
  const nsEsperado = NS_CFDI[version];
  if (nsEsperado === undefined) {
    throw new CfdiError("version_no_soportada", `Versión de CFDI no soportada: ${version || "(sin versión)"}`);
  }
  if (ns && ns !== nsEsperado) {
    throw new CfdiError("no_cfdi", `El namespace ${ns} no corresponde a CFDI ${version}`);
  }

  const c: Comprobante = {
    archivo,
    ruta,
    version,
    serie: attr(raiz, "Serie"),
    folio: attr(raiz, "Folio"),
    fecha: attr(raiz, "Fecha"),
    tipoComprobante: attr(raiz, "TipoDeComprobante"),
    moneda: attr(raiz, "Moneda").toUpperCase(),
    tipoCambio: decimal(attr(raiz, "TipoCambio"), "TipoCambio"),
    formaPago: attr(raiz, "FormaPago"),
    metodoPago: attr(raiz, "MetodoPago"),
    lugarExpedicion: attr(raiz, "LugarExpedicion"),
    subtotal: decimal(attr(raiz, "SubTotal"), "SubTotal"),
    descuento: decimal(attr(raiz, "Descuento"), "Descuento"),
    totalTraslados: null,
    totalRetenciones: null,
    ivaTrasladado: "0",
    isrRetenido: "0",
    iepsTrasladado: "0",
    total: decimal(attr(raiz, "Total"), "Total"),
    emisorRfc: "",
    emisorNombre: "",
    emisorRegimen: "",
    receptorRfc: "",
    receptorNombre: "",
    receptorUsoCfdi: "",
    uuid: "",
    fechaTimbrado: "",
    conceptos: [],
    impuestos: [],
  };

  const emisor = hijo(raiz, "Emisor");
  c.emisorRfc = attr(emisor, "Rfc").toUpperCase();
  c.emisorNombre = attr(emisor, "Nombre");
  c.emisorRegimen = attr(emisor, "RegimenFiscal");

  const receptor = hijo(raiz, "Receptor");
  c.receptorRfc = attr(receptor, "Rfc").toUpperCase();
  c.receptorNombre = attr(receptor, "Nombre");
  c.receptorUsoCfdi = attr(receptor, "UsoCFDI");

  const impuestosConcepto: Impuesto[] = [];
  const conceptos = hijo(raiz, "Conceptos");
  for (const [indice, nodo] of hijos(conceptos, "Concepto").entries()) {
    const concepto: Concepto = {
      claveProdServ: attr(nodo, "ClaveProdServ"),
      noIdentificacion: attr(nodo, "NoIdentificacion"),
      cantidad: decimal(attr(nodo, "Cantidad"), "Cantidad"),
      claveUnidad: attr(nodo, "ClaveUnidad"),
      unidad: attr(nodo, "Unidad"),
      descripcion: attr(nodo, "Descripcion"),
      valorUnitario: decimal(attr(nodo, "ValorUnitario"), "ValorUnitario"),
      importe: decimal(attr(nodo, "Importe"), "Importe"),
      descuento: decimal(attr(nodo, "Descuento"), "Descuento"),
      objetoImp: attr(nodo, "ObjetoImp"),
    };
    c.conceptos.push(concepto);
    impuestosConcepto.push(...leerImpuestos(hijo(nodo, "Impuestos"), "concepto", indice + 1));
  }

  // Solo el nodo cfdi:Impuestos hijo directo del comprobante; los de cada concepto
  // son el detalle y sumarlos duplicaría los importes.
  const impuestosGlobales = hijo(raiz, "Impuestos");
  const impuestosComprobante = leerImpuestos(impuestosGlobales, "comprobante", null);
  c.impuestos = [...impuestosComprobante, ...impuestosConcepto];

  const baseCalculo = impuestosComprobante.length > 0 ? impuestosComprobante : impuestosConcepto;
  let traslados = decimal(attr(impuestosGlobales, "TotalImpuestosTrasladados"), "TotalImpuestosTrasladados");
  let retenciones = decimal(attr(impuestosGlobales, "TotalImpuestosRetenidos"), "TotalImpuestosRetenidos");
  if (traslados === null && baseCalculo.some((i) => i.tipo === "Traslado")) {
    traslados = sumar(baseCalculo.filter((i) => i.tipo === "Traslado").map((i) => i.importe));
  }
  if (retenciones === null && baseCalculo.some((i) => i.tipo === "Retención")) {
    retenciones = sumar(baseCalculo.filter((i) => i.tipo === "Retención").map((i) => i.importe));
  }
  c.totalTraslados = traslados;
  c.totalRetenciones = retenciones;

  c.ivaTrasladado = sumar(baseCalculo.filter((i) => i.tipo === "Traslado" && i.impuesto === "002").map((i) => i.importe));
  c.iepsTrasladado = sumar(baseCalculo.filter((i) => i.tipo === "Traslado" && i.impuesto === "003").map((i) => i.importe));
  c.isrRetenido = sumar(baseCalculo.filter((i) => i.tipo === "Retención" && i.impuesto === "001").map((i) => i.importe));

  const timbre = buscarTimbre(raiz);
  if (timbre !== null) {
    c.uuid = attr(timbre, "UUID").toUpperCase();
    c.fechaTimbrado = attr(timbre, "FechaTimbrado");
  }
  return c;
}

/** Lee un archivo XML y devuelve el comprobante. Lanza CfdiError si falla. */
export async function leerCfdi(ruta: string): Promise<Comprobante> {
  let datos: Buffer;
  try {
    const info = await stat(ruta);
    if (info.size > MAX_BYTES) {
      throw new CfdiError("demasiado_grande", `El archivo pesa ${info.size} bytes; el límite es ${MAX_BYTES}`);
    }
    datos = await readFile(ruta);
  } catch (error) {
    if (error instanceof CfdiError) throw error;
    const detalle = error instanceof Error && "code" in error ? String((error as NodeJS.ErrnoException).code) : String(error);
    throw new CfdiError("ilegible", `No se pudo leer el archivo: ${detalle}`);
  }
  return parsearXml(datos, path.basename(ruta), ruta);
}

function esXml(ruta: string): boolean {
  return path.extname(ruta).toLowerCase() === ".xml";
}

async function listarXml(carpeta: string, recursivo: boolean): Promise<string[]> {
  const salida: string[] = [];
  const entradas = await readdir(carpeta, { withFileTypes: true });
  for (const entrada of entradas.sort((a, b) => a.name.localeCompare(b.name))) {
    const completa = path.join(carpeta, entrada.name);
    if (entrada.isDirectory()) {
      if (recursivo) salida.push(...(await listarXml(completa, true)));
    } else if (entrada.isFile() && esXml(completa)) {
      salida.push(completa);
    } else if (entrada.isSymbolicLink()) {
      // Se siguen enlaces a archivos XML, pero no a carpetas, para evitar ciclos.
      try {
        const destino = await stat(completa);
        if (destino.isFile() && esXml(completa)) salida.push(completa);
      } catch {
        // Enlace roto: se ignora.
      }
    }
  }
  return salida;
}

export interface BusquedaXml {
  encontrados: string[];
  problemas: ArchivoFallido[];
}

/** Resuelve archivos y carpetas a una lista ordenada de XML, sin repetidos. */
export async function buscarXml(entradas: string[], recursivo = false): Promise<BusquedaXml> {
  const encontrados: string[] = [];
  const problemas: ArchivoFallido[] = [];
  const vistos = new Set<string>();

  const agregar = async (p: string): Promise<void> => {
    let clave: string;
    try {
      clave = await realpath(p);
    } catch {
      clave = path.resolve(p);
    }
    if (!vistos.has(clave)) {
      vistos.add(clave);
      encontrados.push(p);
    }
  };

  for (const entrada of entradas) {
    let info;
    try {
      info = await stat(entrada);
    } catch {
      problemas.push({ archivo: entrada, motivo: "no_encontrado", detalle: "La ruta no existe", ruta: entrada });
      continue;
    }
    if (info.isDirectory()) {
      for (const hijoRuta of await listarXml(entrada, recursivo)) await agregar(hijoRuta);
    } else if (info.isFile()) {
      if (esXml(entrada)) await agregar(entrada);
      else problemas.push({ archivo: entrada, motivo: "no_cfdi", detalle: "El archivo no tiene extensión .xml", ruta: entrada });
    } else {
      problemas.push({ archivo: entrada, motivo: "no_encontrado", detalle: "La ruta no es un archivo ni una carpeta", ruta: entrada });
    }
  }
  return { encontrados, problemas };
}

function nombreRelativo(ruta: string, bases: string[]): string {
  for (const base of bases) {
    const relativo = path.relative(base, ruta);
    if (relativo && !relativo.startsWith("..") && !path.isAbsolute(relativo)) return relativo;
  }
  return path.basename(ruta);
}

/** Lee todos los XML indicados (archivos o carpetas) sin detenerse en los que fallan. */
export async function leerLote(entradas: string[], recursivo = false): Promise<Lote> {
  const { encontrados, problemas } = await buscarXml(entradas, recursivo);
  const bases: string[] = [];
  for (const entrada of entradas) {
    try {
      if ((await lstat(entrada)).isDirectory() || (await stat(entrada)).isDirectory()) bases.push(entrada);
    } catch {
      // Ya se reporta como problema.
    }
  }
  const lote: Lote = { comprobantes: [], fallidos: [...problemas] };
  for (const ruta of encontrados) {
    const nombre = nombreRelativo(ruta, bases);
    try {
      const c = await leerCfdi(ruta);
      c.archivo = nombre;
      lote.comprobantes.push(c);
    } catch (error) {
      if (error instanceof CfdiError) {
        lote.fallidos.push({ archivo: nombre, motivo: error.motivo, detalle: error.detalle, ruta });
      } else {
        throw error;
      }
    }
  }
  return lote;
}
