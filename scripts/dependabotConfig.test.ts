/**
 * React and react-dom must reach the repository in one Dependabot pull request.
 *
 * Dependabot opens one pull request per dependency, so a React release used to arrive as several,
 * and react-dom moving ahead of react broke CI (#1978, fixed by hand in ah-h05yn). The npm entry
 * of `.github/dependabot.yml` therefore groups the four React packages (ah-6gn7c).
 *
 * The @wdio packages are grouped the same way (ah-m2l9m): @wdio/spec-reporter 10 merged on its own
 * (#2004) while @wdio/cli 10 failed the native typecheck (#2003), leaving WebdriverIO 9 and 10 side
 * by side on main. A pattern, so a @wdio package added later is covered too.
 *
 * The Tauri crates and their npm twins move in one pull request across both ecosystems (ah-xamb4):
 * `tauri build` refuses a crate and npm package whose major.minor differ, and eight bugfix beads
 * each bumped the other side by hand after Dependabot moved one alone. A multi-ecosystem group
 * carries them, and the ordinary entries ignore their minor and major updates.
 *
 * The file is read as text: no YAML parser is a dependency, and one test does not earn one.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const CONFIG = readFileSync(join(REPO, ".github", "dependabot.yml"), "utf8");

const PACKAGE_JSON = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as Record<
  string,
  Record<string, string> | undefined
>;

const DESKTOP = join(REPO, "apps", "desktop");
const DESKTOP_PACKAGE_JSON = JSON.parse(readFileSync(join(DESKTOP, "package.json"), "utf8")) as Record<
  string,
  Record<string, string> | undefined
>;
const DESKTOP_CARGO_TOML = readFileSync(join(DESKTOP, "src-tauri", "Cargo.toml"), "utf8");

const REACT_PACKAGES = ["react", "react-dom", "@types/react", "@types/react-dom"];

/** Each `- package-ecosystem:` entry under `updates:`, as its own block of text. */
function entries(): { ecosystem: string; text: string }[] {
  return CONFIG.split(/^(?= {2}- package-ecosystem:)/m)
    .slice(1)
    .map((text) => ({
      ecosystem: /package-ecosystem:\s*"?([\w-]+)"?/.exec(text)?.[1] ?? "",
      text,
    }));
}

/** The ordinary entry of an ecosystem: the one with a schedule of its own, not a group member. */
function ordinary(ecosystem: string): { ecosystem: string; text: string } {
  const found = entries().filter(
    (entry) => entry.ecosystem === ecosystem && !/^ {4}multi-ecosystem-group:/m.test(entry.text)
  );
  expect(found).toHaveLength(1);
  return found[0];
}

/** The items of a `key:` list at the given indent, inline (`["a", "b"]`) or as `- a` lines. */
function list(text: string, key: string, indent: number): string[] | undefined {
  const pad = " ".repeat(indent);
  const inline = new RegExp(`^${pad}${key}:\\s*\\[(.*)\\]$`, "m").exec(text);
  if (inline) return inline[1].split(",").map((item) => item.trim().replace(/^"|"$/g, ""));
  const block = new RegExp(`^${pad}${key}:\\n((?:${pad} {2}- .*\\n?)+)`, "m").exec(text);
  return block?.[1]
    .split("\n")
    .filter((line) => line.trim().startsWith("- "))
    .map((line) => line.trim().slice(2).trim().replace(/^"|"$/g, ""));
}

/** Dependabot's patterns are globs whose only wildcard is `*`. */
function matches(patterns: string[], name: string): boolean {
  return patterns.some((pattern) =>
    new RegExp(
      `^${pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, "\\$&")).join(".*")}$`
    ).test(name)
  );
}

/** The quoted or bare items of the `patterns:` list under the named group, in order. */
function groupPatterns(text: string, group: string): string[] | undefined {
  const block = new RegExp(`^ {6}${group}:\\n {8}patterns:\\n((?: {10}- .*\\n?)+)`, "m").exec(
    text
  );
  return block?.[1]
    .split("\n")
    .filter((line) => line.trim().startsWith("- "))
    .map((line) => line.trim().slice(2).trim().replace(/^"|"$/g, ""));
}

describe("Dependabot bumps the React packages together", () => {
  it("the npm entry groups the React packages into one pull request", () => {
    const npm = ordinary("npm");
    expect(npm.text).toMatch(/^ {4}groups:$/m);
    expect(groupPatterns(npm.text, "react")).toEqual(REACT_PACKAGES);
  });

  it("security updates to the React packages are grouped too", () => {
    // A group without `applies-to` covers version updates only, and one group cannot cover both,
    // so security updates need a group of their own (security updates are on for this repository).
    const npm = ordinary("npm");
    expect(groupPatterns(npm.text, "react-security")).toEqual(REACT_PACKAGES);
    expect(npm.text).toMatch(/^ {6}react-security:\n(?: {8,}.*\n)*? {8}applies-to: security-updates$/m);
  });

  it("no other ecosystem entry carries the React group", () => {
    const others = entries().filter((entry) => entry.ecosystem !== "npm");
    expect(others.length).toBeGreaterThan(0);
    for (const entry of others) expect(groupPatterns(entry.text, "react")).toBeUndefined();
  });
});

describe("Dependabot bumps the @wdio packages together", () => {
  it("the npm entry groups every @wdio package into one pull request", () => {
    const npm = ordinary("npm");
    expect(groupPatterns(npm.text, "wdio")).toEqual(["@wdio/*"]);
  });

  it("security updates to the @wdio packages are grouped too", () => {
    const npm = ordinary("npm");
    expect(groupPatterns(npm.text, "wdio-security")).toEqual(["@wdio/*"]);
    expect(npm.text).toMatch(/^ {6}wdio-security:\n(?: {8,}.*\n)*? {8}applies-to: security-updates$/m);
  });

  it("every @wdio package the repository depends on is matched by the group", () => {
    const names = ["dependencies", "devDependencies"].flatMap((key) =>
      Object.keys(PACKAGE_JSON[key] ?? {})
    );
    const wdio = names.filter((name) => name.startsWith("@wdio/"));
    const npm = ordinary("npm");
    expect(wdio.length).toBeGreaterThan(1);
    // Dependabot's patterns are globs whose only wildcard is `*`.
    const globs = (groupPatterns(npm.text, "wdio") ?? []).map(
      (pattern) =>
        new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, "\\$&")).join(".*")}$`)
    );
    for (const name of wdio) expect(globs.some((glob) => glob.test(name)), name).toBe(true);
  });
});

describe("Dependabot moves each Tauri crate with its npm twin", () => {
  const NPM_PATTERNS = ["@tauri-apps/*"];
  const CARGO_PATTERNS = ["tauri", "tauri-*"];
  const MINOR_AND_MAJOR = ["version-update:semver-minor", "version-update:semver-major"];

  const npmTauri = ["dependencies", "devDependencies"]
    .flatMap((key) => Object.keys(DESKTOP_PACKAGE_JSON[key] ?? {}))
    .filter((name) => name.startsWith("@tauri-apps/"));
  const cargoTauri = [...DESKTOP_CARGO_TOML.matchAll(/^(tauri[\w-]*)\s*=/gm)].map((m) => m[1]);

  /** The entry of an ecosystem that belongs to the named multi-ecosystem group. */
  function member(ecosystem: string, group: string): string {
    const found = entries().filter(
      (entry) =>
        entry.ecosystem === ecosystem &&
        new RegExp(`^ {4}multi-ecosystem-group:\\s*"?${group}"?$`, "m").test(entry.text)
    );
    expect(found, `${ecosystem} member of ${group}`).toHaveLength(1);
    return found[0].text;
  }

  it("a daily multi-ecosystem group named tauri is declared", () => {
    expect(CONFIG).toMatch(/^multi-ecosystem-groups:\n {2}tauri:\n {4}schedule:\n {6}interval: "daily"$/m);
  });

  it("the npm and cargo members name the Tauri packages and have no schedule of their own", () => {
    expect(list(member("npm", "tauri"), "patterns", 4)).toEqual(NPM_PATTERNS);
    expect(list(member("cargo", "tauri"), "patterns", 4)).toEqual(CARGO_PATTERNS);
    for (const ecosystem of ["npm", "cargo"]) {
      expect(member(ecosystem, "tauri")).not.toMatch(/^ {4}schedule:/m);
    }
  });

  it("every Tauri dependency of the desktop app is matched by its ecosystem's patterns", () => {
    expect(npmTauri).toContain("@tauri-apps/api");
    expect(cargoTauri).toContain("tauri");
    for (const name of npmTauri) expect(matches(NPM_PATTERNS, name), name).toBe(true);
    for (const name of cargoTauri) expect(matches(CARGO_PATTERNS, name), name).toBe(true);
  });

  it("the ordinary entries never move a Tauri minor or major on one side alone", () => {
    for (const [ecosystem, patterns] of [
      ["npm", NPM_PATTERNS],
      ["cargo", CARGO_PATTERNS],
    ] as const) {
      const text = ordinary(ecosystem).text;
      for (const pattern of patterns) {
        const rule = new RegExp(
          `^ {6}- dependency-name: "${pattern.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}"\\n {8}update-types: \\[(.*)\\]$`,
          "m"
        ).exec(text);
        expect(rule, `${ecosystem} ignores ${pattern}`).not.toBeNull();
        const types = (rule?.[1] ?? "").split(",").map((t) => t.trim().replace(/^"|"$/g, ""));
        expect(types.sort()).toEqual([...MINOR_AND_MAJOR].sort());
      }
    }
  });
});
