import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const TEST_FILE_RE = /^tests\/.*\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const TEST_CALL_RE =
  /(?:^|[^\w$.])(?:it|test)(?:\.(?:skip|only|todo|concurrent|sequential))?\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\\r\n])+)\1/gm;

export interface DeletedTest {
  file: string;
  title: string;
}

/** Extracts `it(...)` / `test(...)` string-literal titles from test source code. */
export function extractTestTitles(source: string): string[] {
  const titles: string[] = [];
  for (const match of source.matchAll(TEST_CALL_RE)) {
    if (match[2] !== undefined) titles.push(match[2]);
  }
  return titles;
}

/**
 * Returns `{ file, title }` entries for every test title present in `baseFiles`
 * that no longer appears (with at least the same multiplicity) across `headFiles`.
 */
export function findDeletedTests(baseFiles: Map<string, string>, headFiles: Map<string, string>): DeletedTest[] {
  const headCounts = new Map<string, number>();
  for (const content of headFiles.values()) {
    for (const title of extractTestTitles(content)) {
      headCounts.set(title, (headCounts.get(title) ?? 0) + 1);
    }
  }

  const deleted: DeletedTest[] = [];
  for (const [file, content] of baseFiles.entries()) {
    for (const title of extractTestTitles(content)) {
      const remaining = headCounts.get(title) ?? 0;
      if (remaining > 0) {
        headCounts.set(title, remaining - 1);
      } else {
        deleted.push({ file, title });
      }
    }
  }
  return deleted;
}

function git(args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function readGitFile(ref: string, file: string): string | null {
  try {
    return execFileSync('git', ['show', `${ref}:${file}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return null;
  }
}

export function checkDeletedTests(baseRef = 'origin/main', headRef = 'HEAD'): DeletedTest[] {
  const mergeBase = git(['merge-base', baseRef, headRef]);
  const changedRaw = git(['diff', '--name-only', `${mergeBase}..${headRef}`, '--', 'tests/']);
  const changedFiles = changedRaw ? changedRaw.split('\n').filter((f) => TEST_FILE_RE.test(f)) : [];

  const baseFiles = new Map<string, string>();
  const headFiles = new Map<string, string>();
  for (const file of changedFiles) {
    const baseContent = readGitFile(mergeBase, file);
    if (baseContent !== null) baseFiles.set(file, baseContent);
    const headContent = readGitFile(headRef, file);
    if (headContent !== null) headFiles.set(file, headContent);
  }

  return findDeletedTests(baseFiles, headFiles);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const baseRef =
    process.argv[2] || (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : 'origin/main');
  const headRef = process.argv[3] || 'HEAD';
  const deleted = checkDeletedTests(baseRef, headRef);
  if (deleted.length > 0) {
    console.error(`Deleted test(s) detected against ${baseRef}..${headRef}:`);
    for (const { file, title } of deleted) {
      console.error(`  - ${file}: ${title}`);
    }
    console.error(
      'If intentional, add the PR label "tests-removed" and explain why in the PR body ("Tests entfernt: ...").',
    );
    process.exit(1);
  }
  console.log(`check-deleted-tests: ok (${baseRef}..${headRef})`);
}
