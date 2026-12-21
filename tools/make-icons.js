// Генерирует иконки приложения в icons/. Запуск: node tools/make-icons.js
// Без зависимостей: PNG собирается вручную. Рисунок повторяет полосу месяца из приложения.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const COBALT = [0x25, 0x47, 0xe0], LEMON = [0xe9, 0xf4, 0x6a], PAPER = [0xee, 0xf1, 0xec];

// Столбики в безопасной зоне (центральные ~60%), чтобы иконка не обрезалась маской Android
const heights = [0.22, 0.36, 0.28, 0.5, 0.32];
const BAR_W = 0.075, GAP = 0.035, BASE_Y = 0.74, R = 0.02;
const x0 = (1 - (heights.length * BAR_W + (heights.length - 1) * GAP)) / 2;

function inBar(x, y, left, top, w, bottom) {
  if (x < left || x > left + w || y < top || y > bottom) return false;
  if (y < top + R) {
    if (x < left + R) return (x - (left + R)) ** 2 + (y - (top + R)) ** 2 <= R * R;
    if (x > left + w - R) return (x - (left + w - R)) ** 2 + (y - (top + R)) ** 2 <= R * R;
  }
  return true;
}
function colorAt(x, y) {
  for (let i = 0; i < heights.length; i++) {
    const left = x0 + i * (BAR_W + GAP);
    if (inBar(x, y, left, BASE_Y - heights[i], BAR_W, BASE_Y)) return LEMON;
  }
  // отметка «сегодня» под последним столбиком
  const last = x0 + (heights.length - 1) * (BAR_W + GAP);
  if (x >= last && x <= last + BAR_W && y >= BASE_Y + 0.03 && y <= BASE_Y + 0.055) return PAPER;
  return COBALT;
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size) {
  const SS = 4; // сглаживание 4×4
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let py = 0; py < size; py++) {
    raw[py * (size * 3 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const c = colorAt((px + (sx + .5) / SS) / size, (py + (sy + .5) / SS) / size);
        r += c[0]; g += c[1]; b += c[2];
      }
      const o = py * (size * 3 + 1) + 1 + px * 3, n = SS * SS;
      raw[o] = Math.round(r / n); raw[o + 1] = Math.round(g / n); raw[o + 2] = Math.round(b / n);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8 бит, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const out = path.join(__dirname, '..', 'icons');
fs.mkdirSync(out, { recursive: true });
for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  fs.writeFileSync(path.join(out, name), png(size));
  console.log('создано', name);
}
