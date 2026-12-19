import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = dirname(import.meta.dirname)

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function packageDirectories() {
  return readdirSync(join(root, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

test('root package is the private @suree33/dsh-plugins workspace', () => {
  const pkg = readJson(join(root, 'package.json'))
  assert.equal(pkg.name, '@suree33/dsh-plugins')
  assert.equal(pkg.private, true)
  assert.equal(pkg.dsh, undefined, 'the repository root must not be published as a DSH bundle')
  const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')
  assert.match(workspace, /packages:\s*\n\s*-\s*packages\/\*/)
})

test('root package declares the Node.js and pnpm versions in devEngines', () => {
  const pkg = readJson(join(root, 'package.json'))
  assert.equal(pkg.devEngines?.runtime?.name, 'node')
  assert.equal(typeof pkg.devEngines?.runtime?.version, 'string')
  assert.equal(pkg.devEngines?.packageManager?.name, 'pnpm')
  assert.equal(typeof pkg.devEngines?.packageManager?.version, 'string')
})

test('each directory under packages/ is a separately publishable DSH plugin package', () => {
  const directories = packageDirectories()
  assert.ok(directories.length > 0, 'expected at least one plugin package')
  const names = new Set()
  for (const directory of directories) {
    const dir = join(root, 'packages', directory)
    const manifestPath = join(dir, 'package.json')
    assert.equal(existsSync(manifestPath), true, `${directory}: package.json`)
    const pkg = readJson(manifestPath)
    assert.equal(typeof pkg.name, 'string', `${directory}: name`)
    assert.ok(pkg.name.length > 0, `${directory}: name`)
    assert.notEqual(
      pkg.name,
      '@suree33/dsh-plugins',
      `${directory}: name must not reuse the root name`,
    )
    assert.notEqual(pkg.private, true, `${directory}: plugin packages must be publishable`)
    assert.equal(names.has(pkg.name), false, `duplicate package name: ${pkg.name}`)
    names.add(pkg.name)
    assert.equal(typeof pkg.dsh?.bundle?.patch, 'string', `${directory}: dsh.bundle.patch`)
    assert.equal(
      existsSync(join(dir, pkg.dsh.bundle.patch)),
      true,
      `${directory}: bundle patch file`,
    )
    assert.equal(
      pkg.repository?.directory,
      `packages/${directory}`,
      `${directory}: repository.directory`,
    )
    for (const required of ['README.md', 'LICENSE']) {
      assert.equal(existsSync(join(dir, required)), true, `${directory}: ${required}`)
      assert.ok(pkg.files.includes(required), `${directory}: files must include ${required}`)
    }
  }
})

test('every workspace package is listed in the root README', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  for (const directory of packageDirectories()) {
    const pkg = readJson(join(root, 'packages', directory, 'package.json'))
    assert.match(readme, new RegExp(pkg.name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)))
    assert.match(readme, new RegExp(`packages/${directory}/README\\.md`))
  }
})
