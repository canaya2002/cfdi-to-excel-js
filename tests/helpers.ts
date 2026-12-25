import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strFromU8, unzipSync } from "fflate";

// Compilado en .test-dist/tests, así que los fixtures están dos niveles arriba.
export const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../tests/fixtures");

export function fixture(nombre: string): string {
  return path.join(FIXTURES, nombre);
}

export interface CeldaLeida {
  ref: string;
  tipo: string | null;
  valor: string | number | null;
  estilo: string | null;
  formula: boolean;
}

function desescapar(texto: string): string {
  return texto
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export interface LibroLeido {
  hojas: string[];
  archivos: Record<string, string>;
  celdas(hoja: string): Map<string, CeldaLeida>;
}

/** Lector mínimo de .xlsx para verificar lo que realmente quedó escrito en el archivo. */
export async function leerXlsx(ruta: string): Promise<LibroLeido> {
  const zip = unzipSync(new Uint8Array(await readFile(ruta)));
  const archivos: Record<string, string> = {};
  for (const [nombre, datos] of Object.entries(zip)) archivos[nombre] = strFromU8(datos);

  const workbook = archivos["xl/workbook.xml"] ?? "";
  const hojas = [...workbook.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => desescapar(m[1] ?? ""));

  const compartidas: string[] = [];
  const ss = archivos["xl/sharedStrings.xml"] ?? "";
  for (const si of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    const partes = [...(si[1] ?? "").matchAll(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1] ?? "");
    compartidas.push(desescapar(partes.join("")));
  }

  return {
    hojas,
    archivos,
    celdas(hoja: string): Map<string, CeldaLeida> {
      const indice = hojas.indexOf(hoja);
      if (indice === -1) throw new Error(`No existe la hoja ${hoja}`);
      const xml = archivos[`xl/worksheets/sheet${indice + 1}.xml`] ?? "";
      const mapa = new Map<string, CeldaLeida>();
      for (const m of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = m[1] ?? "";
        const attrs = m[2] ?? "";
        const cuerpo = m[3] ?? "";
        const tipo = /t="([^"]+)"/.exec(attrs)?.[1] ?? null;
        const estilo = /s="([^"]+)"/.exec(attrs)?.[1] ?? null;
        const formula = /<f[ >]/.test(cuerpo);
        let valor: string | number | null = null;
        if (tipo === "inlineStr") {
          valor = desescapar([...(cuerpo.matchAll(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g))].map((x) => x[1] ?? "").join(""));
        } else {
          const v = /<v>([\s\S]*?)<\/v>/.exec(cuerpo)?.[1];
          if (v !== undefined) {
            if (tipo === "s") valor = compartidas[Number(v)] ?? "";
            else if (tipo === "str") valor = desescapar(v);
            else valor = Number(v);
          }
        }
        mapa.set(ref, { ref, tipo, valor, estilo, formula });
      }
      return mapa;
    },
  };
}
