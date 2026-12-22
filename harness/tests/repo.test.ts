import { afterAll, afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import type { Feature } from "../../scripts/check-features";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadContract, loadContracts } from "../../scripts/repo";
import { consistency } from "../../scripts/route";
import { contractText, feature } from "./helpers/contracts";
import { cleanupRepos, commit, git, makeRepo, SLOW, write } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

afterAll(cleanupRepos);

let spy: ReturnType<typeof spyOn> | undefined;
afterEach(() => spy?.mockRestore());

/** Git processes started while `fn` runs. */
function gitCalls(fn: () => void): number {
  spy = spyOn(Bun, "spawnSync");
  fn();
  const n = spy.mock.calls.filter((c: unknown[]) => Array.isArray(c[0]) && c[0][0] === "git").length;
  spy.mockRestore();
  spy = undefined;
  return n;
}

const STANDARD = { "Contract review": "n/a", "Diff review": "n/a", "Owner run": "n/a" } as const;

describe("loading contracts for the hand-off check", () => {
  test("the whole history loads in one more git call, newest first, across a deletion and in any script", () => {
    const dir = makeRepo({ "contracts/F-001.md": contractText(STANDARD, "v0 — ünï") });
    for (let i = 1; i <= 3; i++) commit(dir, { "contracts/F-001.md": contractText(STANDARD, `v${i} — 日本`) });
    git(dir, "rm", "-q", "contracts/F-001.md");
    git(dir, "commit", "-q", "-m", "gone");
    commit(dir, { "contracts/F-001.md": contractText(STANDARD, "v4") });
    const c = loadContract(dir, "F-001");
    const spy = spyOn(Bun, "spawnSync");
    const history = c.history();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    expect(history.map((v) => v.text)).toEqual(["v4", "v3 — 日本", "v2 — 日本", "v1 — 日本", "v0 — ünï"].map((b) => contractText(STANDARD, b)));
    expect(history.every((v) => git(dir, "show", `${v.commit}:contracts/F-001.md`) === v.text.trim())).toBe(true);
  });

  test("git calls don't grow with a contract's history when no line holds findings", () => {
    const features: Feature[] = [feature("F-001", { risk: "standard" })];
    const dir = makeRepo({ "contracts/F-001.md": contractText(STANDARD, "v0") });
    for (let i = 1; i <= 8; i++) commit(dir, { "contracts/F-001.md": contractText(STANDARD, `v${i}`) });
    let errors: string[] = [];
    const n = gitCalls(() => {
      errors = consistency(features, loadContracts(dir, features));
    });
    expect(errors).toEqual([]);
    expect(n).toBeLessThanOrEqual(4);
  });
});

describe("the user's git settings don't change what the router reads", () => {
  test("an untracked contract is uncommitted even with status.showUntrackedFiles=no", () => {
    const dir = makeRepo({ "README.md": "x\n" });
    git(dir, "config", "status.showUntrackedFiles", "no");
    write(dir, { "contracts/F-001.md": contractText(STANDARD) });
    expect(loadContract(dir, "F-001").dirty).toBe(true);
  });

  test("log.showSignature on signed commits doesn't add lines to the history", () => {
    const keys = mkdtempSync(join(tmpdir(), "router-key-"));
    try {
      const k = Bun.spawnSync(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", join(keys, "key")]);
      expect(k.exitCode).toBe(0);
      const dir = makeRepo({ "README.md": "x\n" });
      git(dir, "config", "gpg.format", "ssh");
      git(dir, "config", "user.signingkey", join(keys, "key"));
      git(dir, "config", "commit.gpgsign", "true");
      for (let i = 0; i < 5; i++) commit(dir, { "contracts/F-001.md": contractText(STANDARD, `v${i}`) });
      git(dir, "config", "log.showSignature", "true");
      let n = 0;
      let headText: string | undefined;
      n = gitCalls(() => {
        headText = loadContract(dir, "F-001").head?.text;
      });
      expect(headText).toBe(contractText(STANDARD, "v4"));
      expect(n).toBeLessThanOrEqual(3);
      expect(loadContract(dir, "F-001").history().map((v) => /^[0-9a-f]{40,64}$/.test(v.commit))).toEqual([true, true, true, true, true]);
    } finally {
      rmSync(keys, { recursive: true, force: true });
    }
  });
});
