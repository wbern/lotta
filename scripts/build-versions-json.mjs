#!/usr/bin/env node
// Build a versions.json manifest describing available rollback bundles.
// Pure helper `buildVersionsJson` is unit-tested in the colocated .test.mjs.
//
// Usage:
//   node scripts/build-versions-json.mjs --from-dir <path-to-gh-pages-checkout> --out <file>
//
// Scans <path>/v/* for subdirectories (each is a deployed rollback version)
// and emits a versions.json listing them. If <path> is a git checkout, each
// version's most recent commit inside its v/<version>/ subtree is used for
// the date and hash metadata.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * @typedef {Object} VersionEntry
 * @property {string} version
 * @property {string} [date]
 * @property {string} [hash]
 * @property {string | null} [schemaHash]
 */

/**
 * @param {VersionEntry[]} entries
 * @returns {{ versions: Array<{ version: string, date: string | null, hash: string | null, schemaHash: string | null }> }}
 */
export function buildVersionsJson(entries) {
  const normalized = entries.map((e) => ({
    version: e.version,
    date: e.date ?? null,
    hash: e.hash ?? null,
    schemaHash: e.schemaHash ?? null,
  }))
  normalized.sort((a, b) => {
    if (a.date && b.date) return b.date.localeCompare(a.date)
    if (a.date) return -1
    if (b.date) return 1
    return 0
  })
  return { versions: normalized }
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function listVersionDirs(dir) {
  const vDir = join(dir, 'v')
  try {
    return readdirSync(vDir).filter((name) => {
      try {
        return statSync(join(vDir, name)).isDirectory()
      } catch {
        return false
      }
    })
  } catch {
    return []
  }
}

/**
 * @param {string} repoDir
 * @param {string} subpath
 * @returns {{ date?: string, hash?: string }}
 */
function readGitMetadata(repoDir, subpath) {
  try {
    const out = execFileSync(
      'git',
      ['-C', repoDir, 'log', '-1', '--format=%h%x1f%cI', '--', subpath],
      { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim()
    if (!out) return {}
    const [hash, iso] = out.split('\x1f')
    return { hash, date: iso.slice(0, 10) }
  } catch {
    return {}
  }
}

// Published versions predating schemaHash contain the original SQL template
// in assets/*.js. Read it as text only. Never run archived code or guess by tag.
function readSchemaHash(dir) {
  try {
    const metadata = JSON.parse(readFileSync(join(dir, 'version.json'), 'utf8'))
    if (typeof metadata.schemaHash === 'string' && /^[a-f0-9]{64}$/.test(metadata.schemaHash)) {
      return metadata.schemaHash
    }
  } catch {
    // Older builds may lack version.json.
  }
  try {
    const assets = join(dir, 'assets')
    const definitions = new Set()
    for (const file of readdirSync(assets)) {
      if (!file.endsWith('.js')) continue
      const code = readFileSync(join(assets, file), 'utf8')
      for (const hit of code.matchAll(/\x60\s*(CREATE TABLE clubs \([^\x60]+?)\s*\x60/g)) {
        const sql = hit[1].replaceAll('\r\n', '\n')
        if (
          !sql.includes('CREATE TABLE stringsettings (') ||
          !sql.endsWith(');') ||
          sql.includes('${')
        )
          continue
        definitions.add(sql)
      }
    }
    if (definitions.size === 1)
      return createHash('sha256')
        .update([...definitions][0])
        .digest('hex')
  } catch {
    // An unreadable archive is still selectable with a warning.
  }
  return null
}

function parseArgs(argv) {
  const args = { fromDir: null, out: null }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--from-dir') args.fromDir = argv[++i]
    else if (argv[i] === '--out') args.out = argv[++i]
  }
  return args
}

function main() {
  const { fromDir, out } = parseArgs(process.argv.slice(2))
  if (!fromDir || !out) {
    console.error('Usage: build-versions-json.mjs --from-dir <path> --out <file>')
    process.exit(2)
  }
  const names = listVersionDirs(fromDir)
  const entries = names.map((version) => ({
    version,
    ...readGitMetadata(fromDir, `v/${version}`),
    schemaHash: readSchemaHash(join(fromDir, 'v', version)),
  }))
  const json = buildVersionsJson(entries)
  writeFileSync(out, `${JSON.stringify(json, null, 2)}\n`)
  console.log(`Wrote ${out} (${json.versions.length} versions)`)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
