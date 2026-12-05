import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const output = new URL('../dist/', import.meta.url);
await readFile(new URL('index.html', output)).catch(() => { throw new Error('请先运行 npm run build'); });
const assets = new Set(JSON.parse(await readFile(new URL('assets.json', output), 'utf8')));
assets.add('index.html').add('stage.html').add('style.css');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const host = process.env.BIND_HOST || '127.0.0.1';
const port = Number(process.env.PORT ?? 8080);

createServer(async (request, response) => {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const pathname = new URL(request.url, 'http://localhost').pathname;
  const asset = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!assets.has(asset)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(new URL(asset, output));
    response.writeHead(200, { 'Content-Type': `${types[extname(asset)]}; charset=utf-8`, 'Content-Length': body.length, 'Cache-Control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(404).end();
  }
}).listen(port, host, () => console.log(`浏览器打开 http://${host}:${port}`));
