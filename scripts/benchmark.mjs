import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = [join(root, "scripts", "bench.mjs"), ...process.argv.slice(2)];
execFileSync(process.execPath, args, { cwd: root, stdio: "inherit" });
copyFileSync(join(root, "docs", "benchmarks.md"), join(root, "docs", "BENCHMARK.md"));
