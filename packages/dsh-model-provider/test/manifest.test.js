import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.dirname(import.meta.dirname);

const readJson = (relative) =>
  JSON.parse(readFileSync(path.join(root, relative), "utf-8"));

test("package manifest declares the bundle, client, and exported resources", () => {
  const pkg = readJson("package.json");
  assert.equal(pkg.name, "dsh-model-provider");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.dsh?.bundle?.patch, "./cordis.patch.yml");
  assert.equal(pkg.dsh?.client?.platform, "web");
  assert.ok(
    pkg.dsh?.client?.inject?.includes(
      "@deepseek-ai/dsh-client-ui-model-selection"
    )
  );
  assert.equal(pkg.exports?.["."], "./index.js");
  assert.equal(pkg.exports?.["./client"], "./client.js");
  assert.equal(pkg.exports?.["./icon"], "./icon.svg");
  assert.equal(pkg.engines?.dsh, "^0.3.0-rc.4");

  for (const file of [
    "index.js",
    "client.js",
    "locale",
    "icon.svg",
    "README.md",
    "LICENSE",
  ]) {
    assert.ok(pkg.files.includes(file), file);
  }
});

test("bundle patch inserts the plugin row", () => {
  const patch = readFileSync(path.join(root, "cordis.patch.yml"), "utf-8");
  assert.match(patch, /-\s+id:\s+model-provider/u);
  assert.match(patch, /name:\s+dsh-model-provider/u);
});

test("localized metadata exists for English, Japanese, and Chinese", () => {
  for (const locale of ["en", "ja", "zh"]) {
    const { meta } = readJson(`locale/${locale}.json`);
    assert.match(meta.title, /\S/u);
    assert.match(meta.description, /\S/u);
  }
});

test("declared runtime and metadata files exist", () => {
  for (const relative of [
    "index.js",
    "client.js",
    "icon.svg",
    "README.md",
    "LICENSE",
  ]) {
    assert.equal(existsSync(path.join(root, relative)), true, relative);
  }
});

test("icon is a self-contained SVG within the size limit", () => {
  const iconPath = path.join(root, "icon.svg");
  const icon = readFileSync(iconPath, "utf-8");
  assert.ok(statSync(iconPath).size <= 256 * 1024);
  assert.match(
    icon,
    /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="36" height="36" viewBox="0 0 36 36"/u
  );
  assert.doesNotMatch(
    icon,
    /<script|<style|<image|foreignObject|\son[a-z]+=/iu
  );
});

test("client module targets the model menu options slot and model directory service", () => {
  const source = readFileSync(path.join(root, "client.js"), "utf-8");
  assert.match(source, /id:\s*"dsh-model-provider"/u);
  assert.match(source, /conversation\.input\.model\.options/u);
  assert.match(source, /ctx\.modelDirectories\.directoryFor\(sessionId\)/u);
});
