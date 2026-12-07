/**
 * Each Tauri crate and its npm twin are locked at the same major.minor (ah-xamb4).
 *
 * `tauri build` refuses the build otherwise: tauri-apps/tauri, crates/tauri-cli/src/info/plugins.rs
 * (`InstalledPackages::mismatched`) pairs `tauri` with `@tauri-apps/api` and each
 * `tauri-plugin-X` with `@tauri-apps/plugin-X`, and compares major and minor. CI's native job is
 * the only other place that notices, after a full Tauri build; this says which pair, in the
 * tooling suite. `.github/dependabot.yml` moves both sides together, so this should never fire on a
 * Dependabot pull request; it fires on a hand edit that moves one side alone.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));

/** Every crate in Cargo.lock, name to the versions locked (a crate can be locked twice). */
function cargoLockVersions(lock: string): Map<string, string[]> {
  const versions = new Map<string, string[]>();
  for (const m of lock.matchAll(/^\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"$/gm)) {
    versions.set(m[1], [...(versions.get(m[1]) ?? []), m[2]]);
  }
  return versions;
}

/** The resolved versions of one pnpm-lock importer's direct dependencies, name to version. */
function pnpmImporterVersions(lock: string, importer: string): Map<string, string> {
  const start = lock.indexOf(`\n  ${importer}:\n`);
  if (start < 0) throw new Error(`pnpm-lock.yaml has no importer ${importer}`);
  const rest = lock.slice(start + 1);
  const end = rest.slice(1).search(/^ {2}\S|^\S/m);
  const block = end < 0 ? rest : rest.slice(0, end + 1);
  const versions = new Map<string, string>();
  for (const m of block.matchAll(/^ {6}'?([^':\n]+)'?:\n {8}specifier: .*\n {8}version: ([^\s(]+)/gm)) {
    versions.set(m[1], m[2]);
  }
  return versions;
}

/** The npm twin Tauri's check pairs with a crate, or undefined for a crate it does not check. */
function npmTwin(crate: string): string | undefined {
  if (crate === "tauri") return "@tauri-apps/api";
  const plugin = /^tauri-plugin-(.+)$/.exec(crate);
  return plugin ? `@tauri-apps/plugin-${plugin[1]}` : undefined;
}

const majorMinor = (version: string) => version.split(".").slice(0, 2).join(".");

/** Each checked pair whose major.minor differ, as one sentence each. */
function mismatchedPairs(cargo: Map<string, string[]>, npm: Map<string, string>): string[] {
  const problems: string[] = [];
  for (const [crate, versions] of cargo) {
    const twin = npmTwin(crate);
    const npmVersion = twin ? npm.get(twin) : undefined;
    if (!twin || !npmVersion) continue;
    for (const version of versions) {
      if (majorMinor(version) !== majorMinor(npmVersion)) {
        problems.push(`${crate} ${version} and ${twin} ${npmVersion} differ in major.minor`);
      }
    }
  }
  return problems;
}

describe("the Tauri pairing rule", () => {
  it("pairs tauri with @tauri-apps/api and each plugin with its npm plugin", () => {
    expect(npmTwin("tauri")).toBe("@tauri-apps/api");
    expect(npmTwin("tauri-plugin-dialog")).toBe("@tauri-apps/plugin-dialog");
    expect(npmTwin("tauri-build")).toBeUndefined();
  });

  it("names a pair whose minor differs, and passes one whose patch differs", () => {
    const cargo = new Map([
      ["tauri", ["2.14.0"]],
      ["tauri-plugin-fs", ["2.8.3"]],
    ]);
    const npm = new Map([
      ["@tauri-apps/api", "2.13.0"],
      ["@tauri-apps/plugin-fs", "2.8.0"],
    ]);
    expect(mismatchedPairs(cargo, npm)).toEqual([
      "tauri 2.14.0 and @tauri-apps/api 2.13.0 differ in major.minor",
    ]);
  });
});

describe("the desktop app's Tauri crates and npm twins", () => {
  const cargo = cargoLockVersions(readFileSync(join(REPO, "Cargo.lock"), "utf8"));
  const npm = pnpmImporterVersions(readFileSync(join(REPO, "pnpm-lock.yaml"), "utf8"), "apps/desktop");

  it("are read from both lockfiles", () => {
    expect(cargo.get("tauri")?.length).toBeGreaterThan(0);
    expect(npm.get("@tauri-apps/api")).toBeDefined();
    expect(npm.get("@tauri-apps/plugin-dialog")).toBeDefined();
  });

  it("every Tauri npm package the app depends on has its crate locked", () => {
    const crates = [...cargo.keys()].filter((crate) => npmTwin(crate));
    const twins = new Set(crates.map((crate) => npmTwin(crate)));
    const npmTauri = [...npm.keys()].filter((name) => name === "@tauri-apps/api" || name.startsWith("@tauri-apps/plugin-"));
    for (const name of npmTauri) expect(twins.has(name), name).toBe(true);
  });

  it("are locked at the same major.minor, pair by pair", () => {
    expect(mismatchedPairs(cargo, npm)).toEqual([]);
  });
});
