// Gera os ícones PNG da PWA sem dependências: node scripts/make-icons.mjs
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

for (const size of [192, 512]) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // coordenadas normalizadas; o desenho fica na zona segura "maskable"
      const u = (x + 0.5) / size - 0.5;
      const v = (y + 0.5) / size - 0.5;
      const r = Math.hypot(u, v);
      let c = [7, 9, 13];
      if (Math.abs(r - 0.3) < 0.028) c = [57, 135, 229];
      else if (Math.abs(r - 0.17) < 0.006 || (r < 0.3 && (Math.abs(u) < 0.004 || Math.abs(v) < 0.004))) c = [60, 72, 90];
      if (Math.hypot(u - 0.09, v + 0.09) < 0.055) c = [230, 103, 103];
      raw.set(c, y * (size * 3 + 1) + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  writeFileSync(
    `public/icon-${size}.png`,
    Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]),
  );
}
