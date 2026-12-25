/**
 * Aritmética decimal exacta con enteros escalados (BigInt).
 * Los montos de un CFDI llegan como texto; operar con ellos en punto flotante
 * puede producir diferencias de centavos que no existen en el XML.
 */

const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

export function esDecimal(valor: string): boolean {
  return DECIMAL.test(valor.trim());
}

interface Partes {
  negativo: boolean;
  entero: string;
  fraccion: string;
}

function partes(valor: string): Partes {
  let texto = valor.trim();
  let negativo = false;
  if (texto.startsWith("-")) {
    negativo = true;
    texto = texto.slice(1);
  } else if (texto.startsWith("+")) {
    texto = texto.slice(1);
  }
  const [entero = "", fraccion = ""] = texto.split(".");
  return { negativo, entero: entero || "0", fraccion };
}

export function escalaDe(valores: Array<string | null>): number {
  let escala = 0;
  for (const v of valores) {
    if (v !== null) escala = Math.max(escala, partes(v).fraccion.length);
  }
  return escala;
}

/** Convierte un decimal en texto a un entero escalado a 10^escala. */
export function aEscalado(valor: string, escala: number): bigint {
  const p = partes(valor);
  const fraccion = p.fraccion.padEnd(escala, "0").slice(0, escala);
  const magnitud = BigInt(p.entero + fraccion);
  return p.negativo ? -magnitud : magnitud;
}

/** Convierte un entero escalado de vuelta a texto con exactamente `escala` decimales. */
export function desdeEscalado(valor: bigint, escala: number): string {
  const negativo = valor < 0n;
  let digitos = (negativo ? -valor : valor).toString();
  if (escala === 0) return (negativo ? "-" : "") + digitos;
  digitos = digitos.padStart(escala + 1, "0");
  const entero = digitos.slice(0, digitos.length - escala);
  const fraccion = digitos.slice(digitos.length - escala);
  return `${negativo ? "-" : ""}${entero}.${fraccion}`;
}

/** Suma montos (los null cuentan como cero) y devuelve el resultado con al menos 2 decimales. */
export function sumar(valores: Array<string | null>): string {
  const escala = Math.max(2, escalaDe(valores));
  let total = 0n;
  for (const v of valores) {
    if (v !== null) total += aEscalado(v, escala);
  }
  return desdeEscalado(total, escala);
}

/** Representación numérica para celdas de Excel. */
export function aNumero(valor: string | null): number | null {
  return valor === null ? null : Number(valor);
}

/** Formatea con 2 decimales para mensajes. */
export function dosDecimales(valor: string): string {
  const escala = Math.max(2, escalaDe([valor]));
  const escalado = aEscalado(valor, escala);
  if (escala === 2) return desdeEscalado(escalado, 2);
  // Redondeo a 2 decimales, solo para mostrar.
  const factor = 10n ** BigInt(escala - 2);
  const negativo = escalado < 0n;
  const abs = negativo ? -escalado : escalado;
  let redondeado = abs / factor;
  if ((abs % factor) * 2n >= factor) redondeado += 1n;
  return desdeEscalado(negativo ? -redondeado : redondeado, 2);
}
