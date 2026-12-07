// Shared test helpers. Import this module FIRST in every test file: it loads the dummy env
// (./setup.js) before any app module reads src/config.ts.
import './setup.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';

export const G = 'guild1';
export const H = 3_600_000;
export const D = 24 * H;

const tempDirs: string[] = [];
process.on('exit', () => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** A fresh temp directory, removed when the test process exits. */
export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

interface Check {
  name: string;
  cond: boolean;
  detail: string;
}

const groups = new Map<string, Check[]>();
let currentGroup = 'general';

/** Start a new group of checks (becomes a nested `describe`). */
export function section(name: string): void {
  currentGroup = name;
}

/**
 * Record one named check. The condition is evaluated eagerly by the caller while the file's
 * fixtures are built; `runChecks` then turns every recorded check into a `node:test` test whose
 * body is a single assertion (message = `detail`, falling back to the name).
 */
export function check(name: string, cond: boolean, detail = ''): void {
  let list = groups.get(currentGroup);
  if (!list) groups.set(currentGroup, (list = []));
  list.push({ name, cond, detail });
}

/** Register every recorded check as `describe(area) > describe(section) > test(name)`. Call once, last. */
export function runChecks(area: string): void {
  describe(area, () => {
    for (const [group, list] of groups) {
      describe(group, () => {
        for (const c of list) {
          test(c.name, () => {
            assert.ok(c.cond, c.detail ? `${c.name} — ${c.detail}` : c.name);
          });
        }
      });
    }
  });
}
