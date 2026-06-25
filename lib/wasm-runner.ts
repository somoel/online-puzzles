// Loads a headless logic WASM module (built from the puzzles repo
// via the WASM_HEADLESS=ON cmake path) and exposes the small set of
// logic_* entry points as plain async functions.
//
// emcc's `.wasm` artifacts expect the Emscripten runtime imports
// (env.a, env.h, env.d, ...). Rather than re-implement those, we
// load the matching `.js` glue (e.g. bridges-logic.js) and use its
// `cwrap` for marshalling. The glue is also served from
// public/wasm/ alongside the .wasm (see scripts/fetch-wasm.mjs).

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

interface EmscriptenModule {
  cwrap(
    ident: string,
    returnType: string,
    argTypes: string[]
  ): (...args: unknown[]) => unknown;
  UTF8ToString(ptr: number, maxBytes?: number): string;
  stringToUTF8(str: string, ptr: number, maxBytesToWrite?: number): number;
  lengthBytesUTF8(str: string): number;
  setValue?: (ptr: number, value: number, type: string) => void;
  getValue?: (ptr: number, type: string) => number;
  _malloc(size: number): number;
  _free(ptr: number): void;
  _logic_free_string?: (ptr: number) => void;
  // After init, the glue populates these on Module:
  // Module.HEAPU32 is a Uint32Array view of the WASM linear memory,
  // which we use to write a pointer array.
  HEAPU32?: Uint32Array;
}

interface GlueFactory {
  (init?: Record<string, unknown>): Promise<EmscriptenModule>;
}

/* Lazily-initialised Emscripten module factory. The emcc glue is a
 * function `function(moduleArg = {}) { ... }` that takes a Module
 * config object and returns a Promise that resolves with the
 * initialised Module. We load it as a CJS module via createRequire
 * because dynamic `import()` of CJS files does not yield the
 * factory in a way that's easy to detect, while `require()` returns
 * the function directly. */
async function loadEmscripten(
  glueUrl: string
): Promise<EmscriptenModule> {
  if (typeof window !== 'undefined') {
    // Browser: dynamic import works, and the glue is exported as
    // a default factory.
    /* @vite-ignore */ const mod: unknown = await import(/* @vite-ignore */ glueUrl);
    const factory: GlueFactory =
      (typeof mod === 'function' && (mod as GlueFactory)) ||
      ((mod as { default?: GlueFactory }).default as GlueFactory) ||
      (mod as GlueFactory);
    return factory(makeInit(glueUrl));
  }
  // Node: use createRequire so the CJS glue's IIFE-on-require
  // pattern works correctly.
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  // The glueUrl may be a file:// URL or a plain path; normalise.
  const plainPath = glueUrl.startsWith('file://')
    ? decodeURIComponent(glueUrl.replace(/^file:\/\//, ''))
    : glueUrl;
  // On Windows, file:///C:/... becomes /C:/...; strip the leading
  // slash so require() finds the path.
  const requirePath =
    process.platform === 'win32' && /^\/[A-Za-z]:/.test(plainPath)
      ? plainPath.slice(1)
      : plainPath;
  const factory = require(requirePath) as GlueFactory;
  if (typeof factory !== 'function') {
    throw new Error(`Glue at ${glueUrl} did not expose a factory function`);
  }
  return factory(makeInit(glueUrl));
}

function makeInit(glueUrl: string): Record<string, unknown> {
  return {
    locateFile: (path: string) => {
      if (path.endsWith('.wasm')) {
        // On Node, the glue uses __dirname to resolve the .wasm
        // path. Our file:// URL needs to be turned into a plain
        // OS path so Node's fs can read it.
        if (typeof window === 'undefined' && glueUrl.startsWith('file://')) {
          const stripped = decodeURIComponent(
            glueUrl.replace(/^file:\/\//, '')
          );
          const plainPath =
            process.platform === 'win32' && /^\/[A-Za-z]:/.test(stripped)
              ? stripped.slice(1)
              : stripped;
          return plainPath.replace(/\.js$/, '.wasm');
        }
        return glueUrl.replace(/\.js$/, '.wasm');
      }
      return path;
    },
  };
}

export async function loadLogicModule(
  glueUrl: string
): Promise<LogicModule> {
  const m = await loadEmscripten(glueUrl);

  // The emcc glue attaches `cwrap`, `HEAPU32`, and the `_*`
  // functions to the Module *after* the awaited promise has
  // resolved (the script body does so after `doRun()`). To make
  // sure we always see them, we look them up on each call rather
  // than caching the cwrap closure.
  function cw(
    ident: string,
    returnType: string,
    argTypes: string[]
  ): (...args: unknown[]) => unknown {
    const f = m.cwrap;
    if (typeof f !== 'function') {
      throw new Error(`glue cwrap is not available (yet?) at ${glueUrl}`);
    }
    return f.call(m, ident, returnType, argTypes) as (
      ...args: unknown[]
    ) => unknown;
  }

  return {
    newDesc(params, seed) {
      // emcc's cwrap for returnType='string' returns a JS string
      // directly (it copies the buffer and frees the C string).
      // No UTF8ToString round-trip needed.
      const newDesc = cw('logic_new_desc', 'string', ['string', 'string']);
      const ret = newDesc(params ?? '', seed ?? '') as string | null;
      return ret || null;
    },
    validate(params, desc) {
      const validate = cw('logic_validate', 'number', ['string', 'string']);
      return (validate(params, desc) as number) === 1;
    },
    defaultParams() {
      const defaultParams = cw('logic_default_params', 'string', []);
      const ret = defaultParams() as string;
      return ret ?? '';
    },
    async replay(params, desc, moves) {
      const HEAPU32 = m.HEAPU32;
      if (!HEAPU32) {
        throw new Error('glue did not expose HEAPU32; cannot write a pointer array');
      }
      const replay = cw('logic_replay', 'number', [
        'string',
        'string',
        'number',
        'number',
      ]);
      const n = moves.length;
      const arrayPtr = m._malloc((n + 1) * 4);
      const movePtrs: number[] = [];
      try {
        for (let i = 0; i < n; i++) {
          const sp = m.lengthBytesUTF8(moves[i]) + 1;
          const strPtr = m._malloc(sp);
          m.stringToUTF8(moves[i], strPtr, sp);
          movePtrs.push(strPtr);
          HEAPU32[arrayPtr / 4 + i] = strPtr;
        }
        HEAPU32[arrayPtr / 4 + n] = 0;
        const rc = replay(params, desc, arrayPtr, n) as number;
        if (rc < 0) return { ok: false, won: false };
        return { ok: true, won: rc === 1 };
      } finally {
        for (const p of movePtrs) m._free(p);
        m._free(arrayPtr);
      }
    },
    freeString() {
      // No-op: the module frees strings it returns before
      // returning to JS.
    },
    close() {
      // Emscripten modules don't expose an explicit close.
    },
  };
}

/**
 * Module URL helpers. The build copies `*-logic.{js,wasm}` to
 * public/wasm/{puzzle}-logic.{js,wasm} via scripts/fetch-wasm.mjs.
 * We load the .js (glue), which in turn fetches the .wasm.
 */
export function moduleUrl(puzzle: string): string {
  return `/wasm/${puzzle}-logic.js`;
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
