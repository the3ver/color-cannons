// Atomically updates the app version across all tracked version files from a single command.
// Usage: node scripts/bump-version.mjs <patch|minor|major|x.y.z>
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

/** Parses "major.minor.patch" into numeric parts; throws on invalid input. */
export function parseSemver(version) {
  const m = SEMVER_RE.exec(version);
  if (!m) throw new Error(`invalid semver "${version}" (expected major.minor.patch)`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Monotonic Android versionCode: major*10000 + minor*100 + patch (0.4.55 -> 455). */
export function computeVersionCode(version) {
  const [major, minor, patch] = parseSemver(version);
  return major * 10000 + minor * 100 + patch;
}

/** Resolves "patch" | "minor" | "major" | "x.y.z" against `current`. */
export function resolveNextVersion(current, arg) {
  const [major, minor, patch] = parseSemver(current);
  if (arg === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (arg === 'minor') return `${major}.${minor + 1}.0`;
  if (arg === 'major') return `${major + 1}.0.0`;
  parseSemver(arg);
  return arg;
}

function replaceOnce(text, re, replacement, label) {
  const globalRe = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  const matches = [...text.matchAll(globalRe)];
  if (matches.length !== 1) throw new Error(`expected 1 match for ${label}, found ${matches.length}`);
  return text.replace(re, replacement);
}

/** Computes all file updates in memory (validating every match before writing any file). */
export function bumpVersionInDir(rootDir, arg) {
  const pkgPath = join(rootDir, 'package.json');
  const lockPath = join(rootDir, 'package-lock.json');
  const htmlPath = join(rootDir, 'index.html');
  const gradlePath = join(rootDir, 'android/app/build.gradle');

  const pkgText = readFileSync(pkgPath, 'utf8');
  const current = JSON.parse(pkgText).version;
  const next = resolveNextVersion(current, arg);
  const code = computeVersionCode(next);

  const updates = [];

  // 1. package.json
  const nextPkg = replaceOnce(
    pkgText,
    /^(\s*"version"\s*:\s*)"[^"]+"/m,
    `$1"${next}"`,
    'package.json version',
  );
  if (JSON.parse(nextPkg).version !== next) throw new Error('package.json version verification failed');
  updates.push([pkgPath, nextPkg]);

  // 2. package-lock.json (root "version" and packages[""].version)
  if (existsSync(lockPath)) {
    const lockText = readFileSync(lockPath, 'utf8');
    let nextLock = replaceOnce(
      lockText,
      /^(\{\r?\n\s*"name"\s*:\s*"[^"]+",\r?\n\s*"version"\s*:\s*)"[^"]+"/m,
      `$1"${next}"`,
      'package-lock.json root version',
    );
    nextLock = replaceOnce(
      nextLock,
      /("":\s*\{\r?\n\s*"name"\s*:\s*"[^"]+",\r?\n\s*"version"\s*:\s*)"[^"]+"/,
      `$1"${next}"`,
      'package-lock.json packages[""].version',
    );
    const parsedLock = JSON.parse(nextLock);
    if (parsedLock.version !== next || parsedLock.packages?.['']?.version !== next) {
      throw new Error('package-lock.json version verification failed');
    }
    updates.push([lockPath, nextLock]);
  }

  // 3. index.html (<meta name="app-version" content="..." />)
  const htmlText = readFileSync(htmlPath, 'utf8');
  const nextHtml = replaceOnce(
    htmlText,
    /(<meta\s+name="app-version"\s+content=")[^"]+(")/,
    `$1${next}$2`,
    'index.html meta app-version',
  );
  updates.push([htmlPath, nextHtml]);

  // 4. android/app/build.gradle (versionCode + versionName)
  if (existsSync(gradlePath)) {
    let gradleText = readFileSync(gradlePath, 'utf8');
    gradleText = replaceOnce(
      gradleText,
      /^(\s*versionCode\s+)\d+/m,
      `$1${code}`,
      'android/app/build.gradle versionCode',
    );
    gradleText = replaceOnce(
      gradleText,
      /^(\s*versionName\s+)"[^"]+"/m,
      `$1"${next}"`,
      'android/app/build.gradle versionName',
    );
    gradleText = gradleText.replace(
      /(\(\d+\.\d+\.\d+\s*->\s*)\d+(\))/,
      `(${next} -> ${code})`,
    );
    updates.push([gradlePath, gradleText]);
  }

  // All validations succeeded: write atomically in sequence.
  for (const [path, content] of updates) {
    writeFileSync(path, content, 'utf8');
  }

  return { previous: current, version: next, versionCode: code, files: updates.map(([p]) => p) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = process.argv[2];
  if (!arg || arg === '-h' || arg === '--help') {
    console.error('Usage: node scripts/bump-version.mjs <patch|minor|major|x.y.z>');
    process.exit(1);
  }
  const res = bumpVersionInDir(process.cwd(), arg);
  console.log(`version ${res.previous} -> ${res.version} (versionCode ${res.versionCode}, ${res.files.length} files)`);
}
