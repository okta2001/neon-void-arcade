// NEON VOID — hand-in program for the make.fun arcade bounty (Node 22, stdlib only).
//
// What it does: copies this folder's game/ and screenshots/ into the grader's output
// directory, then asks the vendored make.fun library to build dossier.json, the summary
// the AI judge reads. Before that it runs its own pre-flight: the game must exist, the
// screenshots must exist and each fit the 256 KiB cap, and no path under game/ may be
// a symlink. If any pre-flight fails it says so plainly and exits 1 without writing
// a dossier, so a broken entry never gets submitted by accident.
//
// Run it locally the same way the grader does:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const MAX_SHOT_BYTES = 262144;

function fail(message: string): never {
  console.error(`main.ts: refusing to build a dossier: ${message}`);
  process.exit(1);
}

// ---- pre-flight: our own guard, before the library ever sees the entry -----
const gameDir = join(here, 'game');
if (!existsSync(join(gameDir, 'index.html'))) fail('game/index.html is missing');
const shotsDir = join(here, 'screenshots');
if (!existsSync(shotsDir)) fail('screenshots/ is missing — capture the shots first');
const shots = readdirSync(shotsDir)
  .filter((n) => !n.startsWith('.'))
  .sort();
if (shots.length === 0) fail('screenshots/ holds no image');
if (shots.length > 4) fail(`screenshots/ holds ${shots.length} images (max 4)`);
for (const name of shots) {
  const st = lstatSync(join(shotsDir, name));
  if (!st.isFile()) fail(`screenshots/${name} is not a plain file`);
  if (st.size > MAX_SHOT_BYTES) fail(`screenshots/${name} is ${st.size} bytes (max ${MAX_SHOT_BYTES})`);
}
const walk = (dir: string): string[] => {
  const found: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isSymbolicLink()) fail(`${p} is a symlink; game/ holds plain files only`);
    if (e.isDirectory()) found.push(...walk(p));
    else if (e.isFile()) {
      // A zero-byte file is a build that never landed; refuse it here with a
      // name, instead of letting the dossier silently carry an empty asset.
      if (lstatSync(p).size === 0) fail(`${p} is empty`);
      found.push(p);
    }
  }
  return found;
};
const gameFiles = walk(gameDir);
const gameBytes = gameFiles.reduce((sum, f) => sum + lstatSync(f).size, 0);
if (gameFiles.length === 0) fail('game/ holds no files');
console.error(`main.ts: pre-flight ok (${gameFiles.length} game files, ${gameBytes} bytes; ${shots.length} screenshots)`);

mkdirSync(out, { recursive: true });
cpSync(gameDir, join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
cpSync(shotsDir, join(out, 'screenshots'), { recursive: true });

// The scorer's own caps (reference/gate.json): only text_max_bytes shapes the bytes;
// the others refuse an entry the scorer would refuse.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};
try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(`main.ts: no dossier.json written: buildDossier refused the entry: ${err.message}`);
  process.exitCode = 1;
}
console.error(`main.ts: dossier written (${shots.length} screenshots: ${shots.join(', ')})`);
