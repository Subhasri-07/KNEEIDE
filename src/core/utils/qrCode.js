/**
 * Pure deterministic ISO/IEC 18004 QR Code matrix generator (Versions 1-8, Byte mode, ECC-M)
 * with GF(256) Reed-Solomon error correction and 8-mask selection.
 * Zero external dependencies — usable cleanly in both Electron renderer and ESP32/browser UIs.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(dataBytes, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const msg = [...dataBytes, ...new Array(ecCount).fill(0)];
  for (let i = 0; i < dataBytes.length; i++) {
    const coef = msg[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        msg[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return msg.slice(dataBytes.length);
}

// Single-block / structured ECC-M specs for Versions 1..8 (ISO 18004 Table 9)
const QR_SPECS_M = [
  null,
  { ver: 1, size: 21, totalBytes: 26,  ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, align: [] },
  { ver: 2, size: 25, totalBytes: 44,  ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, align: [6, 18] },
  { ver: 3, size: 29, totalBytes: 70,  ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, align: [6, 22] },
  { ver: 4, size: 33, totalBytes: 100, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, align: [6, 26] },
  { ver: 5, size: 37, totalBytes: 134, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, align: [6, 30] },
  { ver: 6, size: 41, totalBytes: 172, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, align: [6, 34] },
  { ver: 7, size: 45, totalBytes: 196, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, align: [6, 22, 38] },
  { ver: 8, size: 49, totalBytes: 242, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, align: [6, 24, 42] },
];

// Format info strings for ECC-M (00) + mask 0..7 with BCH(15,5) + 0x5412 XOR
const FORMAT_BITS_M = [
  0x5412 ^ 0x053b, // actually compute cleanly below so never typo!
];

function computeFormatBits(mask) {
  const data = (0b00 << 3) | (mask & 7); // ECC M = 00
  let v = data << 10;
  const gen = 0b10100110111;
  for (let bit = 14; bit >= 10; bit--) {
    if ((v >> bit) & 1) {
      v ^= gen << (bit - 10);
    }
  }
  return ((data << 10) | v) ^ 0b101010000010010;
}

function computeVersionBits(ver) {
  let v = ver << 12;
  const gen = 0b1111100100101;
  for (let bit = 17; bit >= 12; bit--) {
    if ((v >> bit) & 1) {
      v ^= gen << (bit - 12);
    }
  }
  return (ver << 12) | v;
}

function chooseSpec(byteLen) {
  for (let v = 1; v < QR_SPECS_M.length; v++) {
    const s = QR_SPECS_M[v];
    const cap = s.g1Blocks * s.g1Data + s.g2Blocks * s.g2Data;
    const headerBits = 4 + 8; // byte mode (4) + char count (8 bits for v1-9)
    if (headerBits + byteLen * 8 <= cap * 8) {
      return s;
    }
  }
  return QR_SPECS_M[QR_SPECS_M.length - 1];
}

function encodeCodewords(textBytes, spec) {
  const dataCap = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
  const bits = [];
  const pushBits = (val, count) => {
    for (let i = count - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(Math.min(textBytes.length, dataCap - 2), 8);
  for (let i = 0; i < textBytes.length && bits.length + 8 <= dataCap * 8; i++) {
    pushBits(textBytes[i], 8);
  }
  const remTerminator = Math.min(4, dataCap * 8 - bits.length);
  pushBits(0, remTerminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const bytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    bytes.push(b);
  }
  let padToggle = 0;
  while (bytes.length < dataCap) {
    bytes.push(padToggle === 0 ? 0xec : 0x11);
    padToggle ^= 1;
  }

  // Split into blocks and interleave data + EC codewords
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i++) {
    const blk = bytes.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const blk = bytes.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, spec.ecPerBlock));
  }

  const out = [];
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let col = 0; col < maxDataLen; col++) {
    for (const blk of dataBlocks) {
      if (col < blk.length) out.push(blk[col]);
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col++) {
    for (const ec of ecBlocks) {
      out.push(ec[col]);
    }
  }
  return out;
}

function buildMatrixSkeleton(spec) {
  const n = spec.size;
  const mod = Array.from({ length: n }, () => new Int8Array(n).fill(-1));
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

  const setFunc = (r, c, val) => {
    if (r >= 0 && r < n && c >= 0 && c < n) {
      mod[r][c] = val ? 1 : 0;
      isFunc[r][c] = 1;
    }
  };

  const placeFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 ||
            dr === 6 ||
            dc === 0 ||
            dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const centers = spec.align;
  for (const ar of centers) {
    for (const ac of centers) {
      if (isFunc[ar][ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark =
            Math.max(Math.abs(dr), Math.abs(dc)) === 2 || (dr === 0 && dc === 0);
          setFunc(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // Reserve format info & dark module
  for (let i = 0; i < 9; i++) {
    if (!isFunc[8][i]) setFunc(8, i, 0);
    if (!isFunc[i][8]) setFunc(i, 8, 0);
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, n - 1 - i, 0);
    setFunc(n - 1 - i, 8, 0);
  }
  setFunc(n - 8, 8, 1);

  if (spec.ver >= 7) {
    const vBits = computeVersionBits(spec.ver);
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >> i) & 1;
      const a = Math.floor(i / 3);
      const b = n - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  return { n, mod, isFunc };
}

function placeDataBits(n, mod, isFunc, codewords) {
  const totalBits = codewords.length * 8;
  let bitIdx = 0;
  let dirUp = true;

  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) {
      const r = dirUp ? n - 1 - vert : vert;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (isFunc[r][c]) continue;
        let dark = 0;
        if (bitIdx < totalBits) {
          dark = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx += 1;
        }
        mod[r][c] = dark;
      }
    }
    dirUp = !dirUp;
  }
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function applyMaskAndFormat(n, baseMod, isFunc, mask) {
  const mat = baseMod.map((row) => new Uint8Array(row));
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!isFunc[r][c] && maskBit(mask, r, c)) {
        mat[r][c] ^= 1;
      }
    }
  }

  const fmt = computeFormatBits(mask);
  for (let i = 0; i < 6; i++) mat[8][i] = (fmt >> i) & 1;
  mat[8][7] = (fmt >> 6) & 1;
  mat[8][8] = (fmt >> 7) & 1;
  mat[7][8] = (fmt >> 8) & 1;
  for (let i = 9; i < 15; i++) mat[14 - i][8] = (fmt >> i) & 1;

  for (let i = 0; i < 8; i++) mat[8][n - 1 - i] = (fmt >> i) & 1;
  for (let i = 8; i < 15; i++) mat[n - 15 + i][8] = (fmt >> i) & 1;
  mat[n - 8][8] = 1;

  return mat;
}

function scorePenalty(mat) {
  const n = mat.length;
  let score = 0;
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (mat[r][c] === mat[r][c - 1]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (mat[r][c] === mat[r - 1][c]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = mat[r][c];
      if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) {
        score += 3;
      }
    }
  }
  let darkCount = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) darkCount += mat[r][c];
  }
  const pct = (darkCount * 100) / (n * n);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function generateQrMatrix(text) {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(String(text || ''));
  const spec = chooseSpec(bytes.length);
  const codewords = encodeCodewords(bytes, spec);
  const { n, mod, isFunc } = buildMatrixSkeleton(spec);
  placeDataBits(n, mod, isFunc, codewords);

  let bestMat = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = applyMaskAndFormat(n, mod, isFunc, mask);
    const pen = scorePenalty(candidate);
    if (pen < bestScore) {
      bestScore = pen;
      bestMat = candidate;
    }
  }
  return bestMat;
}

export function generateQrSvgPath(matrix, quietZone = 2) {
  const n = matrix.length;
  const total = n + quietZone * 2;
  const parts = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        parts.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
      }
    }
  }
  return { viewBox: `0 0 ${total} ${total}`, pathD: parts.join(''), size: total };
}

void FORMAT_BITS_M;
