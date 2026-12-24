// Static evidence only. Reads Git objects without executing upstream code.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const [, , cwd, output] = process.argv
assert(cwd && output, 'node scripts/postiz-inventory.mjs <Postiz checkout> <output.csv>')
const git = (args, input) => execFileSync('git', args, {cwd, input, maxBuffer: 256 * 1024 ** 2})
const revision = git(['rev-parse', 'HEAD']).toString().trim()
const entries = git(['ls-tree', '-rz', revision]).toString().split('\0').filter(Boolean)
const paths = entries.map(entry => entry.split('\t')[1])
const data = git(['cat-file', '--batch'], entries.map(entry => entry.split('\t')[0].split(' ')[2]).join('\n') + '\n')
let offset = 0
const files = new Map()
for (const path of paths) {
  const end = data.indexOf(10, offset)
  const [, type, size] = data.toString('utf8', offset, end).split(' ')
  assert.equal(type, 'blob')
  const body = data.subarray(end + 1, end + 1 + Number(size))
  offset = end + 2 + Number(size)
  if (!body.includes(0)) files.set(path, body.toString())
}
assert.equal(offset, data.length)
const rows = []
function add(kind, name, info, path, line = 1) {
  rows.push([kind, name, info, 'unverified', 'https://github.com/gitroomhq/postiz-app/blob/' + revision + '/' + encodeURI(path) + '#L' + line])
}
const lib = 'libraries/nestjs-libraries/src/'
const registry = files.get(lib + 'integrations/integration.manager.ts')
const providers = [...registry.matchAll(/^\s*new (\w+Provider)\(/gm)].map(m => m[1])
assert(providers.length && providers.length === new Set(providers).size)
for (const provider of providers) {
  const [path, source] = [...files].find(([p,s]) => p.startsWith(lib + 'integrations/social/') && new RegExp('class ' + provider + '\\s').test(s)) ?? []
  assert(path, provider)
  const id = source.match(/^  (?:override )?identifier\s*=\s*['"]([^'"]+)/m)?.[1]
  assert(id, path)
  const methods = [...source.matchAll(/^  (?:(?:public|override) )*(?:async (\w+)|(automationEvents))\s*\(/gm)].map(m => m[1] || m[2])
  add('provider', id, provider + ' | ' + methods.join(' '), path, source.slice(0,source.indexOf('class ' + provider)).split('\n').length)
}
for (const [path, source] of files) {
  if (path.endsWith('.controller.ts')) {
    const base = source.match(/@Controller\(['"`]?([^'"`)]*)/)?.[1] || ''
    for (const m of source.matchAll(/^\s*@(Get|Post|Put|Patch|Delete|Options|Head|All)\((?:['"`]([^'"`]*)['"`])?\)/gm)) {
      const route = ('/' + base + '/' + (m[2] || '')).replace(/\/+/g,'/').replace(/\/$/,'') || '/'
      add(path.includes('/public-api/') ? 'public API' : 'controller', m[1].toUpperCase() + ' ' + route, path.split('/').pop(), path, source.slice(0,m.index + m[0].indexOf('@')).split('\n').length)
    }
  }
  if (path.endsWith('/page.tsx')) add('page', path.split('/app/').pop(), 'Next.js', path)
  if (path.startsWith('apps/orchestrator/src/workflows/') && path.endsWith('.ts') && !path.endsWith('/index.ts')) add('workflow file', path.split('/').pop(), 'Includes historical versions', path)
  if (path.endsWith('/schema.prisma')) {
    for (const m of source.matchAll(/^model (\w+)/gm)) add('model', m[1], 'Prisma', path, source.slice(0,m.index).split('\n').length)
  }
}
const flags = ['post','postPending','comment','analytics','postAnalytics','automationEvents','missing']
const quote = s => '"' + s.replaceAll('"','""') + '"'
const records = rows.map(row => [...row, ...flags.map(flag =>
  row[0] === 'provider' && row[2].split(' ').includes(flag) ? 'declared' : ''
)])
writeFileSync(output, ['Surface','Item','Declaration','Runtime','Source',...flags].join(',') + '\n' + records.map(row => row.map(quote).join(',')).join('\n') + '\n')
console.log(revision, paths.length, 'entries', files.size, 'text', rows.length, 'rows')
for (const kind of new Set(rows.map(row => row[0]))) console.log(kind, rows.filter(row => row[0] === kind).length)
