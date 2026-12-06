import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const output = new URL('dist/', root);
await mkdir(output, { recursive: true });
const files = [];
for (const folder of ['domain', 'ui', 'tools']) {
  for (const name of (await readdir(new URL(`${folder}/`, root))).sort()) {
    if (!name.endsWith('.js')) continue;
    const file = new URL(`${folder}/${name}`, root);
    const check = spawnSync(process.execPath, ['--check', fileURLToPath(file)], { stdio: 'inherit' });
    if (check.status !== 0) process.exit(check.status ?? 1);
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(/(?:from\s+|import\s+)["'](\.[^"']+)["']/g)) {
      await readFile(new URL(match[1], file));
    }
    if (folder !== 'tools') files.push(`${folder}/${name}`);
  }
  if (folder !== 'tools') await cp(new URL(`${folder}/`, root), new URL(`${folder}/`, output), { recursive: true });
}
for (const asset of ['index.html', 'reshoot.html', 'style.css']) await cp(new URL(asset, root), new URL(asset, output));
await writeFile(new URL('assets.json', output), JSON.stringify([...files, 'reshoot.html'], null, 2));
console.log(`已检查并构建 ${files.length} 个浏览器模块到 ${resolve('dist')}`);
