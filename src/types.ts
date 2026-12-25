/** Estructuras que representan un CFDI ya leído. Los montos se guardan como texto decimal exacto. */

export interface Concepto {
  claveProdServ: string;
  noIdentificacion: string;
  cantidad: string | null;
  claveUnidad: string;
  unidad: string;
  descripcion: string;
  valorUnitario: string | null;
  importe: string | null;
  descuento: string | null;
  objetoImp: string;
}

/** Un traslado o una retención, a nivel comprobante o de concepto. */
export interface Impuesto {
  /** "Traslado" o "Retención". */
  tipo: "Traslado" | "Retención";
  /** 001 ISR, 002 IVA, 003 IEPS. */
  impuesto: string;
  tipoFactor: string;
  tasaOCuota: string | null;
  base: string | null;
  importe: string | null;
  nivel: "comprobante" | "concepto";
  /** Número de partida (1..n) cuando nivel === "concepto". */
  concepto: number | null;
}

export const NOMBRES_IMPUESTO: Readonly<Record<string, string>> = {
  "001": "ISR",
  "002": "IVA",
  "003": "IEPS",
};

export interface Comprobante {
  archivo: string;
  ruta: string | null;
  version: string;
  serie: string;
  folio: string;
  fecha: string;
  tipoComprobante: string;
  moneda: string;
  tipoCambio: string | null;
  formaPago: string;
  metodoPago: string;
  lugarExpedicion: string;
  subtotal: string | null;
  descuento: string | null;
  totalTraslados: string | null;
  totalRetenciones: string | null;
  ivaTrasladado: string;
  isrRetenido: string;
  iepsTrasladado: string;
  total: string | null;
  emisorRfc: string;
  emisorNombre: string;
  emisorRegimen: string;
  receptorRfc: string;
  receptorNombre: string;
  receptorUsoCfdi: string;
  uuid: string;
  fechaTimbrado: string;
  conceptos: Concepto[];
  impuestos: Impuesto[];
}

/** Un XML que no se pudo convertir: malformado, ilegible o no es CFDI. */
export interface ArchivoFallido {
  archivo: string;
  motivo: string;
  detalle: string;
  ruta: string | null;
}

export interface Lote {
  comprobantes: Comprobante[];
  fallidos: ArchivoFallido[];
}
