// Galaga CPU3 Sound ROM Decoder (gg1_7b.2c)
// Extracts all sound sequences from the Z80 sound program ROM
// Based on MAME galaga.cpp driver and computerarcheology.com disassembly

const fs = require('fs');
const path = require('path');

const rom = fs.readFileSync(path.join(__dirname, 'roms', 'gg1_7b.2c'));

// ============================================================
// TABLE0: Frequency Table (13 entries, 16-bit LE) at 0x06DA
// These are the base frequencies for one octave (C through B)
// ============================================================
const FREQ_TABLE_ADDR = 0x06DA;
const freqTable = [];
for (let i = 0; i < 13; i++) {
  const addr = FREQ_TABLE_ADDR + i * 2;
  freqTable.push(rom[addr] | (rom[addr + 1] << 8));
}
console.log('Frequency table (16-bit WSG register values):');
const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B', '---'];
for (let i = 0; i < 13; i++) {
  // Convert WSG register to Hz: the register is shifted left by 4 (x16) then
  // used as a 20-bit phase accumulator increment at 96KHz
  // freq = (register << 4) * 96000 / (2^20) = register * 96000 / 65536
  const hz = freqTable[i] * 96000 / 65536;
  console.log(`  ${noteNames[i].padEnd(3)} = 0x${freqTable[i].toString(16).padStart(4, '0')} (${hz.toFixed(2)} Hz)`);
}

// ============================================================
// TABLE3: Sound Parameters (23 entries x 3 bytes) at 0x0734
// ============================================================
const SOUND_PARAMS_ADDR = 0x0734;
const soundParams = [];
for (let i = 0; i < 23; i++) {
  const addr = SOUND_PARAMS_ADDR + i * 3;
  soundParams.push({
    ptrIndex: rom[addr],
    voiceCount: rom[addr + 1],
    voiceSelect: rom[addr + 2],
  });
}
console.log('\nSound parameters:');
soundParams.forEach((s, i) => {
  console.log(`  Sound 0x${i.toString(16).padStart(2, '0')}: ptrIdx=${s.ptrIndex.toString(16).padStart(2, '0')} voices=${s.voiceCount} voiceSel=${s.voiceSelect}`);
});

// ============================================================
// TABLE4: Sound Data Pointers (47 entries, 16-bit LE) at 0x0779
// ============================================================
const PTR_TABLE_ADDR = 0x0779;
const dataPtrs = [];
for (let i = 0; i < 47; i++) {
  const addr = PTR_TABLE_ADDR + i * 2;
  dataPtrs.push(rom[addr] | (rom[addr + 1] << 8));
}
console.log('\nData pointers:');
dataPtrs.forEach((p, i) => {
  console.log(`  [0x${i.toString(16).padStart(2, '0')}] = 0x${p.toString(16).padStart(4, '0')}`);
});

// ============================================================
// TABLE5: Timing Base Values (23 bytes) at 0x07D7
// ============================================================
const TIMING_TABLE_ADDR = 0x07D7;
const timingBase = [];
for (let i = 0; i < 23; i++) {
  timingBase.push(rom[TIMING_TABLE_ADDR + i]);
}
console.log('\nTiming base values:');
timingBase.forEach((t, i) => {
  console.log(`  Sound 0x${i.toString(16).padStart(2, '0')}: ${t} frames per unit`);
});

// ============================================================
// Decode sound data blocks
// ============================================================
// Each block: [envelope_type, envelope_param, waveform, ...note_pairs, 0xFF]
// Note pair: [note_byte, duration_byte]
// note_byte: bits 7-4 = octave_shift, bits 3-0 = note_index (0x0C = rest)
// duration_byte: raw value, multiply by timing_base for frame count

function decodeVoice(addr) {
  if (rom[addr] === 0xFF) return null; // null/silence

  const envType = rom[addr];
  const envParam = rom[addr + 1];
  const waveform = rom[addr + 2];
  const notes = [];

  let offset = addr + 3;
  while (offset < rom.length && rom[offset] !== 0xFF) {
    const noteByte = rom[offset];
    const durByte = rom[offset + 1];

    if (noteByte === 0x0C) {
      // Rest
      notes.push({ rest: true, duration: durByte });
    } else {
      const octaveShift = (noteByte >> 4) & 0x0F;
      const noteIndex = noteByte & 0x0F;

      if (noteIndex < 12) {
        const wsgReg = freqTable[noteIndex] >> octaveShift;
        const freqHz = wsgReg * 96000 / 65536;
        notes.push({
          rest: false,
          noteIndex,
          octaveShift,
          noteName: noteNames[noteIndex] + (5 - octaveShift),
          wsgReg,
          freqHz,
          duration: durByte,
        });
      } else {
        // Invalid note, treat as data boundary
        notes.push({ rest: false, noteIndex, octaveShift, freqHz: 0, duration: durByte, noteName: '??' });
      }
    }
    offset += 2;
  }

  return { envType, envParam, waveform, notes, dataAddr: addr };
}

// ============================================================
// Decode all 23 sounds
// ============================================================
const sounds = [];
for (let sndIdx = 0; sndIdx < 23; sndIdx++) {
  const params = soundParams[sndIdx];
  const timing = timingBase[sndIdx];
  const voices = [];

  const numVoices = params.voiceCount === 3 ? 3 : 1;
  for (let v = 0; v < numVoices; v++) {
    const ptrIdx = params.ptrIndex + v;
    if (ptrIdx < dataPtrs.length) {
      const dataAddr = dataPtrs[ptrIdx];
      const voice = decodeVoice(dataAddr);
      voices.push(voice);
    }
  }

  sounds.push({
    index: sndIdx,
    timing,
    voiceSelect: params.voiceSelect,
    voices,
  });
}

// ============================================================
// Output as JavaScript
// ============================================================

// Convert frame durations to seconds (60 fps NMI rate)
const FPS = 60.606; // Galaga runs at ~60.606 Hz NMI

let output = '// Auto-generated from Galaga CPU3 ROM (gg1_7b.2c) - DO NOT EDIT\n';
output += '// Sound sequence data extracted from Z80 program ROM\n\n';

// Frequency table for reference
output += '// WSG base frequency table (Hz per note, octave 5)\n';
output += 'const GALAGA_FREQ_TABLE = [';
for (let i = 0; i < 12; i++) {
  const hz = freqTable[i] * 96000 / 65536;
  output += hz.toFixed(2);
  if (i < 11) output += ', ';
}
output += '];\n\n';

output += `const GALAGA_FPS = ${FPS};\n\n`;

output += 'const GALAGA_SOUNDS = [\n';
for (let sndIdx = 0; sndIdx < 23; sndIdx++) {
  const snd = sounds[sndIdx];
  output += `  { // Sound ${sndIdx} (0x${sndIdx.toString(16).padStart(2, '0')})\n`;
  output += `    timing: ${snd.timing},\n`;
  output += `    voices: [\n`;

  for (const voice of snd.voices) {
    if (!voice) {
      output += '      null,\n';
      continue;
    }
    output += `      { env: ${voice.envType}, envParam: ${voice.envParam}, wave: ${voice.waveform}, notes: [\n`;
    for (const n of voice.notes) {
      if (n.rest) {
        output += `        { rest: true, dur: ${n.duration} },\n`;
      } else {
        output += `        { freq: ${n.freqHz.toFixed(2)}, dur: ${n.duration}, note: '${n.noteName}' },\n`;
      }
    }
    output += '      ]},\n';
  }

  output += '    ],\n';
  output += '  },\n';
}
output += '];\n';

fs.writeFileSync(path.join(__dirname, 'sound_data.js'), output);

// ============================================================
// Print summary
// ============================================================
console.log('\n\n=== SOUND SUMMARY ===');
for (let sndIdx = 0; sndIdx < 23; sndIdx++) {
  const snd = sounds[sndIdx];
  const totalNotes = snd.voices.reduce((sum, v) => sum + (v ? v.notes.length : 0), 0);
  const voiceInfo = snd.voices.map((v, vi) => {
    if (!v) return `  voice${vi}: (silence)`;
    const totalFrames = v.notes.reduce((sum, n) => sum + n.duration * snd.timing, 0);
    const durSec = totalFrames / FPS;
    return `  voice${vi}: wave=${v.waveform} env=${v.envType}/${v.envParam} ${v.notes.length} notes ${durSec.toFixed(2)}s`;
  });
  console.log(`Sound 0x${sndIdx.toString(16).padStart(2, '0')}: ${snd.voices.length} voice(s), timing=${snd.timing}`);
  voiceInfo.forEach(v => console.log(v));
}
