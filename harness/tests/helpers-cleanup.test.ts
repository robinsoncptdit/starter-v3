import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { cleanupRepos, makeRepo, SLOW } from "./helpers/git-repo";

setDefaultTimeout(SLOW);

test("cleanupRepos removes every repo the helpers made", () => {
  const a = makeRepo({ "x.txt": "x" });
  cleanupRepos();
  expect(existsSync(a)).toBe(false);
});
