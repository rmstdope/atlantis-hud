import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The `native` job is the last one in ci.yml that installs packages with apt, and its install step
// has timed out against a slow Ubuntu mirror often enough to fail PRs that could not have broken it
// (ah-728m.3, main on 2026-12-08, Dependabot #2100 under ah-rvcqt). The downloaded .deb archives
// are kept in a cache so most runs never fetch them from the mirror at all. These checks pin that
// wiring; they read the workflow as text, as `workflowActionPins.test.ts` does.

const CI = readFileSync(join(process.cwd(), ".github", "workflows", "ci.yml"), "utf8");

function nativeJob(): string {
  const start = CI.search(/^ {2}native:\s*$/m);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = CI.slice(start + 1);
  const next = rest.search(/^ {2}[A-Za-z0-9_-]+:\s*$/m);
  return next < 0 ? CI.slice(start) : CI.slice(start, start + 1 + next);
}

describe("the native job's apt archive cache", () => {
  const job = nativeJob();
  const restore = job.indexOf("uses: actions/cache/restore@");
  // The real install, not the simulated one (`-s`) the cache key is computed from.
  const install = job.indexOf("apt-get install -y");
  const save = job.indexOf("uses: actions/cache/save@");

  it("restores the archives before installing, and saves them after", () => {
    expect(restore).toBeGreaterThanOrEqual(0);
    expect(install).toBeGreaterThan(restore);
    expect(save).toBeGreaterThan(install);
  });

  it("points apt's archive directory at the cached path", () => {
    const paths = [...job.matchAll(/path:\s*(\S*apt-archives\S*)/g)].map((match) => match[1]);
    expect(paths.length).toBe(2);
    expect(new Set(paths).size).toBe(1);
    expect(job).toMatch(/apt-get install -y[^\n]*-o Dir::Cache::Archives=/);
  });

  it("does not save a cache it restored by exact key", () => {
    const saveStep = job.slice(job.lastIndexOf("- name:", save), save);
    expect(saveStep).toMatch(/if:[^\n]*cache-hit != 'true'/);
  });

  it("does not save under a key it could not resolve from apt's versions", () => {
    const saveStep = job.slice(job.lastIndexOf("- name:", save), save);
    expect(saveStep).toMatch(/if:[^\n]*steps\.apt-key\.outputs\.save == 'true'/);
    expect(job).toMatch(/echo "save=true" >> "\$GITHUB_OUTPUT"/);
  });
});
