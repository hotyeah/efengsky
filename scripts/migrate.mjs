// 数据库迁移运行器：按文件名顺序执行 db/migrations 下未应用的迁移，并记录到 schema_migrations。
// 用法：
//   node scripts/migrate.mjs --local            应用本地未执行的迁移
//   node scripts/migrate.mjs --remote           应用远程未执行的迁移（需先 export CLOUDFLARE_ACCOUNT_ID）
//   node scripts/migrate.mjs --local --baseline 仅把现有迁移标记为已应用（采纳已有库，不重复执行）
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const wranglerBin = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
const migrationsDir = path.join(root, 'db', 'migrations')

// 数据库名从根目录 wrangler.toml 读取，改名后无需改脚本
function readDatabaseName() {
  const file = path.join(root, 'wrangler.toml')
  if (!fs.existsSync(file)) throw new Error('未找到 wrangler.toml，请先配置 Cloudflare D1')
  const match = fs.readFileSync(file, 'utf8').match(/^\s*database_name\s*=\s*["']([^"']+)["']/m)
  if (!match) throw new Error('wrangler.toml 中缺少 database_name，请先配置 D1 绑定')
  return match[1]
}

const DB = readDatabaseName()

const args = process.argv.slice(2)
const remote = args.includes('--remote')
const baseline = args.includes('--baseline')
const scope = remote ? '--remote' : '--local'

function runSql(sql) {
  const out = execFileSync(
    process.execPath,
    [wranglerBin, 'd1', 'execute', DB, scope, '--json', '--command', sql],
    { encoding: 'utf8', cwd: root, env: process.env },
  )
  return JSON.parse(out)
}

function runFile(file) {
  execFileSync(
    process.execPath,
    [wranglerBin, 'd1', 'execute', DB, scope, '--file', file],
    { stdio: 'inherit', cwd: root, env: process.env },
  )
}

runSql('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)')
const appliedRows = runSql('SELECT version FROM schema_migrations')
const applied = new Set((appliedRows[0]?.results ?? []).map((r) => r.version))
const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()

let ran = 0
let baselined = 0
let skipped = 0
for (const f of files) {
  if (applied.has(f)) { skipped++; continue }
  const stamp = new Date().toISOString()
  if (baseline) {
    runSql(`INSERT INTO schema_migrations (version, applied_at) VALUES ('${f}', '${stamp}')`)
    baselined++
    console.log(`baseline  ${f}`)
  } else {
    console.log(`apply     ${f}`)
    runFile(path.join(migrationsDir, f))
    runSql(`INSERT INTO schema_migrations (version, applied_at) VALUES ('${f}', '${stamp}')`)
    ran++
  }
}
console.log(`done (${scope}): applied=${ran} baselined=${baselined} skipped=${skipped}`)
