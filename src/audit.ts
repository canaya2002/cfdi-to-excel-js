/**
 * Auditoría local de consistencia de un lote de CFDI.
 *
 * Revisa estructura y aritmética de los XML en tu equipo. No consulta al SAT,
 * así que no dice si un comprobante está vigente o cancelado.
 */

import { aEscalado, desdeEscalado, dosDecimales, escalaDe } from "./decimal.js";
import type { Comprobante, Lote } from "./types.js";

export const TOLERANCIA = "0.02";

export const AVISO_ALCANCE =
  "Esta auditoría es una verificación local de estructura y aritmética. " +
  "No valida la vigencia ni el estatus de los CFDI ante el SAT.";

export type Severidad = "error" | "advertencia" | "info";

export interface Hallazgo {
  severidad: Severidad;
  codigo: string;
  archivo: string;
  uuid: string;
  mensaje: string;
}

// motivo del parser -> [código de hallazgo, severidad]
const MOTIVOS: Record<string, [string, Severidad]> = {
  malformado: ["xml_malformado", "error"],
  xml_no_seguro: ["xml_malformado", "error"],
  no_cfdi: ["no_es_cfdi", "error"],
  version_no_soportada: ["no_es_cfdi", "error"],
  monto_invalido: ["monto_invalido", "error"],
  ilegible: ["ilegible", "error"],
  demasiado_grande: ["ilegible", "error"],
  no_encontrado: ["ruta_no_encontrada", "error"],
};

function abs(valor: bigint): bigint {
  return valor < 0n ? -valor : valor;
}

export function revisarAritmetica(c: Comprobante, tolerancia: string = TOLERANCIA): Hallazgo | null {
  if (c.subtotal === null || c.total === null) {
    const faltan = [c.subtotal === null ? "SubTotal" : null, c.total === null ? "Total" : null].filter(
      (n): n is string => n !== null,
    );
    return {
      severidad: "error",
      codigo: "aritmetica",
      archivo: c.archivo,
      uuid: c.uuid,
      mensaje: `Falta ${faltan.join(" y ")}; no se puede revisar el total`,
    };
  }

  const descuento = c.descuento ?? "0";
  const traslados = c.totalTraslados ?? "0";
  const retenciones = c.totalRetenciones ?? "0";
  // Todo se lleva a enteros escalados para que 0.1 + 0.2 no arrastre errores binarios.
  const escala = Math.max(2, escalaDe([c.subtotal, descuento, traslados, retenciones, c.total, tolerancia]));
  const esperado =
    aEscalado(c.subtotal, escala) -
    aEscalado(descuento, escala) +
    aEscalado(traslados, escala) -
    aEscalado(retenciones, escala);
  const diferencia = esperado - aEscalado(c.total, escala);
  if (abs(diferencia) <= aEscalado(tolerancia, escala)) return null;

  const esperadoTexto = desdeEscalado(esperado, escala);
  const mensaje =
    `Subtotal ${dosDecimales(c.subtotal)} - descuento ${dosDecimales(descuento)} + traslados ${dosDecimales(traslados)} ` +
    `- retenciones ${dosDecimales(retenciones)} = ${dosDecimales(esperadoTexto)}, pero el Total dice ${dosDecimales(c.total)} ` +
    `(diferencia ${dosDecimales(desdeEscalado(diferencia, escala))})`;
  return { severidad: "error", codigo: "aritmetica", archivo: c.archivo, uuid: c.uuid, mensaje };
}

/** Devuelve los hallazgos del lote, en orden: archivos fallidos, por comprobante y de lote. */
export function auditarLote(lote: Lote, tolerancia: string = TOLERANCIA): Hallazgo[] {
  const hallazgos: Hallazgo[] = [];

  for (const fallido of lote.fallidos) {
    const [codigo, severidad] = MOTIVOS[fallido.motivo] ?? ["no_es_cfdi", "error"];
    hallazgos.push({ severidad, codigo, archivo: fallido.archivo, uuid: "", mensaje: fallido.detalle });
  }

  const porUuid = new Map<string, Comprobante[]>();
  for (const c of lote.comprobantes) {
    if (c.uuid) {
      const grupo = porUuid.get(c.uuid) ?? [];
      grupo.push(c);
      porUuid.set(c.uuid, grupo);
    } else {
      hallazgos.push({
        severidad: "error",
        codigo: "sin_uuid",
        archivo: c.archivo,
        uuid: "",
        mensaje: "El XML no tiene TimbreFiscalDigital (sin UUID)",
      });
    }
    const problema = revisarAritmetica(c, tolerancia);
    if (problema !== null) hallazgos.push(problema);
  }

  for (const [uuid, grupo] of porUuid) {
    if (grupo.length > 1) {
      const archivos = grupo.map((c) => c.archivo).join(", ");
      for (const c of grupo) {
        hallazgos.push({
          severidad: "error",
          codigo: "uuid_duplicado",
          archivo: c.archivo,
          uuid,
          mensaje: `El UUID aparece ${grupo.length} veces en el lote: ${archivos}`,
        });
      }
    }
  }

  const monedas = [...new Set(lote.comprobantes.map((c) => c.moneda || "(sin moneda)"))].sort();
  if (monedas.length > 1) {
    hallazgos.push({
      severidad: "advertencia",
      codigo: "monedas_mixtas",
      archivo: "",
      uuid: "",
      mensaje: `El lote mezcla monedas: ${monedas.join(", ")}`,
    });
  }

  return hallazgos;
}

export function tieneErrores(hallazgos: Hallazgo[]): boolean {
  return hallazgos.some((h) => h.severidad === "error");
}
