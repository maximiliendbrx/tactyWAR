// Petit serveur local pour essayer le jeu : npm start
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const port = Number(process.env.PORT) || 8321;

createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = normalize(join(root, path.endsWith('/') ? `${path}index.html` : path));
    const hidden = file.slice(root.length).split(sep).some((part) => part.startsWith('.'));
    if (!file.startsWith(root) || hidden || !types[extname(file)]) throw new Error('introuvable');
    const body = await readFile(file);
    response.writeHead(200, { 'content-type': `${types[extname(file)]}; charset=utf-8`, 'cache-control': 'no-store' });
    response.end(body);
  } catch {
    response.writeHead(404).end('Introuvable');
  }
}).listen(port, '127.0.0.1', () => console.log(`tactyWAR : http://localhost:${port}`));
