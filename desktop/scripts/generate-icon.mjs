import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(__dirname, '..', 'assets');
fs.mkdirSync(assetsDir, { recursive: true });

// 32x32 Stardew Valley x Kairosoft cozy isometric studio badge scaled 8x -> 256x256 PNG + ICO
const GRID = 32;
const SCALE = 8;
const SIZE = GRID * SCALE;
const pixels = new Uint8Array(SIZE * SIZE * 4);

function setBlock(gx, gy, w, h, hex, a = 255) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  for (let y = gy * SCALE; y < (gy + h) * SCALE; y++) {
    if (y < 0 || y >= SIZE) continue;
    for (let x = gx * SCALE; x < (gx + w) * SCALE; x++) {
      if (x < 0 || x >= SIZE) continue;
      const idx = (y * SIZE + x) * 4;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = a;
    }
  }
}

// Cozy Stardew wooden-framed sky & parchment badge
setBlock(2, 1, 28, 30, '#4a2b17');
setBlock(1, 2, 30, 28, '#4a2b17');
setBlock(3, 2, 26, 28, '#c6884c');
setBlock(2, 3, 28, 26, '#c6884c');
setBlock(4, 3, 24, 26, '#90d2f0'); // sunlit daytime sky upper
setBlock(4, 15, 24, 14, '#f6ebd4'); // warm parchment lower

// Fluffy daytime pixel clouds
setBlock(6, 5, 6, 2, '#fffdf5');
setBlock(7, 4, 4, 1, '#fffdf5');
setBlock(20, 6, 6, 2, '#fffdf5');
setBlock(21, 5, 4, 1, '#fffdf5');

// Warm honey-oak isometric studio floor diamond
for (let row = 0; row < 12; row++) {
  const half = row < 6 ? (row + 1) * 2 : (12 - row) * 2;
  setBlock(16 - half, 13 + row, half * 2, 1, row % 2 === 0 ? '#dca86c' : '#c99357');
}
// Oak 3D slab edge
setBlock(6, 24, 10, 2, '#9c6839');
setBlock(16, 24, 10, 2, '#734824');

// Three chunky Kairosoft x Stardew chibi agent pods (Blue, Meadow Green, Marigold)
// Pod 1 (Blue)
setBlock(7, 15, 6, 3, '#3c78d8');
setBlock(7, 18, 6, 2, '#2a56a3');
setBlock(9, 12, 2, 3, '#fbd2ab');
setBlock(9, 11, 2, 1, '#fbbf24'); // manager crown

// Pod 2 (Meadow Green)
setBlock(19, 15, 6, 3, '#2f9e66');
setBlock(19, 18, 6, 2, '#22754b');
setBlock(21, 12, 2, 3, '#fbd2ab');
setBlock(21, 11, 2, 1, '#fbbf24');

// Pod 3 (Marigold Amber)
setBlock(13, 19, 6, 3, '#e08e26');
setBlock(13, 22, 6, 2, '#ad6816');
setBlock(15, 16, 2, 3, '#fbd2ab');
setBlock(15, 15, 2, 1, '#fff9eb');

// Lush corner potted plant pixel accents
setBlock(5, 17, 2, 2, '#44a853');
setBlock(5, 19, 2, 2, '#cf6f43');
setBlock(25, 17, 2, 2, '#44a853');
setBlock(25, 19, 2, 2, '#cf6f43');

// Golden orchestration sparkles connecting pods
setBlock(12, 9, 2, 2, '#fbbf24');
setBlock(15, 7, 2, 2, '#fff8c5');
setBlock(18, 9, 2, 2, '#fbbf24');

// Minimal CRC32 + PNG encoder
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

const rawRows = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (SIZE * 4 + 1);
  rawRows[rowStart] = 0;
  Buffer.from(pixels.buffer, y * SIZE * 4, SIZE * 4).copy(rawRows, rowStart + 1);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6;
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const pngBuf = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk('IHDR', ihdr),
  pngChunk('IDAT', zlib.deflateSync(rawRows)),
  pngChunk('IEND', Buffer.alloc(0)),
]);

fs.writeFileSync(path.join(assetsDir, 'icon.png'), pngBuf);

const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(1, 4);

const icoEntry = Buffer.alloc(16);
icoEntry[0] = 0;
icoEntry[1] = 0;
icoEntry[2] = 0;
icoEntry[3] = 0;
icoEntry.writeUInt16LE(1, 4);
icoEntry.writeUInt16LE(32, 6);
icoEntry.writeUInt32LE(pngBuf.length, 8);
icoEntry.writeUInt32LE(22, 12);

fs.writeFileSync(path.join(assetsDir, 'icon.ico'), Buffer.concat([icoHeader, icoEntry, pngBuf]));
console.log('Generated Ciel Stardew x Kairosoft desktop icons: assets/icon.png & assets/icon.ico');
