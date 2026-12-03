// Copy the zero-build UI assets into dist after tsc.

import { cp, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(root, "src/ui/public");
const target = resolve(root, "dist/src/ui/public");

await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true });
