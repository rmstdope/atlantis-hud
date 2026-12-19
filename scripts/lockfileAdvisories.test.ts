import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Guards the lockfile against security advisories Dependabot raised on packages we only reach through
 * others, each held at a patched version by an override in package.json (`pnpm.overrides`). Without this
 * test, dropping one of those overrides would bring a vulnerable version back with nothing to say so but
 * a new alert. To see whether an override is still needed, remove it, install, and run this test.
 *
 * minimatch (bead ah-dptzu): no patched minimatch 10 exists, each advisory is fixed only in an 11.0.x
 * release. The latest workbox-build, mocha and archiver still reach minimatch 10 through glob 11, glob 13
 * and readdir-glob 3. The glob and readdir-glob overrides can go once those depend on glob 14+ or
 * minimatch 11 themselves.
 *
 * css-what (bead ah-c7z6e): fixed only in 8.1.0. The latest webdriverio still reaches css-what 6 through
 * cheerio 1.2, cheerio-select 2 and css-select 5. The override can go once cheerio reaches css-what 8.1
 * itself.
 */

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");

type Version = [number, number, number];

/** One advisory: the inclusive lower bound and exclusive upper bound of the vulnerable range. */
const ADVISORIES: { name: string; id: string; from: Version; below: Version }[] = [
  { name: "minimatch", id: "GHSA-g3hv-75wg-m249 (Dependabot #80)", from: [7, 0, 0], below: [11, 0, 1] },
  { name: "minimatch", id: "GHSA-c859-jr93-m5j4 (Dependabot #88)", from: [7, 4, 0], below: [11, 0, 8] },
  { name: "minimatch", id: "GHSA-3924-r96c-gp9w (Dependabot #92)", from: [11, 0, 6], below: [11, 0, 10] },
  { name: "css-what", id: "GHSA-4x64-245j-54h4 (Dependabot #95)", from: [3, 0, 0], below: [8, 1, 0] }
];

function compare(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** Every version of a package the lockfile resolves, once each (it is keyed under `packages:` and `snapshots:`). */
function lockedVersions(lock: string, name: string): Version[] {
  const pattern = new RegExp(`^ {2}${name}@(\\d+\\.\\d+\\.\\d+):`, "gm");
  const keys = new Set([...lock.matchAll(pattern)].map((m) => m[1]));
  return [...keys].map((key) => key.split(".").map(Number) as Version);
}

describe("advisories in pnpm-lock.yaml", () => {
  const lock = readFileSync(join(REPO, "pnpm-lock.yaml"), "utf8");

  it.each([...new Set(ADVISORIES.map(({ name }) => name))])("finds %s in the lockfile", (name) => {
    expect(lockedVersions(lock, name).length).toBeGreaterThan(0);
  });

  it.each(ADVISORIES)("has no $name vulnerable to $id", ({ name, from, below }) => {
    const vulnerable = lockedVersions(lock, name)
      .filter((v) => compare(v, from) >= 0 && compare(v, below) < 0)
      .map((v) => v.join("."));
    expect(vulnerable).toEqual([]);
  });
});
