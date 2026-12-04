import { createRequire } from 'node:module';
import { join } from 'node:path';

/**
 * Folders whose node_modules are tried when a normal import of a package fails. On Vercel
 * the function keeps the repo layout for traced packages (backend/node_modules/sharp,
 * backend/node_modules/@img/…) while the bundle itself sits at the function root as main.js,
 * so Node's resolution from main.js (./node_modules, ../node_modules) never reaches them.
 */
export function externalModuleDirs(): string[] {
  // __dirname: this file's folder, or the bundle's (main.js) on Vercel.
  return [...new Set([join(process.cwd(), 'backend'), join(__dirname, 'backend'), process.cwd(), __dirname])];
}

/**
 * Loads a package that stays out of the Vercel bundle (native code such as sharp). `load` must
 * be a literal `() => import('pkg')`: Vercel traces that import to ship the package with the
 * function. When it fails, the package is required from the folders above; when that fails
 * too, the first (real) error is thrown.
 */
export async function importExternal<T>(name: string, load: () => Promise<T>, dirs: string[] = externalModuleDirs()): Promise<T> {
  try {
    return await load();
  } catch (first) {
    for (const dir of dirs) {
      try {
        return createRequire(join(dir, 'noop.js'))(name) as T;
      } catch {
        // Not in this folder: try the next one.
      }
    }
    throw first;
  }
}
