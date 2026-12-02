(function (root) {
  'use strict';

  // Slicing-by-8 CRC-32 tables (8 KB) for ~5x faster hashing on large MP4 buffers.
  const CRC_TABLES = (() => {
    const tables = Array.from({ length: 8 }, () => new Uint32Array(256));
    const t0 = tables[0];
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      t0[i] = c >>> 0;
    }
    for (let t = 1; t < 8; t += 1) {
      const prev = tables[t - 1];
      const curr = tables[t];
      for (let i = 0; i < 256; i += 1) {
        curr[i] = (prev[i] >>> 8) ^ t0[prev[i] & 0xff];
      }
    }
    return tables;
  })();

  function crc32(bytes) {
    const t0 = CRC_TABLES[0];
    const t1 = CRC_TABLES[1];
    const t2 = CRC_TABLES[2];
    const t3 = CRC_TABLES[3];
    const t4 = CRC_TABLES[4];
    const t5 = CRC_TABLES[5];
    const t6 = CRC_TABLES[6];
    const t7 = CRC_TABLES[7];

    let crc = 0xffffffff;
    let i = 0;
    const len = bytes.length;

    while (i + 8 <= len) {
      crc ^=
        bytes[i] |
        (bytes[i + 1] << 8) |
        (bytes[i + 2] << 16) |
        (bytes[i + 3] << 24);
      const next =
        bytes[i + 4] |
        (bytes[i + 5] << 8) |
        (bytes[i + 6] << 16) |
        (bytes[i + 7] << 24);

      crc =
        t7[crc & 0xff] ^
        t6[(crc >>> 8) & 0xff] ^
        t5[(crc >>> 16) & 0xff] ^
        t4[(crc >>> 24) & 0xff] ^
        t3[next & 0xff] ^
        t2[(next >>> 8) & 0xff] ^
        t1[(next >>> 16) & 0xff] ^
        t0[(next >>> 24) & 0xff];

      i += 8;
    }

    while (i < len) {
      crc = t0[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
      i += 1;
    }

    return (crc ^ 0xffffffff) >>> 0;
  }

  function encodeDosDateTime(date) {
    const d = date instanceof Date ? date : new Date();
    const year = Math.max(1980, d.getFullYear());
    const month = d.getMonth() + 1;
    const day = d.getDate();
    const hours = d.getHours();
    const minutes = d.getMinutes();
    const seconds = Math.floor(d.getSeconds() / 2);

    const dosTime = (hours << 11) | (minutes << 5) | seconds;
    const dosDate = ((year - 1980) << 9) | (month << 5) | day;
    return { dosTime, dosDate };
  }

  /**
   * Build STORE-mode (uncompressed) ZIP parts from entries `[{ name, data }]`.
   * Zero-copy friendly: returns an array of Uint8Array chunks suitable for `new Blob(parts)`.
   */
  function createZipParts(entries, now = new Date()) {
    const encoder = new TextEncoder();
    const { dosTime, dosDate } = encodeDosDateTime(now);
    const bodyParts = [];
    const centralParts = [];

    let offset = 0;
    let centralSize = 0;

    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name);
      const dataBytes =
        entry.data instanceof Uint8Array
          ? entry.data
          : typeof entry.data === 'string'
            ? encoder.encode(entry.data)
            : new Uint8Array(entry.data);

      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      // Local File Header (30 bytes + filename)
      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true); // Version needed
      lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      lv.setUint16(8, 0, true); // Compression: STORE (0)
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      bodyParts.push(localHeader, dataBytes);

      // Central Directory Header (46 bytes + filename)
      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(centralHeader.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true); // Version made by
      cv.setUint16(6, 20, true); // Version needed
      cv.setUint16(8, 0x0800, true); // UTF-8 flag
      cv.setUint16(10, 0, true); // Compression: STORE (0)
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true); // Extra length
      cv.setUint16(32, 0, true); // Comment length
      cv.setUint16(34, 0, true); // Disk start
      cv.setUint16(36, 0, true); // Internal attrs
      cv.setUint32(38, 0, true); // External attrs
      cv.setUint32(42, offset, true); // Relative offset of local header
      centralHeader.set(nameBytes, 46);

      centralParts.push(centralHeader);
      offset += localHeader.length + size;
      centralSize += centralHeader.length;
    }

    // End of Central Directory (22 bytes)
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return [...bodyParts, ...centralParts, eocd];
  }

  function createZipBlob(entries, now = new Date()) {
    const parts = createZipParts(entries, now);
    return new Blob(parts, { type: 'application/zip' });
  }

  function createZipUint8Array(entries, now = new Date()) {
    const parts = createZipParts(entries, now);
    const totalLength = parts.reduce((sum, p) => sum + p.length, 0);
    const out = new Uint8Array(totalLength);
    let cursor = 0;
    for (const part of parts) {
      out.set(part, cursor);
      cursor += part.length;
    }
    return out;
  }

  const api = {
    crc32,
    createZipParts,
    createZipBlob,
    createZipUint8Array
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CaroZip = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
