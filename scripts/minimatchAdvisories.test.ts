import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Guards the lockfile against the minimatch security advisories Dependabot raised (bead ah-dptzu).
 *
 * No patched minimatch 10 exists: each advisory is fixed only in an 11.0.x release. The latest
 * workbox-build, mocha and archiver still reach minimatch 10 through glob 11, glob 13 and readdir-glob 3,
 * so the fix is an override in package.json (`pnpm.overrides`). Without this test, dropping one of
 * those overrides would bring a vulnerable version back with nothing to say so but a new alert.
 *
 * The glob and readdir-glob overrides can go once workbox-build, mocha and archiver depend on glob 14+
 * or minimatch 11 themselves; remove one and run this test to see whether it still holds.
 */

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");

type Version = [number, number, number];

/** One advisory: the inclusive lower bound and exclusive upper bound of the vulnerable range. */
const ADVISORIES: { id: string; from: Version; below: Version }[] = [
  { id: "GHSA-g3hv-75wg-m249 (Dependabot #80)", from: [7, 0, 0], below: [11, 0, 1] },
  { id: "GHSA-c859-jr93-m5j4 (Dependabot #88)", from: [7, 4, 0], below: [11, 0, 8] },
  { id: "GHSA-3924-r96c-gp9w (Dependabot #92)", from: [11, 0, 6], below: [11, 0, 10] }
];

function compare(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** Every minimatch version the lockfile resolves, once each (it is keyed under `packages:` and `snapshots:`). */
function lockedMinimatchVersions(lock: string): Version[] {
  const keys = new Set([...lock.matchAll(/^ {2}minimatch@(\d+\.\d+\.\d+):$/gm)].map((m) => m[1]));
  return [...keys].map((key) => key.split(".").map(Number) as Version);
}

describe("minimatch in pnpm-lock.yaml", () => {
  const versions = lockedMinimatchVersions(readFileSync(join(REPO, "pnpm-lock.yaml"), "utf8"));

  it("is read from the lockfile", () => {
    expect(versions.length).toBeGreaterThan(0);
  });

  it.each(ADVISORIES)("has no version vulnerable to $id", ({ from, below }) => {
    const vulnerable = versions
      .filter((v) => compare(v, from) >= 0 && compare(v, below) < 0)
      .map((v) => v.join("."));
    expect(vulnerable).toEqual([]);
  });
});
