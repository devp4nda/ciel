// Hand-crafted 16-bit pixel-art sprite & textured tile baker for Ciel
// Blends Stardew Valley's warm hue-shifted wood/foliage palettes with Kairosoft's chunky isometric studio charm.

export type PixelSprite = HTMLCanvasElement;
export type LightingMode = 'day' | 'sunset' | 'night';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

export function bakePixelGrid(rows: string[], palette: Record<string, string>): PixelSprite {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const [c, ctx] = makeCanvas(w, h);
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.' || ch === ' ') continue;
      const col = palette[ch];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  return c;
}

function bakeIsoWoodTile(variant: number, mode: LightingMode): PixelSprite {
  const [c, ctx] = makeCanvas(32, 16);
  const base =
    mode === 'night'
      ? ['#4a3529', '#433025', '#523b2e']
      : mode === 'sunset'
      ? ['#cf8d59', '#c48350', '#d99864']
      : ['#d9a66c', '#cfa066', '#e0b077'];
  const seam = mode === 'night' ? '#2d1f18' : mode === 'sunset' ? '#965c34' : '#a97442';
  const grain = mode === 'night' ? '#5c4334' : mode === 'sunset' ? '#e8aa74' : '#e8be86';
  const knot = mode === 'night' ? '#35241b' : mode === 'sunset' ? '#a6683b' : '#b77f4a';

  for (let y = 0; y < 16; y++) {
    const halfW = y < 8 ? (y + 1) * 2 : (16 - y) * 2;
    const x0 = 16 - halfW;
    const x1 = 16 + halfW;
    for (let x = x0; x < x1; x++) {
      const u = Math.floor((x + y * 2) / 2);
      const v = Math.floor((y * 2 - x + 32) / 2);
      const plankIdx = Math.floor(v / 5);
      let col = base[(plankIdx + variant) % base.length];

      if (v % 5 === 0) col = seam;
      else if ((u + plankIdx * 7 + variant * 5) % 13 === 0) col = seam;
      else if ((u + v * 3 + variant) % 9 === 0 && v % 5 === 2) col = grain;
      else if (variant === 2 && u === 17 && v % 5 === 3) col = knot;

      if (y < 8 && (x === x0 || x === x0 + 1)) col = grain;

      ctx.fillStyle = col;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  return c;
}

function bakeIsoStoneTile(variant: number, mode: LightingMode): PixelSprite {
  const [c, ctx] = makeCanvas(32, 16);
  const base = mode === 'night' ? '#2c334a' : mode === 'sunset' ? '#aa9fa8' : '#b5b8c2';
  const alt = mode === 'night' ? '#333b55' : mode === 'sunset' ? '#b8acb4' : '#c3c6cf';
  const mortar = mode === 'night' ? '#1c2131' : mode === 'sunset' ? '#7d727c' : '#8d92a1';
  const speck = mode === 'night' ? '#434d6d' : mode === 'sunset' ? '#d4c7cf' : '#d8dbe2';

  for (let y = 0; y < 16; y++) {
    const halfW = y < 8 ? (y + 1) * 2 : (16 - y) * 2;
    const x0 = 16 - halfW;
    const x1 = 16 + halfW;
    for (let x = x0; x < x1; x++) {
      let col = (x + y) % 2 === 0 ? base : variant % 2 === 0 ? base : alt;
      if (x === x0 || x === x1 - 1 || y === 0 || y === 15) col = mortar;
      else if ((x * 5 + y * 7 + variant * 3) % 19 === 0) col = speck;
      ctx.fillStyle = col;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  return c;
}

export interface CharacterSpriteOpts {
  isLead: boolean;
  isOverseer?: boolean;
  hasGlasses: boolean;
  frame: 'idle' | 'blink' | 'walkA' | 'walkB' | 'typeA' | 'typeB' | 'celebrate';
  outline: string;
}

export interface StudioSpriteAtlas {
  woodTiles: PixelSprite[];
  stoneTiles: PixelSprite[];
  bookshelf: PixelSprite;
  plantFern: PixelSprite;
  plantMonstera: PixelSprite;
  espressoBar: PixelSprite;
  snackCounter: PixelSprite;
  waterCooler: PixelSprite;
  loungeSofa: PixelSprite;
  visitorChair: PixelSprite;
  pingPongTable: PixelSprite;
  arcadeCabinetA: PixelSprite;
  arcadeCabinetB: PixelSprite;
  catSleepA: PixelSprite;
  catSleepB: PixelSprite;
  catHappy: PixelSprite;
  filingCabinet: PixelSprite;
  meetingTable: PixelSprite;
  vinylPlayer: PixelSprite;
  globeStand: PixelSprite;
  serverTower: PixelSprite;
  kioskBoard: PixelSprite;
  mugSprite: PixelSprite;
  deskLamp: PixelSprite;
  paintingSunset: PixelSprite;
  paintingNight: PixelSprite;
  getTrophyShelf: (completedCount: number) => PixelSprite;
  getCharacter: (key: string, shirt: string, hair: string, opts: CharacterSpriteOpts) => PixelSprite;
}

const CHAR_GRIDS: Record<CharacterSpriteOpts['frame'], string[]> = {
  idle: [
    '.....oooooo.....',
    '....oHHHHHHor...',
    '...oHHhHHHHHoo..',
    '...oHHHHHHHHHo..',
    '...oHSSSSSSSHo..',
    '...oHSeSSSeSHo..',
    '...oHSpSSSpSHo..',
    '....oSSSSSSSo...',
    '....oowCCwoo....',
    '...oSSCCCCSSo...',
    '..oSSoCCCCoSSo..',
    '..oSSoCCCcoSSo..',
    '...oo.oCCco.oo..',
    '......oPPPo.....',
    '.....oPPoPPo....',
    '.....oPPoPPo....',
    '.....oBBoBBo....',
    '......oo.oo.....',
  ],
  blink: [
    '.....oooooo.....',
    '....oHHHHHHor...',
    '...oHHhHHHHHoo..',
    '...oHHHHHHHHHo..',
    '...oHSSSSSSSHo..',
    '...oHSoSSSoSHo..',
    '...oHSpSSSpSHo..',
    '....oSSSSSSSo...',
    '....oowCCwoo....',
    '...oSSCCCCSSo...',
    '..oSSoCCCCoSSo..',
    '..oSSoCCCcoSSo..',
    '...oo.oCCco.oo..',
    '......oPPPo.....',
    '.....oPPoPPo....',
    '.....oPPoPPo....',
    '.....oBBoBBo....',
    '......oo.oo.....',
  ],
  walkA: [
    '.....oooooo.....',
    '....oHHHHHHor...',
    '...oHHhHHHHHoo..',
    '...oHHHHHHHHHo..',
    '...oHSSSSSSSHo..',
    '...oHSeSSSeSHo..',
    '...oHSpSSSpSHo..',
    '....oSSSSSSSo...',
    '....oowCCwoo....',
    '..oSSoCCCCo.....',
    '..oSSoCCCCoSSo..',
    '...oo.oCCCcoSSo.',
    '......oCCco.oo..',
    '.....oPPoPPo....',
    '....oPPo.oPPo...',
    '....oBBo..oBBo..',
    '.....oo....oo...',
    '................',
  ],
  walkB: [
    '.....oooooo.....',
    '....oHHHHHHor...',
    '...oHHhHHHHHoo..',
    '...oHHHHHHHHHo..',
    '...oHSSSSSSSHo..',
    '...oHSeSSSeSHo..',
    '...oHSpSSSpSHo..',
    '....oSSSSSSSo...',
    '....oowCCwoo....',
    '.....oCCCCoSSo..',
    '..oSSoCCCCoSSo..',
    '.oSSo.oCCCc.oo..',
    '..oo..oCCco.....',
    '.....oPPoPPo....',
    '....oPPo.oPPo...',
    '...oBBo...oBBo..',
    '....oo.....oo...',
    '................',
  ],
  typeA: [
    '.....oooooo.....',
    '....oHHHHHHor...',
    '...oHHhHHHHHoo..',
    '...oHHHHHHHHHo..',
    '...oHSSSSSSSHo..',
    '...oHSeSSSeSHo..',
    '...oHSpSSSpSHo..',
    '....oSSSSSSSo...',
    '..oo.oowCCwoo...',
    '.oSSoSCCCCoSSo..',
    '..ooo.oCCCoSSo..',
    '......oCCCc.oo..',
    '......oCCco.....',
    '.....oPPoPPo....',
    '.....oPPoPPo....',
    '.....oBBoBBo....',
    '......oo.oo.....',
    '................',
  ],
  typeB: [
    '.....oooooo.....',
    '....oHHHHHHor...',
    '...oHHhHHHHHoo..',
    '...oHHHHHHHHHo..',
    '...oHSSSSSSSHo..',
    '...oHSeSSSeSHo..',
    '...oHSpSSSpSHo..',
    '....oSSSSSSSo...',
    '....oowCCwoo.oo.',
    '..oSSoCCCCSoSSo.',
    '..oSSoCCCo.ooo..',
    '...oo.oCCCc.....',
    '......oCCco.....',
    '.....oPPoPPo....',
    '.....oPPoPPo....',
    '.....oBBoBBo....',
    '......oo.oo.....',
    '................',
  ],
  celebrate: [
    '.oo..oooooo..oo.',
    'oSSooHHHHHHooSSo',
    '.oSSoHHhHHHoSSo.',
    '..ooHHHHHHHHoo..',
    '...oHSSSSSSSHo..',
    '...oHSeSSSeSHo..',
    '...oHSpSSSpSHo..',
    '....oSSSSSSSo...',
    '....oowCCwoo....',
    '.....oCCCCo.....',
    '.....oCCCco.....',
    '......oCCco.....',
    '.....oPPoPPo....',
    '....oPPo.oPPo...',
    '....oBBo.oBBo...',
    '.....oo...oo....',
    '................',
    '................',
  ],
};

function darkenHex(hex: string, factor: number): string {
  const r = Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(1, 3), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(3, 5), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(5, 7), 16) * factor)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function lightenHex(hex: string, amount: number): string {
  const r = Math.max(0, Math.min(255, parseInt(hex.slice(1, 3), 16) + amount));
  const g = Math.max(0, Math.min(255, parseInt(hex.slice(3, 5), 16) + amount));
  const b = Math.max(0, Math.min(255, parseInt(hex.slice(5, 7), 16) + amount));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function createStudioSpriteAtlas(mode: LightingMode): StudioSpriteAtlas {
  const isDark = mode === 'night';
  const outline = isDark ? '#14111c' : '#3d2518';
  const woodHi = isDark ? '#8c6244' : mode === 'sunset' ? '#d99864' : '#e0ab70';
  const woodMid = isDark ? '#6a4730' : mode === 'sunset' ? '#b57442' : '#c0844b';
  const woodLo = isDark ? '#4a2f1e' : '#8f5a30';

  const woodTiles = [0, 1, 2, 3].map((v) => bakeIsoWoodTile(v, mode));
  const stoneTiles = [0, 1].map((v) => bakeIsoStoneTile(v, mode));

  const bookshelf = bakePixelGrid(
    [
      '....oooooooooo....',
      '..ooHHHHHHHHHHoo..',
      '.oHHHHHHHHHHHHHHo.',
      '.oMMMMMMMMMMMMMMo.',
      '.oMoRRbGGyPPcBMo..',
      '.oMoRRbGGyPPcBMo..',
      '.oMoRRbGGyPPcBMo..',
      '.oMoDDDDDDDDDDMo..',
      '.oMoYYoBBgRRpTMo..',
      '.oMoYYoBBgRRpTMo..',
      '.oMoYYoBBgRRpTMo..',
      '.oMoDDDDDDDDDDMo..',
      '.oMoGGrCCyBBmOMo..',
      '.oMoGGrCCyBBmOMo..',
      '.oMoGGrCCyBBmOMo..',
      '.oMoDDDDDDDDDDMo..',
      '.oMMMMMMMMMMMMMMo.',
      '.oLLLLLLLLLLLLLLo.',
      '..ooLLooooooLLoo..',
      '....oo......oo....',
    ],
    {
      o: outline, H: woodHi, M: woodMid, L: woodLo, D: isDark ? '#2a1c15' : '#5e3820',
      R: '#dc4c46', r: '#b83733', B: '#3b82f6', b: '#2563eb', G: '#3aa76d', g: '#2a7e51',
      Y: '#f2c14e', y: '#d99b26', P: '#a855f7', p: '#7e22ce', C: '#38bdf8', c: '#0284c7',
      T: '#14b8a6', m: '#ec4899', O: '#f97316',
    },
  );

  const plantFern = bakePixelGrid(
    [
      '.....oo.oo....',
      '...ooLLoLLoo..',
      '..oLLGGgGGLLo.',
      '.oLGGgGGGgGGLo',
      '..oGGgGGGgGGo.',
      '.oLGGdGGGdGGLo',
      '..ooGGdddGGoo.',
      '....ooDDDoo...',
      '...ooTTTTToo..',
      '..oTThhhhhTTo.',
      '..oTTTTTTTTTo.',
      '...oTTtttTTo..',
      '...oTTtttTTo..',
      '....oTtttTo...',
      '....ooooooo...',
    ],
    { o: outline, L: '#8be06c', G: '#44a853', g: '#62c466', d: '#2c7840', D: '#4e3121', T: '#cf6f43', h: '#eb9667', t: '#9d4a26' },
  );

  const plantMonstera = bakePixelGrid(
    [
      '.....oooo.......',
      '....oLLGGo.ooo..',
      '...oLGgGGoLLGGo.',
      '..oLGdGGooLGgGGo',
      '...oGdGo..oGdGo.',
      '.oooGGoo.ooGGoo.',
      'oLLGGoGGoLGGGo..',
      'oLGgGoGdoLGgGo..',
      '.oGdGoGdoGdGo...',
      '..ooGooGooGo....',
      '....ooDDDoo.....',
      '...ooTTTTToo....',
      '..oTThhhhhTTo...',
      '..oTTTTTTTTTo...',
      '...oTTtttTTo....',
      '...oTTtttTTo....',
      '....oTtttTo.....',
      '....ooooooo.....',
    ],
    { o: outline, L: '#95e874', G: '#3f9e52', g: '#67c96d', d: '#286f3c', D: '#4e3121', T: '#c9683b', h: '#ec9666', t: '#944321' },
  );

  const espressoBar = bakePixelGrid(
    [
      '....oooooooooo........',
      '...oCCCCCCCCCCo.......',
      '...oChhhhhhhhCo.......',
      '...oCCrrCCggCCo.......',
      '...oCCddddddCCo.oooo..',
      '...oCCdwwWWdCCooWWWWo.',
      '...oCCdwwWWdCCoWbbbbWo',
      '..ooHHHHHHHHHHooWWWWoo',
      '.oHHHHHHHHHHHHHHHHHHHo',
      '.oMMMMMMMMMMMMMMMMMMMo',
      '.oMMLLLLLLLLLLLLLLMMMo',
      '.oMMLLooooooooooLLMMMo',
      '.oMMLLoMMMMMMMMoLLMMMo',
      '.oMMLLoMMhMMhMMoLLMMMo',
      '.oMMLLoMMMMMMMMoLLMMMo',
      '.oMMLLooooooooooLLMMMo',
      '.oLLLLLLLLLLLLLLLLLLLo',
      '..ooooooooooooooooooo.',
    ],
    { o: outline, C: '#a8b5c7', h: '#e2e8f0', d: '#334155', r: '#ef4444', g: '#22c55e', w: '#ffffff', W: '#f8fafc', b: '#7c4a2d', H: woodHi, M: woodMid, L: woodLo },
  );

  // Cozy Donut & Snack Bar Counter (20x16)
  const snackCounter = bakePixelGrid(
    [
      '....oooooooooooo....',
      '...oWWWWWWWWWWWWo...',
      '..oWWppWWccWWyyWWo..',
      '..oWppppccccyyyyWo..',
      '.ooHHHHHHHHHHHHHHoo.',
      'oHHHHHHHHHHHHHHHHHHo',
      'oMMMMMMMMMMMMMMMMMMo',
      'oMMLLLLLLLLLLLLLLMMo',
      'oMMLLLLLLLLLLLLLLMMo',
      'oLLLLLLLLLLLLLLLLLLo',
      '.oooooooooooooooooo.',
    ],
    { o: outline, W: '#fff9ee', p: '#f472b6', c: '#78350f', y: '#facc15', H: woodHi, M: woodMid, L: woodLo },
  );

  const waterCooler = bakePixelGrid(
    [
      '...oooooo...',
      '..oBBBBBBoo.',
      '..oBhhBBBBBo',
      '..oBhBBBBbBo',
      '..oBBBBBBbBo',
      '..oBBbbbbBBo',
      '...oBBBBBBoo',
      '..ooWWWWWWoo',
      '..oWWWWWWWwo',
      '..oWWrrbbWwo',
      '..oWWWWWWWwo',
      '..oWWwwwwWwo',
      '..oWWwwwwWwo',
      '..oWWwwwwWwo',
      '..oooooooooo',
    ],
    { o: outline, B: '#60c3f7', h: '#d8f3ff', b: '#2b8ac6', W: '#f5f2eb', w: '#d5cfc4', r: '#ef4444' },
  );

  const loungeSofa = bakePixelGrid(
    [
      '...oooooooooooooooooooooo...',
      '..oHHHHHHHHHHHHHHHHHHHHHHo..',
      '.oHHMMMMMMMMMMMMMMMMMMMMHHo.',
      '.oHMoMMMMMMMMooMMMMMMMMoMHo.',
      'ooHMoMMMMMMMMooMMMMMMMMoMHoo',
      'oHHMoMMYYYYMMooMMMMMMMMoMHHo',
      'oHMooMMMMMMMMooMMMMMMMMooMHo',
      'oHMoHHHHHHHHHooHHHHHHHHHoMHo',
      'oHMoMMMMMMMMMooMMMMMMMMMoMHo',
      'oHMoLLLLLLLLLooLLLLLLLLLoMHo',
      'oLLooooooooooooooooooooooLLo',
      '.oLLLLLLLLLLLLLLLLLLLLLLLLo.',
      '..ooLLooooooooooooooooLLoo..',
      '....oo................oo....',
    ],
    { o: outline, H: isDark ? '#5d7ec9' : '#658cd9', M: isDark ? '#3e5ca8' : '#4a70c2', L: isDark ? '#283d78' : '#335299', Y: '#f6c85f' },
  );

  // Visitor Armchair for Reception Lobby (14x14)
  const visitorChair = bakePixelGrid(
    [
      '..oooooooooo..',
      '.oHHHHHHHHHHo.',
      'oHHMMMMMMMMHHo',
      'oHMoMMMMMMoMHo',
      'oHMoHHHHHHoMHo',
      'oHMoMMMMMMoMHo',
      'oHMoLLLLLLoMHo',
      'oLLooooooooLLo',
      '.oLLLLLLLLLLo.',
      '..ooLo..oLoo..',
      '....oo..oo....',
    ],
    { o: outline, H: '#e8b95b', M: '#cf9532', L: '#9c681c' },
  );

  // Rec Room Ping-Pong Table (30x18)
  const pingPongTable = bakePixelGrid(
    [
      '.......oooooooooooooooo.......',
      '.....ooWWWWWWWWWWWWWWWWoo.....',
      '...ooWWTTTTTTWNNWTTTTTTWWoo...',
      '..oWWTTTTTTTTWNNWTTTTTTTTWWo..',
      '.oWTTTrrTTTTTWNNWTTTTTbbTTTWo.',
      'oWWTTTTTTTTTTWNNWTTTTTTTTTTWWo',
      'oWTTTTTTTTTTTWNNWTTTTTTTTTTTWo',
      '.oWTTTTTTTTTTWNNWTTTTTTTTTTWo.',
      '..oWWTTTTTTTTWNNWTTTTTTTTWWo..',
      '...ooWWWWWWWWWWWWWWWWWWWWoo...',
      '....oDDDDDDDDDDDDDDDDDDDDo....',
      '.....ooDDooooooooooooDDoo.....',
      '.......oo............oo.......',
      '.......oo............oo.......',
    ],
    { o: outline, W: '#f8fafc', T: '#1d8a8a', N: '#cbd5e1', D: '#1f2937', r: '#ef4444', b: '#3b82f6' },
  );

  // Retro 16-Bit Arcade Cabinet (2 frames for glowing attract screen!)
  const makeArcade = (alt: boolean) =>
    bakePixelGrid(
      [
        '...oooooooooo...',
        '..oRRRRRRRRRRo..',
        '..oRYYYYYYYYRo..',
        '..oRRRRRRRRRRo..',
        '..oBBBBBBBBBBoo.',
        '..oBDDDDDDDDDBo.',
        alt ? '..oBDcDyyDDgDBo.' : '..oBDgDDccDyDBo.',
        alt ? '..oBDDccDDgDDBo.' : '..oBDyyDDgDDDBo.',
        '..oBDDDDDDDDDBo.',
        '.ooBBBBBBBBBBBo.',
        'oBBrrBBggBBbbBBo',
        'oBBBBBBBBBBBBBBo',
        '.oBBddddddddBBo.',
        '.oBBddddddddBBo.',
        '.oBBddYYYYddBBo.',
        '.oBBddddddddBBo.',
        '.oBBBBBBBBBBBBo.',
        '..oooooooooooo..',
      ],
      {
        o: outline, R: '#e11d48', Y: '#fde047', B: '#4f46e5', D: '#0f172a', d: '#312e81',
        c: '#38bdf8', g: '#4ade80', y: '#facc15', r: '#ef4444', b: '#60a5fa',
      },
    );
  const arcadeCabinetA = makeArcade(false);
  const arcadeCabinetB = makeArcade(true);

  // Office Cat "Mochi" on Plum Cushion (sleepA, sleepB, happy!)
  const catPal = { o: outline, P: '#9333ea', p: '#6b21a8', G: '#f4a261', g: '#e76f51', W: '#fff8e7', k: '#f472b6', H: '#ef4444' };
  const catSleepA = bakePixelGrid(
    [
      '....oo..oo....',
      '...oGGoGGoo...',
      '..oGGWWWWGGo..',
      '..oGoWWWoGGo..',
      '.ooGGGGGGGgoo.',
      'oPPoGGGGggoPPo',
      'oPPPooooooPPPo',
      '.oPPPPppppPPo.',
      '..oooooooooo..',
    ],
    catPal,
  );
  const catSleepB = bakePixelGrid(
    [
      '....oo..oo....',
      '...oGGoGGoo...',
      '..oGGWWWWGGo..',
      '..oGoWWWoGGoo.',
      '.ooGGGGGGGgGo.',
      'oPPoGGGGggoPPo',
      'oPPPooooooPPPo',
      '.oPPPPppppPPo.',
      '..oooooooooo..',
    ],
    catPal,
  );
  const catHappy = bakePixelGrid(
    [
      '..HH......HH..',
      '....oo..oo....',
      '...oGGoGGoo...',
      '..oGGWWWWGGo..',
      '..oGkWWWkGGo..',
      '.ooGGGGGGGgGo.',
      'oPPoGGGGggoPPo',
      'oPPPooooooPPPo',
      '.oPPPPppppPPo.',
      '..oooooooooo..',
    ],
    catPal,
  );

  // Mission History Filing Cabinet (14x22)
  const filingCabinet = bakePixelGrid(
    [
      '..oooooooooo..',
      '.oHHHHHHHHHHo.',
      '.oMMMMMMMMMMo.',
      '.oMoSSSSSSoMo.',
      '.oMoSSyySSoMo.',
      '.oMoSSSSSSoMo.',
      '.oMMMMMMMMMMo.',
      '.oMoSSSSSSoMo.',
      '.oMoSSyySSoMo.',
      '.oMoSSSSSSoMo.',
      '.oMMMMMMMMMMo.',
      '.oMoSSSSSSoMo.',
      '.oMoSSyySSoMo.',
      '.oMoSSSSSSoMo.',
      '.oLLLLLLLLLLo.',
      '..oooooooooo..',
    ],
    { o: outline, H: '#cbd5e1', M: '#94a3b8', L: '#64748b', S: '#b8c4d4', y: '#fbbf24' },
  );

  // Strategy Round Brainstorm Table (24x16)
  const meetingTable = bakePixelGrid(
    [
      '......oooooooooooo......',
      '...oooHHHHHHHHHHHHooo...',
      '..oHHHHWWWWWWHHHHHHHHo..',
      '.oHHHHHWWccWWHHyyHHHHHo.',
      '.oHHHHHWWWWWWHHHHHHHHo..',
      '..oMMMMMMMMMMMMMMMMMMo..',
      '...oooLLLLLLLLLLLLooo...',
      '......ooooMMMMoooo......',
      '..........oMMo..........',
      '.........ooLLoo.........',
      '.........oooooo.........',
    ],
    { o: outline, H: woodHi, M: woodMid, L: woodLo, W: '#fffdf7', c: '#38bdf8', y: '#fde047' },
  );

  // Cozy Retro Vinyl Record Player (14x16)
  const vinylPlayer = bakePixelGrid(
    [
      '..oooooooooo..',
      '.oHHHHHHHHHHo.',
      '.oHDDDDDDDDHo.',
      '.oHDdrrrrdDHo.',
      '.oHDDDDDDDDHo.',
      '.oMMMMMMMMMMo.',
      '.oMMggMMrrMMo.',
      '.oLLLLLLLLLLo.',
      '..ooLo..oLoo..',
      '....oo..oo....',
    ],
    { o: outline, H: woodHi, M: woodMid, L: woodLo, D: '#18181b', d: '#3f3f46', r: '#ef4444', g: '#22c55e' },
  );

  // Vintage Research Globe Stand (12x20)
  const globeStand = bakePixelGrid(
    [
      '...oooooo...',
      '..oBBGGGBo..',
      '.oBBGGGGBBo.',
      '.oBBBGGGBBo.',
      '.oBBBBBGBBo.',
      '..oBBBBBBoo.',
      '...ooYYoo...',
      '.....oYo....',
      '....oYYYo...',
      '...ooooooo..',
    ],
    { o: outline, B: '#38bdf8', G: '#4ade80', Y: '#d99b26' },
  );

  const serverTower = bakePixelGrid(
    [
      '....oooooooooo....',
      '..ooHHHHHHHHHHoo..',
      '.oHHHHHHHHHHHHHHo.',
      '.oMMMMMMMMMMMMMMo.',
      '.oMoDDDDDDDDDDMo..',
      '.oMoDDggDDDDDDMo..',
      '.oMoDDDDDDDDDDMo..',
      '.oMoDDccDDppDDMo..',
      '.oMoDDDDDDDDDDMo..',
      '.oMoDDggDDDDDDMo..',
      '.oMoDDDDDDDDDDMo..',
      '.oMo==========Mo..',
      '.oMo==========Mo..',
      '.oMo==========Mo..',
      '.oMoDDDDDDDDDDMo..',
      '.oMoDDyyDDDDDDMo..',
      '.oMMMMMMMMMMMMMMo.',
      '.oLLLLLLLLLLLLLLo.',
      '..oooooooooooooo..',
    ],
    { o: outline, H: '#5b6885', M: '#3b445e', L: '#252b3d', D: '#171c2b', '=': '#495470', g: '#34d399', c: '#38bdf8', p: '#c084fc', y: '#fbbf24' },
  );

  const kioskBoard = bakePixelGrid(
    [
      '..oooooooooooooo..',
      '.oHHHHHHHHHHHHHHo.',
      '.oHoDDDDDDDDDDoHo.',
      '.oHoDccccccccDoHo.',
      '.oHoDDDDDDDDDDoHo.',
      '.oHoDggggggDDDoHo.',
      '.oHoDDDDDDDDDDoHo.',
      '.oHoDyyyyyyyDDoHo.',
      '.oHoDDDDDDDDDDoHo.',
      '.oHoDppppppDDDoHo.',
      '.oHHHHHHHHHHHHHHo.',
      '.oMMMMMMMMMMMMMMo.',
      '....ooMMMMoo......',
      '....oMMMMMMo......',
      '....oLLLLLLo......',
      '...oooooooooo.....',
    ],
    { o: outline, H: woodHi, M: woodMid, L: woodLo, D: '#182235', c: '#38bdf8', g: '#34d399', y: '#fbbf24', p: '#c084fc' },
  );

  const mugSprite = bakePixelGrid(
    ['.oooo.', 'oWbbWo', 'oWWWWoo', 'oWwwWo', '.oooo.'],
    { o: outline, W: '#fffdf7', w: '#e2d8c5', b: '#6e3f24' },
  );

  const deskLamp = bakePixelGrid(
    ['..oooo..', '.oYYYYo.', 'oYYyyYYo', '.oooooo.', '...oo...', '...oo...', '..oooo..'],
    { o: outline, Y: '#ffe07d', y: '#f5b041' },
  );

  const paintingSunset = bakePixelGrid(
    [
      'oooooooooooooo',
      'oSSSSSSSSYSSSo',
      'oSSSSSSSYySSSo',
      'oOOSSSSSSSSSSo',
      'oOOOOOSSSSSSSo',
      'oGGgGGGGGGGGGo',
      'oGggggGGGGGddo',
      'oGGGGdGGGddddo',
      'oooooooooooooo',
    ],
    { o: woodLo, S: '#8ecae6', Y: '#ffeb85', y: '#ffb703', O: '#f4a261', G: '#52b788', g: '#74c69d', d: '#2d6a4f' },
  );

  const paintingNight = bakePixelGrid(
    [
      'oooooooooooooo',
      'oNNyNNNNNNNNNo',
      'oNNNNNNNNyNNNo',
      'oNNNNNNmNNNNNo',
      'oNNPPNNNNPPNNo',
      'oNPPPPNNPPPPNo',
      'oPPPPPPPPPPPNo',
      'oDDDDDDDDDDDDo',
      'oooooooooooooo',
    ],
    { o: woodLo, N: '#1e294b', y: '#fef08a', m: '#fde68a', P: '#475569', D: '#1e293b' },
  );

  // Mission-Unlockable Lounge Trophy Shelf (progressive pixel awards!)
  const trophyCache = new Map<number, PixelSprite>();
  const getTrophyShelf = (completedCount: number): PixelSprite => {
    const tier = Math.min(4, Math.max(0, completedCount));
    const existing = trophyCache.get(tier);
    if (existing) return existing;

    const shelf = bakePixelGrid(
      [
        '..oooooooooooooooooo..',
        '.oHHHHHHHHHHHHHHHHHHo.',
        '.oHDDDDDDDDDDDDDDDDHo.',
        '.oHDDDDDDDDDDDDDDDDHo.',
        '.oHDDDDDDDDDDDDDDDDHo.',
        '.oHMMMMMMMMMMMMMMMMHo.',
        '.oHDDDDDDDDDDDDDDDDHo.',
        '.oHDDDDDDDDDDDDDDDDHo.',
        '.oHDDDDDDDDDDDDDDDDHo.',
        '.oLLLLLLLLLLLLLLLLLLo.',
        '..ooLLooooooooooLLoo..',
      ],
      { o: outline, H: woodHi, M: woodMid, L: woodLo, D: isDark ? '#251d1a' : '#634128' },
    );
    const ctx = shelf.getContext('2d')!;
    // Tier 1+: Golden Mug Trophy
    if (tier >= 1) {
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(4, 2, 3, 3);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(5, 2, 1, 2);
    }
    // Tier 2+: Sakura Bonsai Tree
    if (tier >= 2) {
      ctx.fillStyle = '#f9a8d4';
      ctx.fillRect(9, 2, 4, 2);
      ctx.fillStyle = '#78350f';
      ctx.fillRect(10, 4, 2, 1);
    }
    // Tier 3+: Starlight Studio Award
    if (tier >= 3) {
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(15, 2, 3, 3);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(16, 3, 1, 1);
    }
    // Tier 4+: Ciel Crown Plaque on lower shelf
    if (tier >= 4) {
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(8, 6, 6, 3);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(9, 6, 1, 1);
      ctx.fillRect(11, 6, 1, 1);
      ctx.fillRect(13, 6, 1, 1);
    }

    trophyCache.set(tier, shelf);
    return shelf;
  };

  const charCache = new Map<string, PixelSprite>();

  const getCharacter = (
    key: string,
    shirt: string,
    hair: string,
    opts: CharacterSpriteOpts,
  ): PixelSprite => {
    const cacheKey = `${key}|${shirt}|${hair}|${opts.isLead}|${Boolean(opts.isOverseer)}|${opts.hasGlasses}|${opts.frame}|${opts.outline}`;
    const existing = charCache.get(cacheKey);
    if (existing) return existing;

    const baseGrid = [...CHAR_GRIDS[opts.frame]];
    const [c, ctx] = makeCanvas(16, 20);
    const sprite = bakePixelGrid(baseGrid, {
      o: opts.outline,
      H: hair,
      h: lightenHex(hair, 42),
      r: hair,
      S: '#fbd2ab',
      e: '#261712',
      p: '#f29e8e',
      w: '#fff9ed',
      C: shirt,
      c: darkenHex(shirt, 0.78),
      P: '#3b4963',
      B: '#4a2f21',
    });
    ctx.drawImage(sprite, 0, 2);

    if (opts.hasGlasses) {
      ctx.fillStyle = '#334155';
      ctx.fillRect(4, 7, 3, 2);
      ctx.fillRect(9, 7, 3, 2);
      ctx.fillRect(7, 7, 2, 1);
      ctx.fillStyle = '#bae6fd';
      ctx.fillRect(5, 7, 1, 1);
      ctx.fillRect(10, 7, 1, 1);
    }

    if (opts.isOverseer) {
      // Ciel Overseer regal golden star crown + teal manager scarf
      ctx.fillStyle = opts.outline;
      ctx.fillRect(4, 0, 8, 2);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(5, 0, 6, 2);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(5, 0, 1, 1);
      ctx.fillRect(7, 0, 2, 1);
      ctx.fillRect(10, 0, 1, 1);
      // Golden star pin on jacket
      ctx.fillStyle = '#fde047';
      ctx.fillRect(9, 11, 2, 2);
    } else if (opts.isLead) {
      ctx.fillStyle = opts.outline;
      ctx.fillRect(4, 0, 8, 2);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(5, 0, 6, 1);
      ctx.fillRect(2, 5, 2, 3);
      ctx.fillRect(12, 5, 2, 3);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(7, 0, 2, 1);
    }

    charCache.set(cacheKey, c);
    return c;
  };

  return {
    woodTiles,
    stoneTiles,
    bookshelf,
    plantFern,
    plantMonstera,
    espressoBar,
    snackCounter,
    waterCooler,
    loungeSofa,
    visitorChair,
    pingPongTable,
    arcadeCabinetA,
    arcadeCabinetB,
    catSleepA,
    catSleepB,
    catHappy,
    filingCabinet,
    meetingTable,
    vinylPlayer,
    globeStand,
    serverTower,
    kioskBoard,
    mugSprite,
    deskLamp,
    paintingSunset,
    paintingNight,
    getTrophyShelf,
    getCharacter,
  };
}
