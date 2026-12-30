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
import { BONUS_DEMO_SPEC } from '../src/levels/bonus-demo';
import { getLevel, LEVEL_SPECS, LEVELS } from '../src/levels/index';
import { type PartShape, PART_SHAPES } from '../src/levels/shapes/index';
import { SPECIAL_LEVEL_SPECS } from '../src/levels/special';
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
    const shapes = new Set<ShapeKind>([...LEVEL_SPECS, ...SPECIAL_LEVEL_SPECS.map((s) => s.levelSpec)].map((s) => s.shape));
    const unused = (Object.keys(PART_SHAPES) as PartShape[]).filter((s) => !shapes.has(s));
    expect(unused, 'catalog shapes without a level').toEqual([]);
    const patterns = new Set<PatternKind>([...LEVEL_SPECS, BONUS_DEMO_SPEC].map((s) => s.pattern));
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
    expect(motifIds).toEqual(expect.arrayContaining([12, 13, 20, 23, 34, 44, 55, 66, 79, 93, 102, 104, 106, 124]));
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
    expect(nicheSpecs.map((s) => s.id)).toEqual([56, 64, 65, 69]);
    for (const spec of nicheSpecs) {
      const level = getLevel(spec.id)!;
      const grid = VoxelGrid.fromLevel(level);
      const flatVis = visibleColorMask(grid, 0x3f, 0);
      const tiltedVis = visibleColorMask(grid, 0x3f, MAX_TILT);
      const tiltOnly = tiltedVis & ~flatVis;
      expect(tiltOnly, `L${spec.id} (${spec.name}) must reveal a color only when tilted`).not.toBe(0);
    }
  });

  describe('matches pinned voxel position+color hashes', () => {
    const PINNED_LEVEL_HASHES: readonly string[] = [
      '1:e2a5e33aa5e4af9b',
      '2:f7969781485aaa07',
      '3:90b420aa95062369',
      '4:ad8c6667e0a9ec45',
      '5:c0af829d6be29c9d',
      '6:9cc8b5cb5f2b92b1',
      '7:42c7a66f3236d016',
      '8:e4f23cf8f76f8523',
      '9:fe507abc51b9a328',
      '10:719122aa46ab55dd',
      '11:c964208f0af0bd16',
      '12:e1e4ea4824ac3344',
      '13:41015b81600ece4d',
      '14:83295c20f84c5299',
      '15:87b04e1fc5586645',
      '16:cdf2e6734e1067f8',
      '17:5f66d9afb2c3d77f',
      '18:1aab87cfc9eb3ca0',
      '19:df6fff9ffb6127d9',
      '20:a85cd22627add723',
      '21:95e8c5ff6bac222d',
      '22:8600d61ffc41303b',
      '23:a8cdbc3295d23e8b',
      '24:802289c0ce00fc8c',
      '25:e62c15db9750cc11',
      '26:4d42157d6931914c',
      '27:618ac4c4a2a6466a',
      '28:1afd8f4321af41da',
      '29:0bb6a9e2e4ccb903',
      '30:e3d1199877219955',
      '31:152c4b866fd2c02f',
      '32:7802600f0991211f',
      '33:c50739559868612f',
      '34:4c0289faa9148eda',
      '35:56e18ea0eec6a016',
      '36:fcc8ee318b13c3cd',
      '37:0a70de9e06fe3836',
      '38:cb5c3afbba94d3e4',
      '39:750b8dd17e9ca222',
      '40:f33f6da393436491',
      '41:73ce35e20c180b1b',
      '42:146b3bc78f453946',
      '43:b9c298094e3d840f',
      '44:a3a9b74fdaf17daf',
      '45:883f47b206ea0711',
      '46:84af2867b543f3c0',
      '47:13eee8d17d686c1e',
      '48:a4fb518d5db9f098',
      '49:e6da9003e2606dc8',
      '50:7f406a09ec874f5d',
      '51:4dd4e65d856ffd37',
      '52:d8a8ce8bde176e0c',
      '53:5a0a75dde80d93b5',
      '54:ce3ed3c317e919ed',
      '55:95bcbf1d0b18e221',
      '56:6ba94bd0ea061fe2',
      '57:eef4a5ef25b712eb',
      '58:8dad70feb4158733',
      '59:fe8f51b01ee61c23',
      '60:05b8b039adad4876',
      '61:f0bcff50558e11d2',
      '62:4a933cc197688c23',
      '63:0ed649916081a459',
      '64:1a7cac1e3f55fbb7',
      '65:38f69efb4d3c4062',
      '66:551e2958676cff67',
      '67:92d4af19f7d16d0c',
      '68:a7845d53d0766090',
      '69:bb78bacf16561962',
      '70:ef7ab620fe221f11',
      '71:07d671a8ac0dcf02',
      '72:37949bd66ce006dc',
      '73:f22de312dabc33c6',
      '74:a39d922620ebac8c',
      '75:0e7bedc4eaaf68c7',
      '76:7e0ffb21b6e192d0',
      '77:2f43dee1e77f5681',
      '78:b33a19d38a30bd19',
      '79:5898bf6dc3cd0ecd',
      '80:51097af26f38246a',
      '81:ac0aa6695d3c9060',
      '82:317148a25196dc17',
      '83:79f514c0a7acc753',
      '84:24c411976469599b',
      '85:38c2b61d204a2fad',
      '86:1aa1f25d06dbd178',
      '87:c69849d2b5b2f583',
      '88:983d94162819e0c2',
      '89:c95d45781c9596f9',
      '90:2cd44ee881b3f49b',
      '91:0b23f914902d2aeb',
      '92:76a0c839581fca77',
      '93:f02e69df852611fe',
      '94:c72adc80e80d7471',
      '95:a4e2cfcee5ff9002',
      '96:b698e7410e7de97d',
      '97:0390dadd3e5e22e0',
      '98:7ac3be041eb5665e',
      '99:f385406b4e43b282',
      '100:22b770d1c9903718',
      '101:e39b0030a4c2e4b3',
      '102:48d6ec43c5fdc8cc',
      '103:d749450c697088ad',
      '104:ff378d13df232958',
      '105:42c6870c1ba577ed',
      '106:9cc752044cc5af30',
      '107:94d590bef950f17e',
      '108:fb510d4e141a0b3b',
      '109:7c0e5c02232e3ead',
      '110:b6cfc38e3f9aea98',
      '111:dc9b060c9aaaacdc',
      '112:807e9cd83548b72a',
      '113:34fc469a8547005b',
      '114:bf03f9212dc31735',
      '115:949910dafa96a8e3',
      '116:849ad942a32786c1',
      '117:0f2589400ceb4016',
      '118:1edff8e122b61783',
      '119:3ab6e7cb68ff98a0',
      '120:a785b1ac77c4f766',
      '121:effeb8e8e7f0a2a8',
      '122:32285d771201bd37',
      '123:8199cd25368cf84b',
      '124:465230686f83e937',
      '125:cf2e0fc4a36deb96',
      '126:64e57c9a0eae7a5a',
      '127:3910bca84b44bbb2',
      '128:0dee7176239fbf26',
      '129:53685140bbc2ad4a',
      '130:5bd8baba16a973c6',
      '131:8d2c4114b4eab152',
      '132:39ab5d9c7385fd38',
      '133:64b0daf044b20e3f',
      '134:b2b39444d6ef18fa',
      '135:a04656066fe397d4',
      '136:90e14311452ee66f',
      '137:5c8d75c8af03dd19',
      '138:f1b1ef7f33e504df',
      '139:ba08e41f1b3a4e2f',
      '140:ad943f3dc4c063aa',
      '141:31305e022d70f53a',
      '142:576fd24c2ef15b25',
      '143:2419c8bdaca7a8d9',
      '144:8c3513ec1035334d',
      '145:ad80f6575ab8ce99',
      '146:aa5f4a1ad6cc3a77',
      '147:742abc24fd7bd245',
      '148:96d67cca0d8b018b',
      '149:0e6c98f5628a388d',
      '150:b06d5b6d63c0ea6f',
    ];

    for (const world of WORLDS) {
      it(`world ${world.id} (${world.start}..${world.end})`, () => {
        const hashes: string[] = [];
        for (let id = world.start; id <= world.end; id++) {
          hashes.push(`${id}:${hashLevel(getLevel(id)!)}`);
        }
        expect(hashes).toEqual(PINNED_LEVEL_HASHES.slice(world.start - 1, world.end));
      });
    }

    it('matches pinned voxel position+color hashes for all shipped levels', () => {
      const expectedIds = Array.from({ length: LEVEL_COUNT }, (_, i) => i + 1);
      expect(PINNED_LEVEL_HASHES).toHaveLength(LEVEL_COUNT);
      expect(PINNED_LEVEL_HASHES.map((entry) => Number(entry.split(':')[0]))).toEqual(expectedIds);
      const coveredIds: number[] = [];
      for (const world of WORLDS) {
        for (let id = world.start; id <= world.end; id++) {
          coveredIds.push(id);
        }
      }
      expect(coveredIds).toEqual(expectedIds);
    });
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
