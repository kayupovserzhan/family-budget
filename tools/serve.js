// Локальный сервер для проверки приложения. Запуск: node tools/serve.js [порт]
// Без зависимостей, слушает только этот компьютер.
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const port = Number(process.argv[2]) || 5173;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

function send(res, code, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
  res.end(body);
}

http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(req.url.split('?')[0]); } catch { return send(res, 400, 'Bad request'); }
  const file = path.join(root, url.endsWith('/') ? url + 'index.html' : url);
  const rel = path.relative(root, file);
  // не выходим за пределы проекта и не отдаём скрытые файлы (.git и прочие)
  if (rel.startsWith('..') || path.isAbsolute(rel) || rel.split(path.sep).some(p => p.startsWith('.'))) return send(res, 404, 'Not found');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found');
    send(res, 200, data, types[path.extname(file)] || 'text/plain; charset=utf-8');
  });
}).on('error', err => {
  console.error(err.code === 'EADDRINUSE' ? `Порт ${port} занят. Укажите другой: node tools/serve.js 5174` : err.message);
  process.exit(1);
}).listen(port, '127.0.0.1', () => console.log(`Откройте http://localhost:${port}  (остановить: Ctrl+C)`));
