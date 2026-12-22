import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { MAX_TILT } from '../src/core/camera';
import { greedyAct, playWithStrategy } from '../src/core/eval';
import { exposedColorMask } from '../src/core/game';
import { VoxelGrid } from '../src/core/grid';
import { visibleColorMask } from '../src/core/visibility';
import { LEVEL_COUNT, MAX_COLORS, MAX_SIZE, MIN_COLORS, type ColorId, type Level, type Voxel } from '../src/core/types';
import { checkLevel } from '../src/levels/check';
import { generateLevel, type PatternKind, type ShapeKind } from '../src/levels/generator';
import { getLevel, LEVEL_SPECS, LEVELS } from '../src/levels/index';
import { WORLDS, worldForLevel } from '../src/levels/worlds';

function distinctColors(level: Level): number {
  return new Set(level.voxels.map((v) => v.color)).size;
}

function hashLevel(level: Level): string {
  const payload = `${level.id}:${level.size.x}x${level.size.y}x${level.size.z}:${level.voxels
    .map((v) => `${v.x},${v.y},${v.z},${v.color}`)
    .join(';')}`;
  return createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

describe('shipped LEVELS', () => {
  it(`contains exactly ${LEVEL_COUNT} valid levels with ids 1..${LEVEL_COUNT}`, () => {
    expect(LEVELS).toHaveLength(LEVEL_COUNT);
    expect(LEVELS.map((l) => l.id)).toEqual(Array.from({ length: LEVEL_COUNT }, (_, i) => i + 1));
    for (const level of LEVELS) {
      expect(level.name.trim().length).toBeGreaterThan(0);
      expect(checkLevel(level), level.name).toEqual({ ok: true, errors: [], unreachable: [] });
    }
  }, 60000);

  it('stays within difficulty corridors, grows colors monotonically, and avoids consecutive duplicate shapes', () => {
    const first = LEVELS[0]!;
    const last = LEVELS[LEVELS.length - 1]!;

    expect(first.voxels.length).toBeLessThanOrEqual(100);
    expect(distinctColors(first)).toBe(3);

    // Cube cap ~5000 (v0.4.50): L100 shrank from 24 to 22, the generator maximum stays MAX_SIZE.
    expect(Math.max(last.size.x, last.size.y, last.size.z)).toBeGreaterThanOrEqual(MAX_SIZE - 2);
    expect(last.voxels.length).toBeGreaterThanOrEqual(5000);
    expect(last.voxels.length).toBeLessThanOrEqual(7000);
    expect(distinctColors(last)).toBe(MAX_COLORS);

    const WORLD_MAX_CUBES: Readonly<Record<number, number>> = {
      1: 3600,
      2: 5800,
      3: 6400,
      4: 7000,
      5: 5300,
      6: 5300,
    };
    expect(Object.keys(WORLD_MAX_CUBES).map(Number), 'corridor cap per world').toEqual(WORLDS.map((w) => w.id));

    for (let i = 0; i < LEVELS.length; i++) {
      const curr = LEVELS[i]!;
      const spec = LEVEL_SPECS[i]!;
      expect(curr.voxels.length, `L${curr.id} cubes <= 7000`).toBeLessThanOrEqual(7000);
      const world = worldForLevel(curr.id);
      const cap = WORLD_MAX_CUBES[world.id];
      expect(cap, `Welt ${world.id} (${world.name}) corridor cap defined`).toBeDefined();
      expect(curr.voxels.length, `Welt ${world.id} (${world.name}) L${curr.id} corridor <= ${cap}`).toBeLessThanOrEqual(cap!);
      if (i > 0) {
        const prev = LEVELS[i - 1]!;
        const prevSpec = LEVEL_SPECS[i - 1]!;
        expect(distinctColors(curr), `L${curr.id} colors >= L${prev.id}`).toBeGreaterThanOrEqual(distinctColors(prev));
        expect(spec.shape, `L${curr.id} shape differs from L${prev.id}`).not.toBe(prevSpec.shape);
      }
    }
  });

  it('is deterministic and never calls Math.random', () => {
    const spy = vi.spyOn(Math, 'random');
    try {
      const regenerated = LEVEL_SPECS.map(generateLevel);
      expect(regenerated).toEqual(LEVELS);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  }, 60000);

  it('covers all shape types and color patterns', () => {
    const shapes = new Set<ShapeKind>(LEVEL_SPECS.map((s) => s.shape));
    const patterns = new Set<PatternKind>(LEVEL_SPECS.map((s) => s.pattern));
    expect(shapes).toEqual(
      new Set<ShapeKind>([
        'box',
        'sphere',
        'pyramid',
        'layers',
        'cross',
        'dome',
        'ziggurat',
        'diamond',
        'cone',
        'star',
        'octagon',
        'castle',
        'obelisk',
        'cube',
        'd20',
        'matryoshka',
        'sphinx',
        'lighthouse',
        'colosseum',
        'hourglass',
        'prism',
        'crown',
        'flower',
        'cactus',
        'penguin',
        'volcano',
        'atrium',
        'chalice',
        'pavilion',
        'coral',
        'jellyfish',
        'nautilus',
        'spaceship',
        'saturn',
        'satellite',
      ]),
    );
    expect(patterns).toEqual(
      new Set<PatternKind>([
        'stripes',
        'checker',
        'rings',
        'sectors',
        'spiral',
        'magic-cube',
        'shells',
        'cap-shells',
        'band-shells',
        'wave-shells',
        'chomper-core',
        'pinata',
        'motif',
        'niche-shells',
      ]),
    );
  });

  it('keeps greedy win rate >= 95% over 20 seeds for all motif and pinata fun levels', () => {
    // L12 (Blütenkrone) is a fun flower level with pattern 'sectors', not 'motif'/'pinata'; keep it included alongside derived motif/pinata fun levels.
    const motifIds = [
      12,
      ...LEVEL_SPECS.filter((s) => s.kind === 'fun' && (s.pattern === 'motif' || s.pattern === 'pinata')).map((s) => s.id),
    ];
    expect(motifIds).toEqual(expect.arrayContaining([12, 13, 20, 34, 40, 44, 55, 58, 66, 79, 82, 93, 102, 104, 106, 112, 124]));
    const seeds = 20;
    for (const id of motifIds) {
      const level = getLevel(id)!;
      let wins = 0;
      for (let k = 0; k < seeds; k++) {
        if (playWithStrategy({ ...level, seed: (level.seed + k) >>> 0 }, greedyAct).won) wins++;
      }
      expect(wins / seeds, `L${id} (${level.name}) greedy win rate over ${seeds} seeds`).toBeGreaterThanOrEqual(0.95);
    }
  }, 120000);

  it('reveals at least one hidden niche color on MAX_TILT for every niche-shells level', () => {
    const nicheSpecs = LEVEL_SPECS.filter((s) => s.pattern === 'niche-shells');
    expect(nicheSpecs.map((s) => s.id)).toEqual([56, 64, 78, 86]);
    for (const spec of nicheSpecs) {
      const level = getLevel(spec.id)!;
      const grid = VoxelGrid.fromLevel(level);
      const flatVis = visibleColorMask(grid, 0x3f, 0);
      const tiltedVis = visibleColorMask(grid, 0x3f, MAX_TILT);
      const tiltOnly = tiltedVis & ~flatVis;
      expect(tiltOnly, `L${spec.id} (${spec.name}) must reveal a color only when tilted`).not.toBe(0);
    }
  });

  it('matches pinned voxel position+color hashes for all shipped levels', () => {
    const hashes = LEVELS.map((level) => `${level.id}:${hashLevel(level)}`);
    expect(hashes).toEqual([
      '1:71a161fcace6657d',
      '2:77a173b09f997a20',
      '3:c2d2c8bc0f6c08fa',
      '4:412b3edf5fb62913',
      '5:7ec7d7bd6eeab492',
      '6:4022bd1fe45d48f5',
      '7:bd72afc55d9b7137',
      '8:3e7c6ff175340575',
      '9:3f7fdb7d25702f1f',
      '10:921e7892b511f647',
      '11:542e811897e6e3f9',
      '12:b7c4d8b4c1a9babc',
      '13:f24dbc83224271a8',
      '14:8dfb2858fb67707c',
      '15:620e01160d16c6fd',
      '16:08c3829b8d3cf808',
      '17:b92abd82abf69fcb',
      '18:2682703d5cb6f991',
      '19:7dc1c4ab5d35f4d3',
      '20:a85cd22627add723',
      '21:c2298010e9e8c1f1',
      '22:e7bd6bb816112394',
      '23:e2e7ff0914d73894',
      '24:a249e19fd349f5b5',
      '25:f4a1ea8385154586',
      '26:411e7162a4c847e7',
      '27:e5281850610f0507',
      '28:32a87356eebc109a',
      '29:d5f39711455f2c1b',
      '30:a343a295234f31cf',
      '31:152c4b866fd2c02f',
      '32:e0b35b53339d94fe',
      '33:50d5544e5ec29476',
      '34:4c0289faa9148eda',
      '35:1cea8ee5a38362cf',
      '36:fcc8ee318b13c3cd',
      '37:2aa4e6e4f92f6af6',
      '38:4c4bdab6b0736475',
      '39:df21a0a40704ac16',
      '40:fdd9fe4fe3e2e37a',
      '41:fcf3b1f55df686af',
      '42:146b3bc78f453946',
      '43:3d0904c97bfd1be0',
      '44:415c952b6c0fe5b3',
      '45:a12bf30f7e2e4da1',
      '46:84af2867b543f3c0',
      '47:8a3c4da52e3f9c25',
      '48:7e1ce48416f03923',
      '49:89b406d40e19a669',
      '50:f8614a78f470086c',
      '51:a02b331ec8da2f53',
      '52:3ce435ab918cf77e',
      '53:3eff20957536d4f6',
      '54:ce3ed3c317e919ed',
      '55:95bcbf1d0b18e221',
      '56:ec8bb6df3034f69c',
      '57:343ed5cc28c8a5d8',
      '58:c20ec63c9175a9a1',
      '59:774d96d7e2a74264',
      '60:4627becd2fa605d3',
      '61:077b3bdb9d4baba2',
      '62:2c7758fc2a7b34e9',
      '63:829a5b2c0cbf5df8',
      '64:1a7cac1e3f55fbb7',
      '65:c62c5607fedb4270',
      '66:1e3aa8171f75b80f',
      '67:a8257d4737966911',
      '68:5421a740ff5e588e',
      '69:f5a7ec2b1f07e82e',
      '70:ccea4456b3a151a5',
      '71:6be5396120d4210a',
      '72:a29330f87ce95c0c',
      '73:27ee04787d340513',
      '74:4c0955ac5a2b5209',
      '75:3d57ca338d9bf7f3',
      '76:e5e8dbec4fad1c0b',
      '77:5cdff742a3ca8aeb',
      '78:7557dec7ba6694f1',
      '79:5898bf6dc3cd0ecd',
      '80:65dca9cc6928f789',
      '81:baf75d8547d3899d',
      '82:8b33a7f8af4f1e7b',
      '83:2f09a19510ee087d',
      '84:24c411976469599b',
      '85:986cd721418791fb',
      '86:87c3b595ca211a99',
      '87:7fb6fab123f4f823',
      '88:1ff2695877ab3563',
      '89:b100252a07533d34',
      '90:1ac72024c81048fc',
      '91:1f1c28b496499d28',
      '92:be36e31ef4bc4564',
      '93:928024c5225307ef',
      '94:7b0380fe26f4aac9',
      '95:b55a4129871f9490',
      '96:fd516f1af8c99d5f',
      '97:91ca60c43fd6236b',
      '98:cfcc260ee65f6bfe',
      '99:c71f8055ff2ff960',
      '100:d410f318d2d716c2',
      '101:ca4c128be9577073',
      '102:48d6ec43c5fdc8cc',
      '103:3c9485aaa858a085',
      '104:ff378d13df232958',
      '105:279de77825af19a7',
      '106:9cc752044cc5af30',
      '107:226222e680371450',
      '108:49eafb30c4b6fb1b',
      '109:ed34e5239a35d1f6',
      '110:93cf06f262325cc8',
      '111:11ac8f20508bde57',
      '112:1bf81b2bbe261f0c',
      '113:34fc469a8547005b',
      '114:0941564013d90cad',
      '115:d9930fea08cd0c85',
      '116:9cff8bb4dc34f674',
      '117:5a3b1d3096e9597d',
      '118:2ce8af1cdea9388f',
      '119:6d61d44c8d0faebc',
      '120:4d54240f2822e7f6',
      '121:346b2f9178d55d7b',
      '122:25b0fb4cec4e752f',
      '123:2c321effbde88a9c',
      '124:d7c23cf019966832',
      '125:04c38008193ae48e',
      '126:3e37d6ebb23c0975',
      '127:3910bca84b44bbb2',
      '128:18e2ee03a9e610c7',
      '129:53685140bbc2ad4a',
      '130:0183e74fd272cce8',
      '131:8d2c4114b4eab152',
      '132:6bad7e72bb1cdf7d',
      '133:25f17ce360a76cd0',
      '134:efbd87535db28aad',
      '135:f30d1f7b36c74347',
      '136:fc2937a46fe7d9f5',
      '137:a242a8300af31c49',
      '138:2ba8bf66bd1b3458',
      '139:b59aa57aadc38ca3',
      '140:bb7849bf6265e981',
      '141:9b0fb8f4d3b17531',
      '142:0cdbfb997c45a167',
      '143:f026ec74328858c3',
      '144:fc8aea7a6e8f3e29',
      '145:018678749880668b',
      '146:ee0392c46a88d8b4',
      '147:80a2339bdec04116',
      '148:63563d1a8aadbabf',
      '149:050beb11d77c4b1a',
      '150:1cf4a4274f490187',
    ]);
  });

  it('caches lazy level lookups via getLevel and LEVELS', () => {
    const a = getLevel(1);
    const b = getLevel(1);
    expect(a).toBeDefined();
    expect(a).toBe(b);
    expect(LEVELS[0]).toBe(a);
    expect(getLevel(0)).toBeUndefined();
    expect(getLevel(LEVEL_COUNT + 1)).toBeUndefined();
  });

  it('keeps buried colors unexposed on puzzle levels and all colors exposed on fun/bonus levels', () => {
    for (const spec of LEVEL_SPECS) {
      const level = getLevel(spec.id)!;
      const grid = VoxelGrid.fromLevel(level);
      const exposed = exposedColorMask(grid);
      const colors = new Set(level.voxels.map((v) => v.color));
      const buried = [...colors].filter((c) => (exposed & (1 << c)) === 0);
      if (spec.kind === 'puzzle') {
        expect(buried.length, `L${level.id} ${level.name} (puzzle)`).toBeGreaterThanOrEqual(2);
      } else if (spec.pattern === 'pinata') {
        expect(buried.length, `L${level.id} ${level.name} (pinata)`).toBe(1);
      } else {
        expect(buried.length, `L${level.id} ${level.name} (${spec.kind})`).toBe(0);
      }
    }
  });
});

describe('checkLevel', () => {
  it('rejects a dome open only at the bottom (9x9x9, interior x,z in 1..7 and y<8 empty)', () => {
    const voxels: Voxel[] = [];
    for (let y = 0; y < 9; y++) {
      for (let z = 0; z < 9; z++) {
        for (let x = 0; x < 9; x++) {
          const insideHollow = x >= 1 && x <= 7 && z >= 1 && z <= 7 && y < 8;
          if (insideHollow) continue;
          voxels.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
        }
      }
    }
    const dome: Level = {
      format: 1,
      id: 1,
      name: 'Kuppel',
      size: { x: 9, y: 9, z: 9 },
      voxels,
      seed: 1,
    };

    const res = checkLevel(dome);
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
    expect(res.unreachable.length).toBeGreaterThan(0);
    // Ceiling cube directly above hollow must be unreachable, outer corner must not be.
    expect(res.unreachable).toContainEqual({ x: 4, y: 8, z: 4, color: (16 % 3) as ColorId });
    expect(res.unreachable).not.toContainEqual({ x: 0, y: 0, z: 0, color: 0 });
  });

  it('rejects a closed hollow sphere', () => {
    const size = { x: 9, y: 9, z: 9 };
    const cx = 4.5;
    const voxels: Voxel[] = [];
    for (let y = 0; y < 9; y++) {
      for (let z = 0; z < 9; z++) {
        for (let x = 0; x < 9; x++) {
          const r = Math.hypot(x + 0.5 - cx, y + 0.5 - cx, z + 0.5 - cx);
          // Shell between radius 2 and 4.5 leaves a closed hollow core.
          if (r <= 4.5 && r >= 2) {
            voxels.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
          }
        }
      }
    }
    const hollowSphere: Level = {
      format: 1,
      id: 1,
      name: 'Hohlkugel',
      size,
      voxels,
      seed: 2,
    };

    const res = checkLevel(hollowSphere);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('cavity'))).toBe(true);
    expect(res.unreachable.length).toBeGreaterThan(0);
  });

  it('accepts an arch that is open to the side air', () => {
    // 5x4x5 bridge: pillars at x=0 and x=4, roof at y=3, open along z (side air).
    const voxels: Voxel[] = [];
    for (let y = 0; y < 4; y++) {
      for (let z = 0; z < 5; z++) {
        for (let x = 0; x < 5; x++) {
          if (x === 0 || x === 4 || y === 3) {
            voxels.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
          }
        }
      }
    }
    const arch: Level = {
      format: 1,
      id: 1,
      name: 'Bogen',
      size: { x: 5, y: 4, z: 5 },
      voxels,
      seed: 3,
    };

    expect(checkLevel(arch)).toEqual({ ok: true, errors: [], unreachable: [] });
  });

  it('rejects format errors without throwing', () => {
    const invalid: Level = {
      format: 1,
      id: 0,
      name: 'Kaputt',
      size: { x: MAX_SIZE + 1, y: 2, z: 2 },
      voxels: [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 1, y: 0, z: 0, color: 1 },
      ],
      seed: -1,
    };

    const res = checkLevel(invalid);
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(4);
    expect(res.unreachable).toEqual([]);
  });

  it('rejects fewer than MIN_COLORS', () => {
    const level: Level = {
      format: 1,
      id: 1,
      name: 'ZweiFarben',
      size: { x: 2, y: 2, z: 2 },
      voxels: [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 1, y: 0, z: 0, color: 1 },
      ],
      seed: 1,
    };
    const res = checkLevel(level);
    expect(res.ok).toBe(false);
    expect(res.errors.join('\n')).toMatch(new RegExp(`${MIN_COLORS}..${MAX_COLORS}`));
  });
});
