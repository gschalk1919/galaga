// Galaga ROM Decoder - Based on MAME galaga.cpp driver
// Correctly handles Namco custom tile/sprite formats and PROM assignments

const fs = require('fs');
const path = require('path');

const romDir = path.join(__dirname, 'roms');
function readRom(name) { return fs.readFileSync(path.join(romDir, name)); }

// ============================================================
// COLOR PALETTE (prom-5.5n, 32 bytes)
// ============================================================
const paletteProm = readRom('prom-5.5n');
const palette = [];
for (let i = 0; i < 32; i++) {
  const byte = paletteProm[i];
  let r = 0, g = 0, b = 0;
  if (byte & 0x01) r += 0x21;
  if (byte & 0x02) r += 0x47;
  if (byte & 0x04) r += 0x97;
  if (byte & 0x08) g += 0x21;
  if (byte & 0x10) g += 0x47;
  if (byte & 0x20) g += 0x97;
  // Blue: 2 bits (bits 6-7), bit0 hardwired to 0
  // Uses same resistor weights as R/G: 0x21, 0x47, 0x97
  // bit0=0 (hardwired), bit1=bit6, bit2=bit7
  if (byte & 0x40) b += 0x47;
  if (byte & 0x80) b += 0x97;
  palette.push([r, g, b]);
}

// ============================================================
// COLOR LOOKUP TABLES - CORRECTED PROM ASSIGNMENTS
// ============================================================
// prom-4.2n (256 bytes) = character color lookup -> palette entries 16-31
// prom-3.1c (256 bytes) = sprite color lookup -> palette entries 0-15
// prom-1.1d = sound PROM (NOT color)

const charColorProm = readRom('prom-4.2n');   // CORRECT: character lookup
const spriteColorProm = readRom('prom-3.1c'); // CORRECT: sprite lookup

const charColors = [];
for (let i = 0; i < 256; i++) {
  charColors.push((charColorProm[i] & 0x0f) | 0x10); // upper 16 palette entries
}

const spriteColors = [];
for (let i = 0; i < 256; i++) {
  spriteColors.push(spriteColorProm[i] & 0x0f); // lower 16 palette entries
}

// ============================================================
// HELPER: read a single bit from a byte array
// ============================================================
function getBit(rom, bitPos) {
  return (rom[bitPos >> 3] >> (7 - (bitPos & 7))) & 1;
}

// ============================================================
// CHARACTER DECODING (8x8, 2bpp) - gg1_9.4l
// ============================================================
// MAME charlayout:
//   planeoffset = { 0, 4 }
//   xoffset = { 8*8+0, 8*8+1, 8*8+2, 8*8+3, 0, 1, 2, 3 }
//   yoffset = { 0*8, 1*8, 2*8, 3*8, 4*8, 5*8, 6*8, 7*8 }
//   charsize = 16*8 = 128 bits

const charRom = readRom('gg1_9.4l');
const CHAR_XOFF = [64, 65, 66, 67, 0, 1, 2, 3];
const CHAR_YOFF = [0, 8, 16, 24, 32, 40, 48, 56];

// Decode raw, then rotate 90° CCW (Galaga monitor is rotated)
const charactersRaw = [];
for (let ch = 0; ch < 256; ch++) {
  const pixels = [];
  const base = ch * 128;
  for (let y = 0; y < 8; y++) {
    const row = [];
    for (let x = 0; x < 8; x++) {
      const bitOff = base + CHAR_YOFF[y] + CHAR_XOFF[x];
      const p0 = getBit(charRom, bitOff + 0);
      const p1 = getBit(charRom, bitOff + 4);
      row.push((p0 << 1) | p1);
    }
    pixels.push(row);
  }
  charactersRaw.push(pixels);
}

// Rotate 90° CW: new[y][x] = old[N-1-x][y]  (Galaga monitor is ROT90 = CW)
const characters = charactersRaw.map(raw => {
  const rotated = [];
  for (let y = 0; y < 8; y++) {
    const row = [];
    for (let x = 0; x < 8; x++) {
      row.push(raw[7 - x][y]);
    }
    rotated.push(row);
  }
  return rotated;
});

// ============================================================
// SPRITE DECODING (16x16, 2bpp) - gg1_11.4d + gg1_10.4f
// ============================================================
// MAME spritelayout:
//   planeoffset = { 0, 4 }
//   xoffset = { 0, 1, 2, 3, 8*8, 8*8+1, 8*8+2, 8*8+3,
//               16*8, 16*8+1, 16*8+2, 16*8+3, 24*8, 24*8+1, 24*8+2, 24*8+3 }
//   yoffset = { 0*8, 1*8, 2*8, 3*8, 4*8, 5*8, 6*8, 7*8,
//               32*8, 33*8, 34*8, 35*8, 36*8, 37*8, 38*8, 39*8 }
//   spritesize = 64*8 = 512 bits

const spriteRom = Buffer.concat([readRom('gg1_11.4d'), readRom('gg1_10.4f')]);
const SPR_XOFF = [0, 1, 2, 3, 64, 65, 66, 67, 128, 129, 130, 131, 192, 193, 194, 195];
const SPR_YOFF = [0, 8, 16, 24, 32, 40, 48, 56, 256, 264, 272, 280, 288, 296, 304, 312];

// Decode raw, then rotate 90° CCW
const spritesRaw = [];
for (let sp = 0; sp < 128; sp++) {
  const pixels = [];
  const base = sp * 512;
  for (let y = 0; y < 16; y++) {
    const row = [];
    for (let x = 0; x < 16; x++) {
      const bitOff = base + SPR_YOFF[y] + SPR_XOFF[x];
      const p0 = getBit(spriteRom, bitOff + 0);
      const p1 = getBit(spriteRom, bitOff + 4);
      row.push((p0 << 1) | p1);
    }
    pixels.push(row);
  }
  spritesRaw.push(pixels);
}

// Rotate 90° CW: new[y][x] = old[N-1-x][y]  (Galaga monitor is ROT90 = CW)
const sprites = spritesRaw.map(raw => {
  const rotated = [];
  for (let y = 0; y < 16; y++) {
    const row = [];
    for (let x = 0; x < 16; x++) {
      row.push(raw[15 - x][y]);
    }
    rotated.push(row);
  }
  return rotated;
});

// ============================================================
// SOUND WAVEFORMS - prom-1.1d (NOT gg1_7b.2c which is CPU3 code)
// ============================================================
// Namco WSG: 8 waveforms x 32 samples, 4-bit unsigned in low nibble
const soundProm = readRom('prom-1.1d');
const waveforms = [];
for (let w = 0; w < 8; w++) {
  const samples = [];
  for (let s = 0; s < 32; s++) {
    let sample = soundProm[w * 32 + s] & 0x0f;
    // Convert unsigned 0-15 to signed -8..+7, normalize to -1..+1
    samples.push((sample - 8) / 8.0);
  }
  waveforms.push(samples);
}

// ============================================================
// OUTPUT rom_data.js
// ============================================================
let output = '// Auto-generated from Galaga ROMs - DO NOT EDIT\n\n';

output += 'const ROM_PALETTE = [\n';
for (const [r, g, b] of palette) output += `  [${r},${g},${b}],\n`;
output += '];\n\n';

output += 'const ROM_CHAR_COLORS = [' + charColors.join(',') + '];\n\n';
output += 'const ROM_SPRITE_COLORS = [' + spriteColors.join(',') + '];\n\n';

output += 'const ROM_CHARACTERS = [\n';
for (let ch = 0; ch < 256; ch++) {
  output += `[${characters[ch].map(r => '[' + r.join(',') + ']').join(',')}],\n`;
}
output += '];\n\n';

output += 'const ROM_SPRITES = [\n';
for (let sp = 0; sp < 128; sp++) {
  output += `[${sprites[sp].map(r => '[' + r.join(',') + ']').join(',')}],\n`;
}
output += '];\n\n';

output += 'const ROM_WAVEFORMS = [\n';
for (let w = 0; w < 8; w++) {
  output += `  [${waveforms[w].map(s => s.toFixed(4)).join(',')}],\n`;
}
output += '];\n';

fs.writeFileSync(path.join(__dirname, 'rom_data.js'), output);

// ============================================================
// DEBUG VISUALIZATION
// ============================================================
let dbg = `<!DOCTYPE html><html><head><title>Galaga ROM Debug</title>
<style>body{background:#000;color:#fff;font-family:monospace;font-size:12px}
canvas{border:1px solid #222;margin:1px;vertical-align:top;cursor:pointer}
.section{margin:10px 0}.label{color:#ff0;margin:6px 0}.row{margin:2px 0}
#info{position:fixed;top:10px;right:10px;background:#222;padding:10px;border:1px solid #666;z-index:10}
</style></head><body>
<div id="info">Hover over sprites/chars for info</div>
<h2>Galaga ROM Decode</h2>

<div class="section"><div class="label">Palette (32 colors: 0-15 sprites, 16-31 chars)</div><div id="pal"></div></div>

<div class="section">
<div class="label">Key Sprites: Player(0x06,cg9) Boss(0x00-03,cg2/3) Butterfly(0x08-0B,cg4) Bee(0x10-13,cg7)</div>
<div id="keySprites"></div>
</div>

<div class="section"><div class="label">All Sprites 16x16 (by color group)</div><div id="sprites"></div></div>
<div class="section"><div class="label">Characters 8x8 (by color group)</div><div id="chars"></div></div>

<script>\n`;
dbg += output;
dbg += `
const info=document.getElementById('info');

// Palette
const palDiv=document.getElementById('pal');
for(let i=0;i<32;i++){const d=document.createElement('span');d.style.cssText='display:inline-block;width:24px;height:24px;border:1px solid #444;line-height:24px;text-align:center;font-size:9px;';d.style.background='rgb('+ROM_PALETTE[i]+')';d.style.color=i<16?'#fff':'#000';d.textContent=i;d.title=i+': rgb('+ROM_PALETTE[i]+')';palDiv.appendChild(d);}

function drawSpriteCanvas(sp, cg, scale) {
  const c=document.createElement('canvas');c.width=16*scale;c.height=16*scale;const cx=c.getContext('2d');
  for(let y=0;y<16;y++)for(let x=0;x<16;x++){
    const px=ROM_SPRITES[sp][y][x];
    if(px>0){const ci=ROM_SPRITE_COLORS[cg*4+px];const[r,g,b]=ROM_PALETTE[ci];cx.fillStyle='rgb('+r+','+g+','+b+')';cx.fillRect(x*scale,y*scale,scale,scale);}
  }
  c.title='Sprite 0x'+sp.toString(16).padStart(2,'0')+' ('+sp+') cg='+cg;
  c.onmouseover=()=>info.textContent=c.title;
  return c;
}

// Key sprites
const ks=document.getElementById('keySprites');
const keyItems=[
  {label:'Player',sprites:[0x06],cg:0x09},
  {label:'Boss',sprites:[0x00,0x01,0x02,0x03],cg:0x02},
  {label:'Boss Hit',sprites:[0x00,0x01,0x02,0x03],cg:0x03},
  {label:'Butterfly',sprites:[0x08,0x09,0x0A,0x0B],cg:0x04},
  {label:'Bee',sprites:[0x10,0x11,0x12,0x13],cg:0x07},
  {label:'Captured',sprites:[0x40],cg:0x0A},
  {label:'Bullet',sprites:[0x30],cg:0x09},
  {label:'EnemyBullet',sprites:[0x30],cg:0x0B},
  {label:'Explode1',sprites:[0x41,0x42],cg:0x00},
  {label:'BigExplode',sprites:[0x44,0x45,0x46,0x47],cg:0x00},
  {label:'PlayerExpl',sprites:[0x20,0x21,0x22,0x23,0x24,0x25,0x26,0x27,0x28,0x29,0x2A,0x2B,0x2C,0x2D,0x2E,0x2F],cg:0x00},
  {label:'TractorBeam',sprites:[0x48,0x49,0x4A,0x4B,0x4C],cg:0x08},
  {label:'Flags',sprites:[0x60,0x61,0x62,0x63,0x64,0x65],cg:0x0C},
];
for(const item of keyItems){
  const div=document.createElement('div');div.className='row';
  const lbl=document.createElement('span');lbl.textContent=item.label+': ';lbl.style.color='#0ff';div.appendChild(lbl);
  for(const sp of item.sprites) div.appendChild(drawSpriteCanvas(sp, item.cg, 3));
  ks.appendChild(div);
}

// All sprites by color group
const sprDiv=document.getElementById('sprites');
for(let cg=0;cg<16;cg++){
  const label=document.createElement('div');label.className='label';label.textContent='Sprite CG '+cg;sprDiv.appendChild(label);
  const row=document.createElement('div');
  for(let sp=0;sp<128;sp++){
    let any=false;for(let y=0;y<16&&!any;y++)for(let x=0;x<16&&!any;x++)if(ROM_SPRITES[sp][y][x]>0)any=true;
    if(any)row.appendChild(drawSpriteCanvas(sp, cg, 2));
  }
  sprDiv.appendChild(row);
}

// Characters by color group
const charDiv=document.getElementById('chars');
for(let cg=0;cg<10;cg++){
  const label=document.createElement('div');label.className='label';label.textContent='Char CG '+cg;charDiv.appendChild(label);
  const row=document.createElement('div');
  for(let ch=0;ch<128;ch++){
    const c=document.createElement('canvas');c.width=16;c.height=16;const cx=c.getContext('2d');
    let any=false;
    for(let y=0;y<8;y++)for(let x=0;x<8;x++){
      const px=ROM_CHARACTERS[ch][y][x];
      if(px>0){any=true;const ci=ROM_CHAR_COLORS[cg*4+px];const[r,g,b]=ROM_PALETTE[ci];cx.fillStyle='rgb('+r+','+g+','+b+')';cx.fillRect(x*2,y*2,2,2);}
    }
    c.title='Char 0x'+ch.toString(16).padStart(2,'0')+' ('+ch+') cg='+cg;
    c.onmouseover=()=>info.textContent=c.title;
    if(any)row.appendChild(c);
  }
  charDiv.appendChild(row);
}
</script></body></html>`;

fs.writeFileSync(path.join(__dirname, 'rom_debug.html'), dbg);

console.log('Decoded:');
console.log(`  ${palette.length} palette colors`);
console.log(`  ${characters.length} characters (8x8)`);
console.log(`  ${sprites.length} sprites (16x16)`);
console.log(`  ${waveforms.length} sound waveforms`);
console.log('Written: rom_data.js, rom_debug.html');
