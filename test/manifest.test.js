import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  DEFAULT_INACTIVITY_DAYS,
  DEFAULT_SCAN_INTERVAL_MINUTES,
  MAX_INACTIVITY_DAYS,
  MAX_SCAN_INTERVAL_MINUTES,
  MIN_INACTIVITY_DAYS,
  MIN_SCAN_INTERVAL_MINUTES,
} from '../lib/auto-archive.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

function readJson(relative) {
  return JSON.parse(readFileSync(join(root, relative), 'utf8'))
}

test('package manifest declares the bundle, client, and exported resources', () => {
  const pkg = readJson('package.json')
  assert.equal(pkg.name, 'dsh-auto-achive')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh?.client?.platform, 'web')
  assert.equal(pkg.exports?.['.'], './index.js')
  assert.equal(pkg.exports?.['./client'], './client.js')
  assert.equal(pkg.exports?.['./icon'], './icon.svg')
  assert.equal(typeof pkg.engines?.dsh, 'string')
  assert.ok(pkg.files.includes('index.js'))
  assert.ok(pkg.files.includes('client.js'))
  assert.ok(pkg.files.includes('lib'))
  assert.ok(pkg.files.includes('locale'))
})

test('bundle patch inserts the row the client settings page targets', () => {
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /-\s+id:\s+auto-archive/)
  assert.match(patch, /name:\s+dsh-auto-achive/)
  const client = readFileSync(join(root, 'client.js'), 'utf8')
  assert.match(client, /dsh-auto-achive#auto-archive/)
})

test('localized metadata exists for English, Japanese, and Chinese', () => {
  for (const locale of ['en', 'ja', 'zh']) {
    const meta = readJson(`locale/${locale}.json`).meta
    assert.equal(typeof meta.title, 'string')
    assert.ok(meta.title.length > 0)
    assert.equal(typeof meta.description, 'string')
    assert.ok(meta.description.length > 0)
  }
})

test('declared runtime and metadata files exist', () => {
  for (const relative of ['index.js', 'client.js', 'icon.svg', 'README.md', 'LICENSE']) {
    assert.equal(existsSync(join(root, relative)), true, relative)
  }
})

test('client validation constants match the shared Host bounds', () => {
  const source = readFileSync(join(root, 'client.js'), 'utf8')
  const constant = (name) => {
    const match = source.match(new RegExp(`const ${name} = (\\d+)`))
    assert.ok(match, `missing ${name}`)
    return Number(match[1])
  }
  assert.equal(constant('DEFAULT_DAYS'), DEFAULT_INACTIVITY_DAYS)
  assert.equal(constant('DEFAULT_INTERVAL_MINUTES'), DEFAULT_SCAN_INTERVAL_MINUTES)
  assert.equal(constant('MIN_DAYS'), MIN_INACTIVITY_DAYS)
  assert.equal(constant('MAX_DAYS'), MAX_INACTIVITY_DAYS)
  assert.equal(constant('MIN_INTERVAL'), MIN_SCAN_INTERVAL_MINUTES)
  assert.equal(constant('MAX_INTERVAL'), MAX_SCAN_INTERVAL_MINUTES)
})
