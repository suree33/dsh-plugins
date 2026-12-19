import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.dirname(import.meta.dirname);

const readJson = (relative) =>
  JSON.parse(readFileSync(path.join(root, relative), "utf-8"));

test("package manifest declares the bundle, client, and exported resources", () => {
  const pkg = readJson("package.json");
  assert.equal(pkg.name, "dsh-project-branch");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.repository?.directory, "packages/dsh-project-branch");
  assert.equal(pkg.dsh?.bundle?.patch, "./cordis.patch.yml");
  assert.equal(pkg.dsh?.client?.platform, "web");
  assert.equal(pkg.exports?.["."], "./index.js");
  assert.equal(pkg.exports?.["./client"], "./client.js");
  assert.equal(pkg.exports?.["./icon"], "./icon.svg");
  assert.equal(pkg.exports?.["./locale/*.json"], "./locale/*.json");
  assert.match(pkg.engines?.dsh, /\S/u);

  for (const required of [
    "index.js",
    "client.js",
    "cordis.patch.yml",
    "locale",
    "icon.svg",
    "README.md",
    "LICENSE",
  ]) {
    assert.ok(pkg.files.includes(required), `files must include ${required}`);
  }

  for (const dependency of [
    "@deepseek-ai/dsh-client-locale",
    "@deepseek-ai/dsh-client-resources",
    "@deepseek-ai/dsh-client-ui-conversation",
    "@deepseek-ai/dsh-client-ui-session",
    "@deepseek-ai/dsh-client-ui-workspace",
    "@deepseek-ai/dsh-api-workspace-files",
    "@deepseek-ai/dsh-api-remotes",
  ]) {
    assert.ok(
      pkg.dsh.client.inject.includes(dependency),
      `client inject must order ${dependency}`
    );
  }
});

test("bundle patch inserts the client row under a unique id", () => {
  const patch = readFileSync(path.join(root, "cordis.patch.yml"), "utf-8");
  assert.match(patch, /-\s+id:\s+project-branch/u);
  assert.match(patch, /name:\s+dsh-project-branch/u);
});

test("Host entry exports a Cordis apply function", () => {
  const source = readFileSync(path.join(root, "index.js"), "utf-8");
  assert.match(source, /export const apply\s*=/u);
});

test("localized metadata exists for English, Japanese, and Chinese without a detail document", () => {
  for (const locale of ["en", "ja", "zh"]) {
    const { meta } = readJson(`locale/${locale}.json`);
    assert.match(meta.title, /./u);
    assert.match(meta.description, /./u);
    assert.equal("detail" in meta, false, "no detail document is shipped");
  }
});

test("declared runtime and metadata files exist", () => {
  for (const relative of [
    "index.js",
    "client.js",
    "cordis.patch.yml",
    "icon.svg",
    "README.md",
    "LICENSE",
  ]) {
    assert.equal(existsSync(path.join(root, relative)), true, relative);
  }

  for (const locale of ["en", "ja", "zh"]) {
    assert.equal(
      existsSync(path.join(root, `locale/${locale}.json`)),
      true,
      locale
    );
  }
});

test("icon is a small self-contained 36px SVG without scripts or text", () => {
  const iconPath = path.join(root, "icon.svg");
  const source = readFileSync(iconPath, "utf-8");
  assert.ok(statSync(iconPath).size <= 256 * 1024);
  assert.match(source, /^<svg\b/u);
  assert.match(source, /width="36"/u);
  assert.match(source, /height="36"/u);
  assert.match(source, /viewBox="0 0 36 36"/u);
  assert.doesNotMatch(source, /<(?:script|style|text|image|foreignObject)\b/u);
});

test("client bundle stays within the client plugin and theme rules", () => {
  const source = readFileSync(path.join(root, "client.js"), "utf-8");
  assert.match(source, /id:\s*"dsh-project-branch"/u);
  assert.match(source, /"conversation\.composer\.dock"/u);
  assert.doesNotMatch(source, /@deepseek-ai\/dsh-client-ui-primitives/u);
  assert.doesNotMatch(source, /document\.body/u);
  assert.doesNotMatch(
    source,
    /#[0-9a-fA-F]{3,8}\b/u,
    "UI colors must come from theme tokens"
  );

  for (const token of [
    "--dsw-alias-label-tertiary",
    "--dsw-alias-separator-primary",
    "--dsh-content-font-size-secondary",
    "--dsh-content-font-delta-secondary",
  ]) {
    assert.ok(source.includes(token), `stylesheet uses ${token}`);
  }
});
