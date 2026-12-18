// Both preview assets are opaque, non-interlaced RGB8. Cloudflare Polish can
// change PNG filters and compression while preserving every sample. Decode only
// this fixed format so CI needs no installed packages or image tools.
const assert = require("node:assert/strict");
const { crc32, inflateSync } = require("node:zlib");

const WIDTH = 1200;
const HEIGHT = 630;
const STRIDE = WIDTH * 3;
const MAX_BYTES = 4 * 1024 * 1024;

// PNG filter reconstruction, https://www.w3.org/TR/png-3/#9Filters
function paeth(a, b, c) {
  const p = a + b - c;
  const da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
  if (da <= db && da <= dc) return a;
  return db <= dc ? b : c;
}

function pixels(png) {
  assert.ok(png.length <= MAX_BYTES, "PNG exceeds size limit");
  assert.ok(png.length >= 45, "truncated PNG");
  assert.equal(png.toString("hex", 0, 16), "89504e470d0a1a0a0000000d49484452", "invalid PNG header");
  assert.equal(png.readUInt32BE(16), WIDTH, "wrong PNG width");
  assert.equal(png.readUInt32BE(20), HEIGHT, "wrong PNG height");
  assert.equal(png.toString("hex", 24, 29), "0802000000", "expected non-interlaced RGB8 PNG");

  const data = [];
  let at = 8;
  while (true) {
    assert.ok(at + 12 <= png.length, "truncated PNG");
    const length = png.readUInt32BE(at);
    const end = at + 8 + length;
    assert.ok(end + 4 <= png.length, "truncated PNG chunk");
    const type = png.toString("latin1", at + 4, at + 8);
    assert.equal(crc32(png.subarray(at + 4, end)), png.readUInt32BE(end), "invalid PNG checksum");
    if (type === "IEND") {
      assert.ok(length === 0 && end + 4 === png.length && data.length, "invalid PNG end");
      break;
    }
    if (type === "IDAT") {
      data.push(png.subarray(at + 8, end));
    } else if (at !== 8) {
      // Reject unexpected critical chunks, animation and transparent pixels.
      assert.ok(/^[a-z][a-zA-Z]{3}$/.test(type) && !["tRNS", "acTL", "fcTL", "fdAT"].includes(type), "unsupported PNG chunk");
    }
    at = end + 4;
  }
  const size = HEIGHT * (STRIDE + 1);
  const rows = inflateSync(Buffer.concat(data), { maxOutputLength: size });
  assert.equal(rows.length, size, "incorrect PNG data length");
  const rgb = Buffer.alloc(HEIGHT * STRIDE);
  let offset = 0;
  for (let y = 0; y < HEIGHT; y++) {
    const filter = rows[offset++];
    assert.ok(filter <= 4, "invalid PNG row filter");
    for (let x = 0; x < STRIDE; x++) {
      const i = y * STRIDE + x;
      const left = x >= 3 ? rgb[i - 3] : 0;
      const up = y ? rgb[i - STRIDE] : 0;
      const corner = y && x >= 3 ? rgb[i - STRIDE - 3] : 0;
      let prediction = 0;
      if (filter === 1) prediction = left;
      if (filter === 2) prediction = up;
      if (filter === 3) prediction = (left + up) >>> 1;
      if (filter === 4) prediction = paeth(left, up, corner);
      rgb[i] = (rows[offset++] + prediction) & 255;
    }
  }
  return rgb;
}

module.exports = { MAX_BYTES, pixels };
