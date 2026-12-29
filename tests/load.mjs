// Bundles one TypeScript file so that the tests can use it. Usage: const { History } = await load("history")
import { build } from "esbuild";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const src = join(dirname(fileURLToPath(import.meta.url)), "../PipelineTimeMachine");
const out = mkdtempSync(join(tmpdir(), "ptm-"));
export async function load(name) {
  const file = join(out, `${name}.mjs`);
  await build({ entryPoints: [join(src, `${name}.ts`)], bundle: true, format: "esm", outfile: file, sourcemap: "inline", logLevel: "silent" });
  return import(pathToFileURL(file).href);
}
