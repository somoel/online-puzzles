#!/usr/bin/env node
// scripts/fetch-wasm.mjs
//
// Downloads the headless logic WASM modules from the puzzles repo's
// GitHub release (tag set via PUZZLES_WASM_VERSION, default
// 'wasm-v0.1.0') and writes them to public/wasm/.
//
// Run via `pnpm fetch-wasm` or automatically as part of `postinstall`.

import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const OUT = resolve(ROOT, 'public', 'wasm');

const VERSION = process.env.PUZZLES_WASM_VERSION ?? 'wasm-v0.1.0';
const REPO = process.env.PUZZLES_REPO ?? 'chiark/puzzles';
const PUZZLES = ['bridges', 'loopy', 'map'];

mkdirSync(OUT, { recursive: true });

async function download(asset) {
  const url = `https://github.com/${REPO}/releases/download/${VERSION}/${asset}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(
      `Download ${asset} from ${url} failed: ${res.status} ${res.statusText}`
    );
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function main() {
  for (const p of PUZZLES) {
    for (const ext of ['wasm', 'js']) {
      const asset = `${p}-logic.${ext}`;
      const dest = resolve(OUT, asset);
      if (existsSync(dest)) {
        console.log(`already present: ${asset}`);
        continue;
      }
      console.log(`downloading ${asset} from ${REPO}@${VERSION}...`);
      try {
        const bytes = await download(asset);
        writeFileSync(dest, bytes);
        console.log(`  -> ${dest} (${bytes.length} bytes)`);
      } catch (err) {
        // Don't fail postinstall; log and continue. The dev server
        // will surface a clearer error if the file is missing.
        console.warn(`  WARN: ${(err instanceof Error ? err.message : String(err))}`);
        console.warn('  set PUZZLES_WASM_VERSION to a published tag, or copy the .wasm by hand');
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
