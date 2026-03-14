// Galaga Challenging Stage Flight Path Decoder
// Decodes flight vector data from ROM files and simulates movement paths
//
// ROM layout:
//   CPU2 ROM gg1_5b.3f (0x0000-0x0FFF): Flight vector data tables (db_flv_*)
//   CPU1 ROM gg1_3.2m (0x2000-0x2FFF): Pointer tables, challenge stage configs

const fs = require('fs');
const path = require('path');

const romDir = path.join(__dirname, 'roms');
function readRom(name) { return fs.readFileSync(path.join(romDir, name)); }

const cpu2Rom = readRom('gg1_5b.3f'); // Flight vector data (mapped 0x0000-0x0FFF)
const cpu1Rom = readRom('gg1_3.2m');  // Pointer tables (mapped 0x2000-0x2FFF)

// ============================================================
// 1. Dump db_2A3C pointer table (24 entries x 2 bytes at offset 0x0A3C in cpu1Rom)
// ============================================================
console.log('=' .repeat(80));
console.log('db_2A3C: Flight Vector Pointer Table (24 entries at CPU1 addr 0x2A3C)');
console.log('=' .repeat(80));

const ptrTable = [];
const PTR_TABLE_OFFSET = 0x0A3C;
const PTR_TABLE_COUNT = 24;

for (let i = 0; i < PTR_TABLE_COUNT; i++) {
  const lo = cpu1Rom[PTR_TABLE_OFFSET + i * 2];
  const hi = cpu1Rom[PTR_TABLE_OFFSET + i * 2 + 1];
  const rawAddr = (hi << 8) | lo;
  // Upper 3 bits of hi byte are rotation flags
  const rotFlags = (hi >> 5) & 0x07;
  const addr = rawAddr & 0x1FFF; // Mask off rotation flags to get actual address
  ptrTable.push({ index: i, rawAddr, addr, rotFlags, lo, hi });
  console.log(`  [${i.toString().padStart(2)}] raw=0x${rawAddr.toString(16).padStart(4, '0')}  addr=0x${addr.toString(16).padStart(4, '0')}  rotFlags=${rotFlags.toString(2).padStart(3, '0')}  (lo=0x${lo.toString(16).padStart(2, '0')} hi=0x${hi.toString(16).padStart(2, '0')})`);
}

// ============================================================
// 2. Dump db_2A6C motion queue parameter configs (12 entries x 3 bytes)
// ============================================================
console.log('\n' + '=' .repeat(80));
console.log('db_2A6C: Motion Queue Parameter Configs (12 entries at CPU1 addr 0x2A6C)');
console.log('=' .repeat(80));

const MQ_OFFSET = 0x0A6C;
const MQ_COUNT = 12;
const motionConfigs = [];

for (let i = 0; i < MQ_COUNT; i++) {
  const b0 = cpu1Rom[MQ_OFFSET + i * 3];
  const b1 = cpu1Rom[MQ_OFFSET + i * 3 + 1];
  const b2 = cpu1Rom[MQ_OFFSET + i * 3 + 2];
  motionConfigs.push({ b0, b1, b2 });
  console.log(`  [${i.toString().padStart(2)}] 0x${b0.toString(16).padStart(2, '0')} 0x${b1.toString(16).padStart(2, '0')} 0x${b2.toString(16).padStart(2, '0')}`);
}

// ============================================================
// 3. Find challenge stage data tables in cpu1Rom
// ============================================================
console.log('\n' + '=' .repeat(80));
console.log('Challenge Stage Data');
console.log('=' .repeat(80));

// Scan for the challenge stage index and data tables
// Based on the description: 8 unique challenge stage configs, each with 5 waves
// The challenge stage data should be somewhere in cpu1Rom after the motion configs

// Let's look at the area after db_2A6C (offset 0x0A6C + 36 = 0x0A90)
// Based on the hex dump, data continues after the motion configs
console.log('\nRaw bytes after motion configs (offset 0x0A90):');
for (let off = 0x0A90; off < 0x0AEF; off += 16) {
  let hex = '';
  let ascii = '';
  for (let j = 0; j < 16 && (off + j) < cpu1Rom.length; j++) {
    const b = cpu1Rom[off + j];
    hex += b.toString(16).padStart(2, '0') + ' ';
    ascii += (b >= 0x20 && b < 0x7f) ? String.fromCharCode(b) : '.';
  }
  console.log(`  0x${(0x2000 + off).toString(16).padStart(4, '0')}: ${hex.padEnd(48)} ${ascii}`);
}

// The challenge stage data format:
// d_challg_stg_data_idx: 8 bytes, each an index into d_challg_stg_dat
// d_challg_stg_dat: arrays of 5 wave entries, each wave entry containing:
//   - flight vector index (into db_2A3C)
//   - initial angle
//   - other params
//
// Let's decode the area systematically. Looking at the hex dump around 0x0A90-0x0AE0:
// The data at 0x0A90 appears to be structured challenge stage data.

// From disassembly notes, challenge stage configs are typically:
// Each wave: { flv_index (1 byte), params... }
// Let's scan for recognizable patterns

// Area from 0x0A90 onwards in cpu1Rom:
console.log('\nDetailed byte dump 0x2A90-0x2AEF:');
const challengeArea = [];
for (let i = 0x0A90; i < 0x0AEF; i++) {
  challengeArea.push(cpu1Rom[i]);
}

// Based on analysis of the hex, let me decode the challenge stage structures.
// The format appears to be interleaved with the motion queue configs.
// Let's look at what addresses 0x0FDA and 0x0FF0 in cpu2Rom contain:

console.log('\n' + '=' .repeat(80));
console.log('Challenge Stage Flight Paths in CPU2 ROM');
console.log('=' .repeat(80));

// ============================================================
// 4. Decode Flight Vector Tables
// ============================================================

// Parse a flight vector table from cpu2Rom starting at a given offset
function parseFlightVectors(rom, offset, label) {
  const tokens = [];
  let pos = offset;

  while (pos < rom.length) {
    const b0 = rom[pos];

    // Check for terminators
    if (b0 === 0xFF) {
      tokens.push({ type: 'end', offset: pos, raw: [0xFF, rom[pos+1] || 0] });
      break;
    }

    // Special tokens: byte0 >= 0xEF
    if (b0 >= 0xEF) {
      // These are state transition commands, typically 2-4 bytes
      // EF = subroutine call (3 bytes: EF, addr_lo, addr_hi)
      // F0-FE = various state changes
      if (b0 === 0xEF) {
        const addrLo = rom[pos + 1] || 0;
        const addrHi = rom[pos + 2] || 0;
        const subAddr = (addrHi << 8) | addrLo;
        tokens.push({ type: 'call', offset: pos, subAddr, raw: [b0, addrLo, addrHi] });
        pos += 3;
      } else if (b0 >= 0xF0 && b0 <= 0xFE) {
        // State transitions - variable length depending on exact opcode
        // F0 = set params (followed by additional bytes)
        // Most are 1-2 bytes
        const b1 = rom[pos + 1] || 0;
        tokens.push({ type: 'special', opcode: b0, offset: pos, raw: [b0, b1] });
        pos += 2;
      } else {
        tokens.push({ type: 'special', opcode: b0, offset: pos, raw: [b0] });
        pos += 1;
      }
      continue;
    }

    // Normal 3-byte path token
    const b1 = rom[pos + 1];
    const b2 = rom[pos + 2];

    const xFactor = b0 & 0x0F;
    const yFactor = (b0 >> 4) & 0x0F;
    // b1 is signed angle delta per frame
    const angleDelta = (b1 & 0x80) ? b1 - 256 : b1;
    const stepCount = b2;

    tokens.push({
      type: 'path',
      offset: pos,
      raw: [b0, b1, b2],
      xFactor,
      yFactor,
      angleDelta,
      stepCount
    });

    pos += 3;

    // Safety: don't run past end
    if (pos > rom.length - 2) break;
  }

  return tokens;
}

// Collect all unique flight vector addresses from the pointer table
console.log('\n--- All Flight Vector Tables Referenced by db_2A3C ---\n');

const allFlvTables = {};

for (const entry of ptrTable) {
  const romOffset = entry.addr; // Direct offset into cpu2Rom (addresses 0x0000-0x0FFF)
  if (romOffset >= cpu2Rom.length) {
    console.log(`  [${entry.index}] addr 0x${entry.addr.toString(16).padStart(4, '0')} - OUT OF RANGE`);
    continue;
  }

  if (!allFlvTables[romOffset]) {
    const tokens = parseFlightVectors(cpu2Rom, romOffset, `flv_${entry.index}`);
    allFlvTables[romOffset] = tokens;
  }
}

// Also parse the two known challenge stage path addresses
const CHALLG_PATH_OFFSETS = [0x0FDA, 0x0FF0];
for (const off of CHALLG_PATH_OFFSETS) {
  if (!allFlvTables[off]) {
    allFlvTables[off] = parseFlightVectors(cpu2Rom, off, `challg_${off.toString(16)}`);
  }
}

// Print all tables
for (const [offsetStr, tokens] of Object.entries(allFlvTables).sort((a, b) => parseInt(a[0]) - parseInt(b[0]))) {
  const offset = parseInt(offsetStr);
  console.log(`\n  Flight Vector Table at 0x${offset.toString(16).padStart(4, '0')}:`);
  for (const tok of tokens) {
    if (tok.type === 'path') {
      console.log(`    [0x${tok.offset.toString(16).padStart(4, '0')}] PATH: xF=${tok.xFactor} yF=${tok.yFactor} angleDelta=${tok.angleDelta.toString().padStart(4)} steps=${tok.stepCount.toString().padStart(3)}  raw=[${tok.raw.map(b => '0x' + b.toString(16).padStart(2, '0')).join(', ')}]`);
    } else if (tok.type === 'call') {
      console.log(`    [0x${tok.offset.toString(16).padStart(4, '0')}] CALL: sub=0x${tok.subAddr.toString(16).padStart(4, '0')}  raw=[${tok.raw.map(b => '0x' + b.toString(16).padStart(2, '0')).join(', ')}]`);
    } else if (tok.type === 'end') {
      console.log(`    [0x${tok.offset.toString(16).padStart(4, '0')}] END`);
    } else {
      console.log(`    [0x${tok.offset.toString(16).padStart(4, '0')}] SPECIAL: op=0x${tok.opcode.toString(16)}  raw=[${tok.raw.map(b => '0x' + b.toString(16).padStart(2, '0')).join(', ')}]`);
    }
  }
}

// ============================================================
// 5. SIMULATE Flight Paths
// ============================================================
console.log('\n' + '=' .repeat(80));
console.log('FLIGHT PATH SIMULATION');
console.log('=' .repeat(80));

// Galaga's motion system:
// - 9.7 fixed-point positions (positions have 7 fractional bits)
// - 10-bit angle (0x000-0x3FF), where 0x100 = 90 degrees
// - Each frame: angle += angle_delta (signed, wraps at 10 bits = 1024)
// - Position update based on quadrant and displacement factors

function simulatePath(tokens, startX, startY, startAngle, label) {
  let x = startX;    // In screen pixels
  let y = startY;
  let angle = startAngle & 0x3FF; // 10-bit angle

  const points = [{ x: Math.round(x), y: Math.round(y), angle }];
  let frameCount = 0;

  for (const tok of tokens) {
    if (tok.type !== 'path') continue;

    const { xFactor, yFactor, angleDelta, stepCount } = tok;

    for (let step = 0; step < stepCount; step++) {
      // Update angle first
      angle = (angle + angleDelta) & 0x3FF; // 10-bit wrapping

      // Convert angle to radians
      // In Galaga: angle 0 = up (negative Y in screen coords)
      // 0x100 = 90 degrees clockwise = right
      // 0x200 = 180 degrees = down
      // 0x300 = 270 degrees = left
      const rad = (angle / 1024.0) * 2 * Math.PI;

      // Displacement: x/yFactor are speed multipliers
      // The displacement lookup uses sin/cos tables indexed by angle
      // Galaga uses quadrant-based displacement:
      // angle 0 = moving up: dx=0, dy=-speed
      // angle 0x100 (90°) = moving right: dx=+speed, dy=0
      const dx = xFactor * Math.sin(rad);
      const dy = -yFactor * Math.cos(rad); // Negative because screen Y is inverted

      x += dx;
      y += dy;
      frameCount++;

      // Record position every frame for short paths, every 2 frames for long
      if (stepCount <= 32 || step % 2 === 0 || step === stepCount - 1) {
        points.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, angle });
      }
    }
  }

  return { points, finalAngle: angle, totalFrames: frameCount };
}

// Simulate all flight vector tables with different reasonable starting positions
const SCREEN_W = 224;
const SCREEN_H = 288;

// Standard starting positions for Galaga enemies entering from different sides
const startConfigs = [
  { x: SCREEN_W / 2, y: 0, angle: 0x200, desc: 'top-center, heading down' },
  { x: 0, y: SCREEN_H / 4, angle: 0x100, desc: 'left side, heading right' },
  { x: SCREEN_W, y: SCREEN_H / 4, angle: 0x300, desc: 'right side, heading left' },
];

const simulatedPaths = {};

// Simulate each flight vector table
for (const [offsetStr, tokens] of Object.entries(allFlvTables).sort((a, b) => parseInt(a[0]) - parseInt(b[0]))) {
  const offset = parseInt(offsetStr);
  const pathTokens = tokens.filter(t => t.type === 'path');
  if (pathTokens.length === 0) continue;

  // Use top-center start as default
  const start = startConfigs[0];
  const result = simulatePath(tokens, start.x, start.y, start.angle, `flv_0x${offset.toString(16)}`);

  simulatedPaths[`0x${offset.toString(16).padStart(4, '0')}`] = result;

  console.log(`\n--- Path at 0x${offset.toString(16).padStart(4, '0')} (${pathTokens.length} segments, ${result.totalFrames} frames) ---`);
  console.log(`  Start: (${start.x}, ${start.y}) angle=0x${start.angle.toString(16)} [${start.desc}]`);
  console.log(`  End:   (${result.points[result.points.length - 1].x}, ${result.points[result.points.length - 1].y}) angle=0x${result.finalAngle.toString(16)}`);
  console.log(`  Points: ${result.points.length} recorded`);

  // Show first and last few points
  const pts = result.points;
  const showCount = Math.min(5, pts.length);
  console.log('  First points:');
  for (let i = 0; i < showCount; i++) {
    console.log(`    [${i}] x=${pts[i].x}, y=${pts[i].y}, angle=0x${pts[i].angle.toString(16)}`);
  }
  if (pts.length > 10) {
    console.log('    ...');
    console.log('  Last points:');
    for (let i = Math.max(showCount, pts.length - 5); i < pts.length; i++) {
      console.log(`    [${i}] x=${pts[i].x}, y=${pts[i].y}, angle=0x${pts[i].angle.toString(16)}`);
    }
  }
}

// ============================================================
// 6. Focus on Challenge Stage Paths (0x0FDA and 0x0FF0)
// ============================================================
console.log('\n' + '=' .repeat(80));
console.log('CHALLENGE STAGE PATHS - DETAILED');
console.log('=' .repeat(80));

for (const off of CHALLG_PATH_OFFSETS) {
  const key = `0x${off.toString(16).padStart(4, '0')}`;
  console.log(`\n=== Challenge Path at ${key} ===`);

  const tokens = allFlvTables[off];
  console.log('Tokens:');
  for (const tok of tokens) {
    if (tok.type === 'path') {
      console.log(`  PATH: xF=${tok.xFactor} yF=${tok.yFactor} delta=${tok.angleDelta} steps=${tok.stepCount}`);
    } else {
      console.log(`  ${tok.type.toUpperCase()}: raw=[${tok.raw.map(b => '0x' + b.toString(16).padStart(2, '0')).join(', ')}]`);
    }
  }

  // Simulate from multiple starting positions
  for (const start of startConfigs) {
    const result = simulatePath(tokens, start.x, start.y, start.angle, key);
    console.log(`\n  From ${start.desc}:`);
    console.log(`    ${result.totalFrames} frames, ${result.points.length} points`);
    console.log(`    End: (${result.points[result.points.length - 1].x}, ${result.points[result.points.length - 1].y})`);
  }
}

// ============================================================
// 7. Output as usable JavaScript path data
// ============================================================
console.log('\n' + '=' .repeat(80));
console.log('EXPORTABLE PATH DATA');
console.log('=' .repeat(80));

// Generate the final output: all simulated paths as coordinate arrays
const exportData = {};

for (const [key, result] of Object.entries(simulatedPaths)) {
  exportData[key] = {
    points: result.points.map(p => ({ x: p.x, y: p.y })),
    totalFrames: result.totalFrames,
    finalAngle: result.finalAngle
  };
}

// Also generate paths from the db_2A3C pointer table entries with proper rotation flags
console.log('\n--- db_2A3C Referenced Paths with Rotation Flags ---\n');

const ptrTablePaths = {};
for (const entry of ptrTable) {
  const romOffset = entry.addr;
  if (romOffset >= cpu2Rom.length) continue;

  const tokens = allFlvTables[romOffset];
  if (!tokens) continue;

  const pathTokens = tokens.filter(t => t.type === 'path');
  if (pathTokens.length === 0) continue;

  // Apply rotation flags to determine starting conditions
  // rotFlags bits: bit2=flipX, bit1=flipY, bit0=swap XY
  const flipX = (entry.rotFlags & 0x04) !== 0;
  const flipY = (entry.rotFlags & 0x02) !== 0;
  const swapXY = (entry.rotFlags & 0x01) !== 0;

  // Default start from top center heading down
  let startX = SCREEN_W / 2;
  let startY = 0;
  let startAngle = 0x200; // heading down

  // Adjust based on rotation flags
  if (flipX) startX = SCREEN_W - startX;
  if (flipY) {
    startY = SCREEN_H;
    startAngle = 0x000; // heading up
  }

  const result = simulatePath(tokens, startX, startY, startAngle, `ptr_${entry.index}`);

  let finalPoints = result.points.map(p => {
    let px = p.x;
    let py = p.y;
    if (swapXY) [px, py] = [py, px];
    return { x: Math.round(px * 10) / 10, y: Math.round(py * 10) / 10 };
  });

  ptrTablePaths[entry.index] = {
    flvAddr: `0x${romOffset.toString(16).padStart(4, '0')}`,
    rotFlags: entry.rotFlags,
    flipX, flipY, swapXY,
    points: finalPoints,
    totalFrames: result.totalFrames
  };

  console.log(`  ptr[${entry.index.toString().padStart(2)}] -> flv 0x${romOffset.toString(16).padStart(4, '0')} rot=${entry.rotFlags.toString(2).padStart(3, '0')} (flipX=${flipX} flipY=${flipY} swap=${swapXY}) ${result.totalFrames} frames, ${finalPoints.length} points`);
}

// ============================================================
// 8. Write exportable JS module
// ============================================================

let output = '// Galaga Flight Path Data - Decoded from ROM\n';
output += '// Generated by decode_paths.js\n';
output += '// Screen: 224x288 (Galaga native resolution)\n';
output += '// Angle: 10-bit (0x000-0x3FF), 0x100=90deg\n\n';

output += '// Raw flight vector token data for all tables\n';
output += 'const flightVectorTokens = {\n';
for (const [offsetStr, tokens] of Object.entries(allFlvTables).sort((a, b) => parseInt(a[0]) - parseInt(b[0]))) {
  const offset = parseInt(offsetStr);
  const pathTokens = tokens.filter(t => t.type === 'path');
  output += `  0x${offset.toString(16).padStart(4, '0')}: [\n`;
  for (const tok of pathTokens) {
    output += `    { xF: ${tok.xFactor}, yF: ${tok.yFactor}, angleDelta: ${tok.angleDelta}, steps: ${tok.stepCount} },\n`;
  }
  output += '  ],\n';
}
output += '};\n\n';

output += '// Pointer table (db_2A3C): maps indices to flight vector addresses + rotation\n';
output += 'const flightVectorPointers = [\n';
for (const entry of ptrTable) {
  output += `  { addr: 0x${entry.addr.toString(16).padStart(4, '0')}, rotFlags: 0x${entry.rotFlags.toString(16).padStart(2, '0')} }, // [${entry.index}]\n`;
}
output += '];\n\n';

output += '// Simulated paths: coordinate arrays for each flight vector table\n';
output += '// Starting from top-center (112, 0), heading down (angle=0x200)\n';
output += 'const simulatedPaths = {\n';
for (const [key, result] of Object.entries(simulatedPaths)) {
  output += `  "${key}": {\n`;
  output += `    totalFrames: ${result.totalFrames},\n`;
  output += `    finalAngle: 0x${result.finalAngle.toString(16)},\n`;
  output += `    points: [\n`;
  for (const p of result.points) {
    output += `      {x: ${p.x}, y: ${p.y}},\n`;
  }
  output += '    ]\n';
  output += '  },\n';
}
output += '};\n\n';

output += '// Pointer table paths with rotation flags applied\n';
output += 'const pointerTablePaths = {\n';
for (const [idx, data] of Object.entries(ptrTablePaths)) {
  output += `  ${idx}: { // flv=${data.flvAddr} rot=${data.rotFlags.toString(2).padStart(3, '0')}\n`;
  output += `    totalFrames: ${data.totalFrames},\n`;
  output += `    points: [\n`;
  // Output sampled points (every Nth to keep file manageable)
  const step = Math.max(1, Math.floor(data.points.length / 50));
  for (let i = 0; i < data.points.length; i += step) {
    const p = data.points[i];
    output += `      {x: ${p.x}, y: ${p.y}},\n`;
  }
  // Always include last point
  const last = data.points[data.points.length - 1];
  if (data.points.length % step !== 1) {
    output += `      {x: ${last.x}, y: ${last.y}},\n`;
  }
  output += '    ]\n';
  output += '  },\n';
}
output += '};\n\n';

output += '// Challenge stage specific paths\n';
output += 'const challengeStagePaths = {\n';
for (const off of CHALLG_PATH_OFFSETS) {
  const key = `0x${off.toString(16).padStart(4, '0')}`;
  const tokens = allFlvTables[off];
  const result = simulatePath(tokens, SCREEN_W / 2, 0, 0x200, key);
  output += `  "${key}": {\n`;
  output += `    totalFrames: ${result.totalFrames},\n`;
  output += `    points: [\n`;
  for (const p of result.points) {
    output += `      {x: ${p.x}, y: ${p.y}},\n`;
  }
  output += '    ]\n';
  output += '  },\n';
}
output += '};\n\n';

output += 'if (typeof module !== "undefined") {\n';
output += '  module.exports = { flightVectorTokens, flightVectorPointers, simulatedPaths, pointerTablePaths, challengeStagePaths };\n';
output += '}\n';

const outputPath = path.join(__dirname, 'flight_path_data.js');
fs.writeFileSync(outputPath, output);
console.log(`\nExported path data to: ${outputPath}`);
console.log(`File size: ${(output.length / 1024).toFixed(1)} KB`);

// ============================================================
// Summary
// ============================================================
console.log('\n' + '=' .repeat(80));
console.log('SUMMARY');
console.log('=' .repeat(80));
console.log(`Pointer table entries: ${PTR_TABLE_COUNT}`);
console.log(`Unique flight vector tables: ${Object.keys(allFlvTables).length}`);
console.log(`Simulated paths: ${Object.keys(simulatedPaths).length}`);
console.log(`Challenge stage paths: ${CHALLG_PATH_OFFSETS.length} (at 0x${CHALLG_PATH_OFFSETS.map(o => o.toString(16)).join(', 0x')})`);
console.log(`Total path segments across all tables: ${Object.values(allFlvTables).reduce((sum, tokens) => sum + tokens.filter(t => t.type === 'path').length, 0)}`);
