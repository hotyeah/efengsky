// 初始化 D1：建表 + 默认管理员 + 索引，并把已有迁移标记为已应用（可重复执行，不清业务数据）。
// 数据库名自动读取根目录 wrangler.toml 的 database_name。
// 用法：
//   node scripts/d1-init.mjs --local    初始化本地 D1
//   node scripts/d1-init.mjs --remote   初始化远程 D1（需先 npx wrangler login）
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const wranglerBin = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
const remote = process.argv.includes('--remote')
const scope = remote ? '--remote' : '--local'

function readDatabaseName() {
  const file = path.join(root, 'wrangler.toml')
  if (!fs.existsSync(file)) throw new Error('未找到 wrangler.toml，请先配置 Cloudflare D1')
  const match = fs.readFileSync(file, 'utf8').match(/^\s*database_name\s*=\s*["']([^"']+)["']/m)
  if (!match) throw new Error('wrangler.toml 中缺少 database_name，请先配置 D1 绑定')
  return match[1]
}

const DB = readDatabaseName()

function wrangler(args) {
  execFileSync(process.execPath, [wranglerBin, 'd1', 'execute', DB, scope, ...args], {
    stdio: 'inherit',
    cwd: root,
    env: process.env,
  })
}

// schema.sql 为完整基础结构；003 负责默认管理员；009 为完整性索引（均可重复执行）
for (const file of ['db/schema.sql', 'db/migrations/003_auth.sql', 'db/migrations/009_integrity_indexes.sql']) {
  console.log(`execute ${file} (${scope})`)
  wrangler(['--file', path.join(root, file)])
}

// 新库结构已包含全部迁移，写入 schema_migrations 以便后续增量迁移只执行新增文件
const migrations = fs
  .readdirSync(path.join(root, 'db', 'migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const stamp = new Date().toISOString()
const values = migrations
  .map((f) => `('${f.replace(/'/g, "''")}', '${stamp}')`)
  .join(',')
console.log(`mark ${migrations.length} migrations as applied (${scope})`)
wrangler([
  '--command',
  `CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
   INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES ${values};`,
])

console.log(`done (${scope})`)
