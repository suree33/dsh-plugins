import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.dirname(import.meta.dirname);

const readJson = (filePath) => JSON.parse(readFileSync(filePath, "utf-8"));

const packageDirectories = () =>
  readdirSync(path.join(root, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();

test("root package is the private @suree33/dsh-plugins workspace", () => {
  const pkg = readJson(path.join(root, "package.json"));
  assert.equal(pkg.name, "@suree33/dsh-plugins");
  assert.equal(pkg.private, true);
  assert.equal(
    pkg.dsh,
    undefined,
    "the repository root must not be published as a DSH bundle"
  );
  const workspace = readFileSync(
    path.join(root, "pnpm-workspace.yaml"),
    "utf-8"
  );
  assert.match(workspace, /packages:\s*\n\s*-\s*packages\/\*/u);
});

test("root package declares the Node.js and pnpm versions in devEngines", () => {
  const pkg = readJson(path.join(root, "package.json"));
  assert.equal(pkg.devEngines?.runtime?.name, "node");
  assert.equal(typeof pkg.devEngines?.runtime?.version, "string");
  assert.equal(pkg.devEngines?.packageManager?.name, "pnpm");
  assert.equal(typeof pkg.devEngines?.packageManager?.version, "string");
});

test("each directory under packages/ is a separately publishable DSH plugin package", () => {
  const directories = packageDirectories();
  assert.ok(directories.length > 0, "expected at least one plugin package");
  const names = new Set();
  for (const directory of directories) {
    const dir = path.join(root, "packages", directory);
    const manifestPath = path.join(dir, "package.json");
    assert.equal(existsSync(manifestPath), true, `${directory}: package.json`);
    const pkg = readJson(manifestPath);
    assert.equal(typeof pkg.name, "string", `${directory}: name`);
    assert.ok(pkg.name.length > 0, `${directory}: name`);
    assert.notEqual(
      pkg.name,
      "@suree33/dsh-plugins",
      `${directory}: name must not reuse the root name`
    );
    assert.notEqual(
      pkg.private,
      true,
      `${directory}: plugin packages must be publishable`
    );
    assert.equal(
      names.has(pkg.name),
      false,
      `duplicate package name: ${pkg.name}`
    );
    names.add(pkg.name);
    assert.equal(
      typeof pkg.dsh?.bundle?.patch,
      "string",
      `${directory}: dsh.bundle.patch`
    );
    assert.equal(
      existsSync(path.join(dir, pkg.dsh.bundle.patch)),
      true,
      `${directory}: bundle patch file`
    );
    assert.equal(
      pkg.repository?.directory,
      `packages/${directory}`,
      `${directory}: repository.directory`
    );
    for (const required of ["README.md", "LICENSE"]) {
      assert.equal(
        existsSync(path.join(dir, required)),
        true,
        `${directory}: ${required}`
      );
      assert.ok(
        pkg.files.includes(required),
        `${directory}: files must include ${required}`
      );
    }
  }
});

test("every workspace package is listed in the root README", () => {
  const readme = readFileSync(path.join(root, "README.md"), "utf-8");
  for (const directory of packageDirectories()) {
    const pkg = readJson(
      path.join(root, "packages", directory, "package.json")
    );
    assert.match(
      readme,
      new RegExp(
        pkg.name.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`),
        "u"
      )
    );
    assert.match(readme, new RegExp(`packages/${directory}/README\\.md`, "u"));
  }
});
