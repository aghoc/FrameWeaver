// 화면 미리보기 서버. ui/의 파일을 저장하면 열려 있는 페이지가 새로고침된다.
// 실행: node tools/preview.mjs

import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../ui', import.meta.url));
const port = Number(process.env.PORT) || 5180;
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const pages = new Set();

let timer;
watch(root, { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(() => pages.forEach(page => page.write('data: reload\n\n')), 80);
});

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  const send = (type, body) => response.writeHead(200, { 'Content-Type': type.startsWith('text/') ? `${type}; charset=utf-8` : type, 'Cache-Control': 'no-store' }).end(body);

  if (pathname === '/__events') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }).write('\n');
    pages.add(response);
    request.on('close', () => pages.delete(response));
    return;
  }
  if (pathname === '/__reload.js') {
    return send('text/javascript', "new EventSource('/__events').onmessage = () => location.reload();");
  }
  try {
    // URL이 이미 `..`을 정리하지만, 인코딩된 것까지 막도록 한 번 더 확인한다.
    const file = normalize(join(root, decodeURIComponent(pathname === '/' ? '/index.html' : pathname)));
    if (!file.startsWith(root)) throw new Error('ui/ 밖의 파일');
    const body = await readFile(file);
    const isPage = extname(file) === '.html';
    send(types[extname(file)] ?? 'application/octet-stream',
      isPage ? `${body}`.replace('</head>', '<script src="/__reload.js" defer></script></head>') : body);
  } catch {
    response.writeHead(404).end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
