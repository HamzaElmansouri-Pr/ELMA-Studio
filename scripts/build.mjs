import { build } from 'vite';
import { resolve } from 'node:path';

export async function buildElectron() {
  for (const name of ['main', 'preload']) {
    await build({ configFile: false, logLevel: 'warn', build: {
      outDir: 'dist/electron', emptyOutDir: false, target: 'node24',
      lib: { entry: resolve(`src/main/${name}.ts`), formats: ['cjs'], fileName: () => `${name}.cjs` },
      rolldownOptions: { external: ['electron', /^node:/] },
    } });
  }
}
if (process.argv[1] && resolve(process.argv[1]) === resolve('scripts/build.mjs')) {
  await buildElectron();
  await build();
}
