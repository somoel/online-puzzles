// Loads a headless logic WASM module (built from the puzzles repo
// via the WASM_HEADLESS=ON cmake path) and exposes the four
// logic_* entry points as plain async functions.
//
// We don't use the Emscripten JavaScript glue. We instantiate the
// raw .wasm and talk to its exports directly: emcc gives us
// malloc/free, the logic_* functions, and a `memory` we can use to
// pass strings across the boundary. This is dependency-free
// (no @wasmer, no emscripten-runtime) and works in both Node and
// the browser.

export interface LogicModule {
  newDesc(params: string, seed: string): string | null;
  validate(params: string, desc: string): boolean;
  defaultParams(): string;
  replay(
    params: string,
    desc: string,
    moves: string[]
  ): Promise<{ ok: boolean; won: boolean }>;
  freeString(s: string): void;
  close(): void;
}

interface RawExports {
  memory: WebAssembly.Memory;
  malloc(size: number): number;
  free(ptr: number): void;
  logic_new_desc(paramsPtr: number, seedPtr: number): number;
  logic_validate(paramsPtr: number, descPtr: number): number;
  logic_replay(
    paramsPtr: number,
    descPtr: number,
    movesArrayPtr: number,
    nMoves: number
  ): number;
  logic_free_string(ptr: number): void;
  logic_default_params(): number;
}

async function loadWasm(path: string, imports: WebAssembly.Imports): Promise<RawExports> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Failed to fetch ${path}: ${res.status}`);
  const bytes = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, imports);
  return instance.exports as unknown as RawExports;
}

function writeString(exports: RawExports, s: string | null | undefined): number {
  if (s == null) return 0;
  const bytes = new TextEncoder().encode(s + '\0');
  const ptr = exports.malloc(bytes.length);
  if (!ptr) throw new Error('malloc failed in WASM module');
  new Uint8Array(exports.memory.buffer).set(bytes, ptr);
  return ptr;
}

function readString(exports: RawExports, ptr: number): string | null {
  if (!ptr) return null;
  const buf = new Uint8Array(exports.memory.buffer);
  let end = ptr;
  while (end < buf.length && buf[end] !== 0) end++;
  return new TextDecoder().decode(buf.subarray(ptr, end));
}

export async function loadLogicModule(
  path: string,
  imports: WebAssembly.Imports = {}
): Promise<LogicModule> {
  const exports = await loadWasm(path, imports);

  return {
    newDesc(params, seed) {
      const pPtr = writeString(exports, params);
      const sPtr = writeString(exports, seed);
      const out = exports.logic_new_desc(pPtr, sPtr);
      const ret = readString(exports, out);
      if (pPtr) exports.free(pPtr);
      if (sPtr) exports.free(sPtr);
      if (out) exports.logic_free_string(out);
      return ret;
    },
    validate(params, desc) {
      const pPtr = writeString(exports, params);
      const dPtr = writeString(exports, desc);
      const ok = exports.logic_validate(pPtr, dPtr);
      if (pPtr) exports.free(pPtr);
      if (dPtr) exports.free(dPtr);
      return !!ok;
    },
    defaultParams() {
      const out = exports.logic_default_params();
      const ret = readString(exports, out);
      if (out) exports.logic_free_string(out);
      return ret ?? '';
    },
    async replay(params, desc, moves) {
      const pPtr = writeString(exports, params);
      const dPtr = writeString(exports, desc);

      // Allocate a contiguous array of pointers for moves[], then
      // one malloc per string.
      const n = moves.length;
      const arrayBytes = (n + 1) * 4; // 32-bit pointers; +1 for null terminator
      const arrayPtr = exports.malloc(arrayBytes);
      const mem = new Uint8Array(exports.memory.buffer);
      const dv = new DataView(exports.memory.buffer);
      const movePtrs: number[] = [];
      for (let i = 0; i < n; i++) {
        const mPtr = writeString(exports, moves[i]);
        movePtrs.push(mPtr);
        dv.setUint32(arrayPtr + i * 4, mPtr, true);
      }
      dv.setUint32(arrayPtr + n * 4, 0, true); // null terminator

      const rc = exports.logic_replay(pPtr, dPtr, arrayPtr, n);

      for (const p of movePtrs) {
        if (p) exports.free(p);
      }
      if (arrayPtr) exports.free(arrayPtr);
      if (pPtr) exports.free(pPtr);
      if (dPtr) exports.free(dPtr);

      if (rc < 0) return { ok: false, won: false };
      return { ok: true, won: rc === 1 };
    },
    freeString(s) {
      // We don't track pointers from the JS side; this is a no-op
      // for now. The module frees all strings it returns before
      // returning control to us.
      void s;
    },
    close() {
      // Emscripten WASM modules are GC'd with the instance.
    },
  };
}

/**
 * Module URL helpers. The build copies `*-logic.wasm` to
 * public/wasm/{puzzle}-logic.wasm via scripts/fetch-wasm.mjs.
 */
export function moduleUrl(puzzle: string): string {
  return `/wasm/${puzzle}-logic.wasm`;
}

export const PUZZLE_NAMES = ['bridges', 'loopy', 'map'] as const;
export type PuzzleName = (typeof PUZZLE_NAMES)[number];

const puzzleCache = new Map<PuzzleName, Promise<LogicModule>>();

export function getPuzzleModule(puzzle: PuzzleName): Promise<LogicModule> {
  let cached = puzzleCache.get(puzzle);
  if (!cached) {
    cached = loadLogicModule(moduleUrl(puzzle));
    puzzleCache.set(puzzle, cached);
  }
  return cached;
}
