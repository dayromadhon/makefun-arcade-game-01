// STARFORGE hand-in program — make.fun "best arcade game" bounty.
// Node 22+, standard library only. It stages the entry for the grader:
//
//   1. copies game/ and screenshots/ from this repository into the output dir
//   2. writes output/dossier.json with buildDossier from vendor/makefun-game.ts
//
// The output dir is $MAKEFUN_OUTPUT_DIR when set (local runs), otherwise
// /output (the grader's container). Run it from this repository root:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDossier,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  DossierError,
  GAME_PATH_MAX_BYTES,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';

const REPO_ROOT = fileURLToPath(new URL('.', import.meta.url));
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's own limits (kit reference/gate.json). Only text_max_bytes shapes
// the dossier text; the rest mirror limits the scorer would refuse on, so a
// local run fails here first instead of on the grader: at most 4 screenshots
// of 256 KiB each, at most 993 entries / 48 MiB under game/, and no game path
// over 1000 bytes.
const CAPS: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

const fmt = (value: number): string => value.toLocaleString('en-US');

stageEntry();
try {
  const dossier = buildDossier(OUTPUT_DIR, CAPS);
  writeFileSync(join(OUTPUT_DIR, 'dossier.json'), dossier);
  console.log(
    `STARFORGE entry staged in ${OUTPUT_DIR}: dossier.json (${fmt(Buffer.byteLength(dossier))} bytes)`,
  );
} catch (error) {
  if (!(error instanceof DossierError)) throw error;
  // buildDossier bails at the first refusal it meets. Print all of them so a
  // local run shows everything that needs fixing, then fail the run.
  console.error(refusalSummary(OUTPUT_DIR, error));
  process.exitCode = 1;
}

/** Copy game/ and screenshots/ beside this file into the output directory. */
function stageEntry(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  cpSync(join(REPO_ROOT, 'game'), join(OUTPUT_DIR, 'game'), { recursive: true });
  mkdirSync(join(OUTPUT_DIR, 'screenshots'), { recursive: true });
  if (existsSync(join(REPO_ROOT, 'screenshots'))) {
    cpSync(join(REPO_ROOT, 'screenshots'), join(OUTPUT_DIR, 'screenshots'), {
      recursive: true,
    });
  }
}

// ---- refusal reporting (diagnostics only; the grader re-runs buildDossier) ----

function isDir(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Every refusal buildDossier would raise for the staged entry, one line each. */
function collectRefusals(dir: string): string[] {
  const problems: string[] = [];
  const gameDir = join(dir, 'game');
  const shotsDir = join(dir, 'screenshots');

  // --- game/ tree -------------------------------------------------------
  if (!isDir(gameDir)) {
    problems.push(
      'dossier: game/ is missing or not a directory (it holds the static files, index.html at its root)',
    );
  } else {
    const files: { rel: string; bytes: number }[] = [];
    const dirs: string[] = [];
    const overlong: string[] = [];
    const perTop = new Map<string, number>();
    let entries = 0;

    const walk = (rel: string): void => {
      let listing;
      try {
        listing = readdirSync(rel === '' ? gameDir : join(gameDir, rel), {
          withFileTypes: true,
        });
      } catch {
        problems.push(`dossier: game/${rel === '' ? '' : `${rel}/`} cannot be read`);
        return;
      }
      for (const entry of listing) {
        const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
        if (Buffer.byteLength(relPath) > CAPS.game_path_max_bytes) {
          overlong.push(
            `dossier cap: game/${relPath} is a path of ${fmt(Buffer.byteLength(relPath))} bytes (max ${fmt(CAPS.game_path_max_bytes)})`,
          );
        }
        entries++;
        const top = relPath.split('/')[0]!;
        if (rel !== '') perTop.set(top, (perTop.get(top) ?? 0) + 1);
        const stat = lstatSync(join(gameDir, relPath));
        if (stat.isDirectory()) {
          dirs.push(relPath);
          walk(relPath);
        } else if (stat.isFile()) {
          files.push({ rel: relPath, bytes: stat.size });
        } else {
          problems.push(
            `dossier: game/${relPath} is a symbolic link or special file (game/ holds plain files and directories only)`,
          );
        }
      }
    };
    walk('');

    problems.push(...overlong.slice(0, 5));
    if (overlong.length > 5) {
      problems.push(
        `dossier cap: ... and ${fmt(overlong.length - 5)} more paths under game/ over ${fmt(CAPS.game_path_max_bytes)} bytes`,
      );
    }
    if (entries > CAPS.game_max_files) {
      const busiest = [...perTop.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([top, count]) => `game/${top}/ (${fmt(count)})`);
      problems.push(
        `dossier cap: game/ has ${fmt(entries)} files and directories (max ${fmt(CAPS.game_max_files)})${busiest.length > 0 ? `; the most in ${busiest.join(', ')}` : ''}`,
      );
    }
    const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0);
    if (totalBytes > CAPS.game_max_bytes) {
      const largest = [...files]
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, 3)
        .map((file) => `game/${file.rel} (${fmt(file.bytes)} bytes)`);
      problems.push(
        `dossier cap: game/'s files come to ${fmt(totalBytes)} bytes (max ${fmt(CAPS.game_max_bytes)}); the largest: ${largest.join(', ')}`,
      );
    }
    const index = files.find((file) => file.rel === 'index.html');
    if (dirs.includes('index.html')) {
      problems.push('dossier: game/index.html is a directory, not the page');
    } else if (index === undefined) {
      problems.push(
        "dossier: game/index.html is missing (the page a browser opens, at game/'s root)",
      );
    } else if (index.bytes > INDEX_HTML_MAX_BYTES) {
      problems.push(
        `dossier cap: game/index.html is ${fmt(index.bytes)} bytes (max ${fmt(INDEX_HTML_MAX_BYTES)})`,
      );
    }
  }

  // --- screenshots/ -----------------------------------------------------
  const maxShots = Math.min(CAPS.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(
    CAPS.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES,
    DOSSIER_MAX_BYTES,
  );
  if (!isDir(shotsDir)) {
    problems.push(
      'dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)',
    );
  } else {
    let names: string[];
    try {
      names = readdirSync(shotsDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
        .map((entry) => entry.name)
        .sort();
    } catch {
      problems.push('dossier: screenshots/ cannot be read');
      names = [];
    }
    if (names.length === 0) {
      problems.push('dossier: screenshots/ holds no image (the first by name is the cover)');
    }
    if (names.length > maxShots) {
      problems.push(
        `dossier cap: screenshots/ has ${fmt(names.length)} files (max ${fmt(maxShots)}): ${names.join(', ')}`,
      );
    }
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of names) {
      const path = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) {
        problems.push(
          `dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`,
        );
      }
      if (lstatSync(path).size > maxShotBytes) {
        problems.push(
          `dossier cap: screenshots/${name} is ${fmt(lstatSync(path).size)} bytes (max ${fmt(maxShotBytes)})`,
        );
      }
      const head = Buffer.alloc(8);
      const fd = openSync(path, 'r');
      try {
        readSync(fd, head, 0, 8, 0);
      } finally {
        closeSync(fd);
      }
      const isPng = head.equals(pngMagic);
      const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
      if (!isPng && !isJpeg) {
        problems.push(
          `dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images: keep a file such as shots.json beside it)`,
        );
      }
    }
  }
  return problems;
}

/** What main.ts prints on stderr when buildDossier refuses the entry. */
function refusalSummary(dir: string, error: Error): string {
  let found: string[] = [];
  try {
    found = collectRefusals(dir);
  } catch {
    // A file that vanished mid-walk: buildDossier's own words below still
    // name what it refused.
  }
  if (found.length === 0) return `main.ts: no dossier.json written: ${error.message}`;
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${found.length === 1 ? '1 reason' : `${found.length} reasons`}):`,
    ...found.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${error.message})`,
  ].join('\n');
}
