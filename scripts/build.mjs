// ESM para bundlers (index + react) e declarações de tipo em dist/.
import { execFileSync } from 'node:child_process';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
await rm(dist, { recursive: true, force: true });
await build({
    entryPoints: { index: resolve(root, 'src/astro.ts'), react: resolve(root, 'src/react.tsx') },
    outdir: dist,
    bundle: true,
    splitting: true,
    format: 'esm',
    target: ['es2020'],
    jsx: 'automatic',
    external: ['react', 'react/jsx-runtime'],
    legalComments: 'none',
});
execFileSync(resolve(root, 'node_modules/.bin/tsc'), ['-p', resolve(root, 'tsconfig.build.json')], {
    stdio: 'inherit',
});
// Imports relativos com `.js` nas declarações: exigido por projetos com moduleResolution NodeNext.
for (const file of (await readdir(dist)).filter((name) => name.endsWith('.d.ts'))) {
    const path = resolve(dist, file);
    const source = await readFile(path, 'utf8');
    await writeFile(path, source.replace(/from '(\.\/[^'.]+)'/g, "from '$1.js'"));
}
console.log('dist/ pronto');
