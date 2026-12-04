import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { externalModuleDirs, importExternal } from './external-module.js';

/** A folder laid out like the Vercel function: main.js at the root, packages under backend/node_modules. */
function vercelLayout(): string {
  const root = mkdtempSync(join(tmpdir(), 'vercel-func-'));
  const pkg = join(root, 'backend', 'node_modules', 'fake-native');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'fake-native', main: 'index.js' }));
  writeFileSync(join(pkg, 'index.js'), "module.exports = function fakeNative() { return 'loaded'; };");
  return root;
}

const notFound = () => Promise.reject(Object.assign(new Error("Cannot find package 'fake-native'"), { code: 'ERR_MODULE_NOT_FOUND' }));

describe('importExternal', () => {
  it('uses the normal import when it works', async () => {
    const mod = await importExternal('node:path', () => import('node:path'), []);
    expect(typeof mod.join).toBe('function');
  });

  it('finds a package under backend/node_modules when main.js sits at the function root (Vercel)', async () => {
    const root = vercelLayout();
    const mod = await importExternal<() => string>('fake-native', notFound, [join(root, 'backend')]);
    expect(mod()).toBe('loaded');
  });

  it('throws the first (real) error when the package is nowhere', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'vercel-empty-'));
    await expect(importExternal('fake-native', notFound, [join(empty, 'backend'), empty])).rejects.toThrow("Cannot find package 'fake-native'");
  });

  it('looks in <cwd>/backend first', () => {
    expect(externalModuleDirs()[0]).toBe(join(process.cwd(), 'backend'));
  });
});
