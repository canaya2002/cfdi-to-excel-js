import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { FIXTURES, fixture, leerXlsx } from "./helpers.js";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI = path.join(RAIZ, "dist", "cli.js");

function correr(args: string[], cwd: string) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

async function temporal(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), "cfdi-js-cli-"));
}

describe("CLI", () => {
  it("--version muestra la versión del paquete", async () => {
    const pkg = JSON.parse(await readFile(path.join(RAIZ, "package.json"), "utf8")) as { version: string };
    const r = correr(["--version"], await temporal());
    assert.equal(r.code, 0);
    assert.equal(r.stdout.trim(), `cfdi-to-excel ${pkg.version}`);
  });

  it("--help muestra el uso y el aviso de alcance", async () => {
    const r = correr(["--help"], await temporal());
    assert.equal(r.code, 0);
    assert.match(r.stdout, /Uso: cfdi-to-excel/);
    assert.match(r.stdout, /--strict/);
    assert.match(r.stdout, /No valida la vigencia/);
  });

  it("convierte un archivo a xlsx", async () => {
    const dir = await temporal();
    const r = correr([fixture("ingreso_40.xml"), "-o", "reporte.xlsx"], dir);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /Comprobantes leídos: 1/);
    const libro = await leerXlsx(path.join(dir, "reporte.xlsx"));
    assert.deepEqual(libro.hojas, ["Comprobantes", "Conceptos", "Impuestos", "Auditoria"]);
  });

  it("usa cfdi.xlsx por defecto y genera CSV con --csv", async () => {
    const dir = await temporal();
    const r = correr([fixture("ingreso_33.xml"), "--csv", "salida"], dir);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(existsSync(path.join(dir, "cfdi.xlsx")));
    for (const n of ["salida.csv", "salida_conceptos.csv", "salida_impuestos.csv", "salida_auditoria.csv"]) {
      assert.ok(existsSync(path.join(dir, n)), n);
    }
  });

  it("--no-xlsx solo genera CSV y exige --csv", async () => {
    const dir = await temporal();
    const r = correr([fixture("ingreso_33.xml"), "--no-xlsx", "--csv", "solo"], dir);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(existsSync(path.join(dir, "cfdi.xlsx")), false);
    assert.ok(existsSync(path.join(dir, "solo.csv")));

    const mal = correr([fixture("ingreso_33.xml"), "--no-xlsx"], dir);
    assert.equal(mal.code, 1);
    assert.match(mal.stderr, /--no-xlsx requiere --csv/);
  });

  it("--recursive incluye subcarpetas", async () => {
    const dir = await temporal();
    await mkdir(path.join(dir, "xml", "2026"), { recursive: true });
    const contenido = await readFile(fixture("ingreso_40.xml"));
    await writeFile(path.join(dir, "xml", "2026", "a.xml"), contenido);
    const sin = correr(["xml", "--no-xlsx", "--csv", "sin"], dir);
    assert.equal(sin.code, 1);
    const con = correr(["xml", "--recursive", "-o", "rec.xlsx"], dir);
    assert.equal(con.code, 0, con.stderr);
    assert.match(con.stdout, /Comprobantes leídos: 1/);
  });

  it("--strict devuelve 2 si hay errores de auditoría, pero escribe el reporte", async () => {
    const dir = await temporal();
    const r = correr([FIXTURES, "-o", "lote.xlsx", "--strict"], dir);
    assert.equal(r.code, 2);
    assert.ok(existsSync(path.join(dir, "lote.xlsx")));
    assert.match(r.stdout, /aritmetica/);

    const ok = correr([fixture("ingreso_40.xml"), "-o", "ok.xlsx", "--strict"], dir);
    assert.equal(ok.code, 0);
  });

  it("--quiet no imprime nada", async () => {
    const dir = await temporal();
    const r = correr([fixture("ingreso_40.xml"), "-o", "q.xlsx", "--quiet"], dir);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "");
  });

  it("falla con opción desconocida o sin rutas", async () => {
    const dir = await temporal();
    assert.equal(correr(["--inventada"], dir).code, 1);
    const sin = correr([], dir);
    assert.equal(sin.code, 1);
    assert.match(sin.stderr, /indica al menos un archivo/);
  });
});
