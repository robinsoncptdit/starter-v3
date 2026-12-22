import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { cleanupRepos, makeRepo } from "./helpers/git-repo";

test("cleanupRepos removes every repo the helpers made", () => {
  const a = makeRepo({ "x.txt": "x" });
  cleanupRepos();
  expect(existsSync(a)).toBe(false);
});
