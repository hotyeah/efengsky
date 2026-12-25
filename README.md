# efengsky 进销存

> 全免费的轻量级进销存管理系统：采购入库、销售出库、仓库调拨、收付款核销、应收应付、库存查询与流水、经营报表、单据打印、自动备份、角色权限，一套系统全部覆盖。
>
> **服务器 0 元、域名 0 元**：整套系统跑在 Cloudflare 免费套餐上（Pages + Pages Functions + D1 + 定时 Worker），不用买服务器、不用备案，访问地址直接用免费的 `*.pages.dev` 子域名，浏览器打开就能用，手机 / 平板自适应。

![License](https://img.shields.io/badge/license-MIT-green.svg)
![Cloudflare Pages](https://img.shields.io/badge/deploy-Cloudflare%20Pages-orange.svg)
![React](https://img.shields.io/badge/React-18-61dafb.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6.svg)
![Hono](https://img.shields.io/badge/API-Hono%204-e3603d.svg)
![D1](https://img.shields.io/badge/Database-Cloudflare%20D1-f38020.svg)

**在线演示**：<https://efengsky.us.ci>（备用 <https://efengsky.pages.dev>）　账号 `admin` / `Admin@2026`（演示数据为一家日用百货贸易公司 6 个月的模拟业务：3 个仓库、22 个产品、150 张单据）

> **English**: efengsky is a free, open-source (MIT) inventory management system for small trading businesses. It runs entirely on Cloudflare's free tier — Pages (static hosting), Pages Functions (API), D1 (SQLite) and a Cron Worker (auto backup) — with zero server cost and a free `*.pages.dev` domain. The UI is in Simplified Chinese.

## 为什么选它

- **全免费，真的 0 成本**：不需要服务器、不需要买域名、不需要备案。Cloudflare Pages 托管前端、Pages Functions 跑后端、D1 存数据、Cron Worker 每天自动备份，全部在免费额度内；访问地址直接用免费的 `https://<项目名>.pages.dev`（想用自己的域名再单独购买绑定即可）。
- **操作简单，贴合一般商贸流程**：基础资料 → 采购入库 → 销售出库 → 仓库调拨 → 收付款核销 → 应收应付 → 报表，一张单据三步录完。不是演示 Demo，而是能直接用的完整闭环。
- **选出库商品，直接告诉你哪个仓库有货**：出库单选中产品后，明细行下方立刻列出各仓库的可用库存（如「总仓 197 瓶 / 南区仓 3 瓶」），点一下仓库标签就设为该行发货仓；底部还会按仓库汇总显示「全部有货 / 有货但不足 / 部分有货 / 无货」。
- **收付款核销很好用**：一张收款单 / 付款单对应一笔银行流水；选择单据后自动带入全部未收 / 未付明细，支持部分核销、一单核销多张单据、一张单据多次收款，已分配金额与银行金额的差额实时提示，保存后应收应付自动更新。
- **鼠标悬停就能看明细**：列表里的单号不用点开，鼠标放上去就弹出商品明细（数量、单价、金额、未收 / 未付、已收 / 已付），双击直接进入单据。
- **导航随你的习惯**：顶部横向菜单与左侧边栏一键切换（页头右侧按钮），并按用户记住选择；侧栏可收起，移动端自动变成抽屉。
- **数据自己掌握**：业务数据存在你自己的 Cloudflare D1 中；支持完整 JSON 备份导出 / 恢复，并自带每天 03:00 自动备份（数据无变化自动跳过，最多保留 30 份）。
- **财务级严谨**：
  - 金额统一以「分」存储，杜绝浮点误差；
  - 出入库、调拨、改单、删单在单个 D1 事务（batch）内完成库存与流水更新，库存不足直接拒绝；
  - 调拨单成对维护（调拨出库 + 调拨入库），禁止单边修改；
  - 收款 / 付款按明细行核销，支持部分收款、多单合并核销。
- **内置安全**：PBKDF2 密码哈希、会话令牌哈希存储、登录失败锁定、三类角色权限（服务端强制校验）、CSP 等安全响应头、操作日志。
- **现代体验**：React 18 + Tailwind 的清爽界面、路由懒加载、ECharts 仪表盘、产品 × 仓库库存矩阵、Excel 导出、单据打印、手机 / 平板自适应。
- **易扩展**：前后端 TypeScript 全栈；Hono 路由按业务模块拆分；D1 迁移脚本版本化管理；单元测试覆盖核心逻辑与权限矩阵。

## 界面预览

| 仪表盘（顶部导航） | 库存查询（产品 × 仓库汇总矩阵） |
|---|---|
| ![仪表盘](docs/screenshots/dashboard.png) | ![库存查询](docs/screenshots/inventory.png) |

| 新增出库单：选商品即提示哪个仓库有货 | 收款核销：自动带入未收明细，差额实时提示 |
|---|---|
| ![出库单](docs/screenshots/stock-out.png) | ![收款核销](docs/screenshots/payments.png) |

| 单号悬停弹出明细单据 | 左侧边栏导航（与顶部菜单一键切换） |
|---|---|
| ![悬停明细](docs/screenshots/hover.png) | ![左侧导航](docs/screenshots/nav-side.png) |

## 业务流程

```text
基础资料（产品 / 仓库 / 往来单位 / 收付款人 / 品类）
   ↓
采购入库（入库单：采购 / 期初 / 退货 / 调整，明细行可独立选入库仓）
   ↓
销售出库（出库单：销售 / 赠品，选商品即提示各仓库存，明细行独立选发货仓）
   ↓
仓库调拨（总仓 ↔ 分仓，自动生成成对的调拨出库单 + 调拨入库单）
   ↓
收付款核销（收款管理 / 应付管理：按银行流水登记，按明细行核销未收 / 未付）
   ↓
应收查询 / 应付查询（按单据、明细、客户 / 供应商查看已收已付与结算状态）
   ↓
库存查询 / 库存流水 / 采购查询 / 销售查询 / 仪表盘
```

## 功能概览

### 仪表盘
- 总库存分仓、本月销售、累计销售与回款率、应收余额等 KPI
- 各月销售数量 / 金额趋势、各产品累计销售与当前库存
- 当前库存矩阵（产品 × 仓库，自动合计，负数红色提示）
- 最近出库单，单号悬停可看明细，双击直接打开单据

### 基础资料
产品管理（编码、规格、单位、参考单价）、仓库管理、往来单位（客户 / 供应商）、收付款人、品类管理（可自定义名称与颜色）。

### 业务单据
- **出库单**：销售 / 赠品出库，明细行可独立选择发货仓库，支持编辑、删除、打印；选择产品后提示各仓库可用库存，点仓库标签即可定为发货仓
- **入库单**：采购 / 期初 / 退货 / 调整入库，明细行可独立选择入库仓库
- **仓库调拨**：一次生成成对的调拨出库单 + 调拨入库单，两边库存同步更新
- **收款管理 / 应付管理**：按银行流水登记收付款单，对出库 / 入库明细行核销，支持部分核销、一单核销多张单据
- **应收查询 / 应付查询**：按单据、按明细、按客户 / 供应商查看已收已付金额与结算状态

### 查询与报表
- **库存查询**：默认「汇总表」产品 × 仓库矩阵，可切换「明细表」；筛选条件对两种视图同时生效；导出跟随当前视图（汇总表导出带合计行的矩阵，明细表导出明细）
- **库存流水**：按产品 / 仓库 / 日期追溯每一笔出入库与结存
- **采购查询 / 销售查询**：按日期、产品、客户 / 供应商、仓库统计数量与金额

### 打印与导出
- 出库单、入库单、调拨单打印，支持打印设置（纸张、显示项、公司抬头、签字栏）
- 列表与库存数据一键导出 Excel（`.xlsx`）

### 数据备份与恢复
- 手动导出完整 JSON 备份；上传备份文件恢复（覆盖业务数据，保留账号与备份元数据）
- **自动备份 Worker**：每天北京时间 03:00 生成快照；数据无变化时按 SHA-256 指纹自动跳过；保留最近 30 份；支持下载、一键恢复、删除、立即备份
- **操作日志**：记录关键操作与操作人，保留最近 5 天

### 用户与权限

| 能力 | 管理员 admin | 录入 operator | 查看 viewer |
|---|:---:|:---:|:---:|
| 查看、查询、下载、打印 | ✅ | ✅ | ✅ |
| 新增单据与基础资料 | ✅ | ✅ | ❌ |
| 修改、删除单据与资料 | ✅ | ❌ | ❌ |
| 立即备份 | ✅ | ✅ | ❌ |
| 从备份恢复、删除备份 | ✅ | ❌ | ❌ |
| 用户管理 | ✅ | ❌ | ❌ |

- 权限由服务端中间件按「HTTP 方法 + 路径」统一校验，前端隐藏无权限入口仅作体验优化
- 管理员保护：不能停用 / 删除自己、不能修改自己的角色、至少保留一名启用的管理员
- 停用账号或重置密码后立即吊销该用户全部会话

### 安全与稳定性
- PBKDF2-SHA256（10 万次迭代）密码哈希；会话令牌只存 SHA-256 哈希
- Cookie 采用 `HttpOnly` + `SameSite=Lax` + `Secure`；登录失败次数限制与临时锁定
- 安全响应头：CSP、X-Frame-Options、nosniff、Referrer-Policy、Permissions-Policy
- 分包加载失败自动恢复：发版后旧页面自动刷新一次拉取最新资源，避免白屏
- 单元测试覆盖备份 / 恢复 / 自动备份核心逻辑与权限矩阵

## 技术架构

```text
┌────────────────────────────────────────────┐
│  浏览器：React 18 + Vite + Tailwind CSS     │
│  ECharts · ExcelJS · lucide-react          │
└───────────────────┬────────────────────────┘
                    │ /api/*
┌───────────────────▼────────────────────────┐
│  Cloudflare Pages Functions                │
│  functions/api/[[route]].ts → Hono 4       │
│  鉴权中间件 · 权限矩阵 · 业务路由             │
└─────────┬───────────────────────┬──────────┘
          │                       │
┌─────────▼─────────┐   ┌─────────▼──────────────┐
│ Cloudflare D1     │◀──┤ 定时 Worker             │
│ SQLite（表 + 视图）│   │ 每天 03:00 自动备份      │
└───────────────────┘   └────────────────────────┘
```

| 层次 | 技术选型 |
|---|---|
| 前端 | React 18、TypeScript、Vite 6、Tailwind CSS、react-router-dom v6（路由懒加载） |
| 图表 / 导出 | ECharts、ExcelJS（动态导入） |
| 后端 | Cloudflare Pages Functions、Hono 4、zod 校验 |
| 数据库 | Cloudflare D1（SQLite），显式 ID 序列 + 视图统计 + 事务批量写入 |
| 定时任务 | 独立 Worker（Cron `0 19 * * *` UTC），与 Pages 共用同一 D1 |
| 测试 | Node 内置测试运行器 + `tsx` + `node:sqlite` |

## 完全免费：用到的 Cloudflare 免费额度

| 服务 | 用途 | Workers Free 免费额度（以官方最新为准） |
|---|---|---|
| Cloudflare Pages | 托管前端静态资源 | 静态请求不限量、带宽免费；500 次构建/月；100 个项目；每个项目 100 个自定义域名 |
| Cloudflare Pages Functions / Workers | 后端 API 与定时备份 | 100,000 次请求/天；10 ms CPU/次；静态资源请求不计费 |
| Cloudflare D1 | SQLite 数据库 | 5 GB 存储；500 万行读取/天；10 万行写入/天；10 个数据库 |
| `*.pages.dev` 子域名 | 默认访问地址 | 免费；绑定自有域名不额外收费（域名本身费用另计） |

> 免费额度对中小团队日常使用（每天几百到几千次操作）绰绰有余。超出后 D1 当日读写会被限流（不会自动扣费），次日 UTC 0 点重置；如需更高额度可升级 Workers Paid（$5/月）。额度整理自 Cloudflare 官方文档（2026-10），请以官网最新为准。

## 快速部署到 Cloudflare

前置条件：Cloudflare 账号、Node.js 20+（运行单元测试需 Node 22.5+）、npm。

```bash
# 1. 获取代码并安装依赖
git clone https://github.com/hotyeah/efengsky.git
cd efengsky
npm install

# 2. 登录 Cloudflare（会打开浏览器授权）
npx wrangler login

# 3. 创建 D1 数据库
npx wrangler d1 create efengsky-db
```

把上一步返回的 `database_id` 填入 `wrangler.toml` 和 `worker/wrangler.toml` 的 `database_id` 字段。
`name`（Pages 项目名，需全球唯一）和 `database_name` 都可以改成你喜欢的名字，两个配置文件保持一致即可，脚本会自动读取 `wrangler.toml` 中的数据库名。

```bash
# 4. 初始化线上数据库（建表 + 默认管理员 + 记录迁移版本）
npm run db:remote

# 5. 创建 Pages 项目并部署（项目名需与 wrangler.toml 的 name 一致）
npx wrangler pages project create efengsky --production-branch=main
npm run deploy -- --branch=main
```

部署完成后访问 `https://<你的项目名>.pages.dev`，使用默认管理员 `admin` / `Admin@2026` 登录。
**首次登录后请立即修改密码**（右上角钥匙图标）。

```bash
# 6.（可选）部署自动备份 Worker：每天北京时间 03:00 自动备份
npm run backup:deploy
```

> 自动备份 Worker 与 Pages 共用同一个 D1，请确认 `worker/wrangler.toml` 中的 `database_name` / `database_id` 与根目录一致。
> 以后每次升级代码：如有新增迁移先执行 `npm run db:migrate:remote`，再执行 `npm run deploy -- --branch=main`。

### 使用 Git 集成自动部署（可选）
在 Cloudflare Dashboard → Workers & Pages → 创建 Pages 项目 → 连接你的 GitHub 仓库，构建命令填 `npm run build`，输出目录填 `dist`。
注意：Git 集成构建直接读取仓库里的 `wrangler.toml`，需要先把真实的 `database_id` 写入仓库；如果希望仓库保持模板状态，使用上面的命令行部署即可。

### 自定义域名（可选）
Pages 项目 → 自定义域 → 添加你的域名并按提示配置 DNS，HTTPS 证书自动签发。

## 演示数据

`scripts/seed-demo.mjs` 会通过系统自身的 API，模拟一家经营日用百货的贸易公司 6 个月（2026-07 ~ 2026-12）的完整业务数据：3 个仓库（总仓 / 北区仓 / 南区仓）、4 个品类（日用品 / 食品 / 粮油 / 饮料）、22 个产品、5 个供应商、10 个客户、3 个收付款人；每月 20~30 张单据（采购入库、销售出库、仓库调拨、促销赠品，7 月另含 3 张期初入库），并按账期生成收款核销与付款核销，未收未付部分形成应收 / 应付余额。

```bash
# 1. 清空业务数据（保留账号、会话与自动备份）
npx wrangler d1 execute efengsky-db --remote --file=db/demo-reset.sql
# 2. 生成演示数据（可用 BASE_URL 指向本地 API，SEED 更换随机种子）
npm run demo:seed
```

> 脚本使用固定随机种子，相同种子生成相同业务数据；目标库已有产品时会拒绝执行，避免重复写入。

## 本地开发

```bash
npm install
npm run d1:init    # 初始化本地 D1（建表 + 默认管理员）
npm run dev        # 同时启动 API(8801) 与前端(5173)
```

浏览器打开 <http://localhost:5173>，默认账号 `admin` / `Admin@2026`（仅用于本地开发）。
前端通过 Vite 代理将 `/api` 转发到本地 Pages Functions，本地 D1 数据保存在 `.wrangler/state`。

## 常用命令

| 命令 | 说明 |
|---|---|
| `npm run dev` | 同时启动本地 API 与前端 |
| `npm run dev:api` / `npm run dev:web` | 单独启动后端 / 前端 |
| `npm run d1:init` | 初始化本地 D1（可重复执行，不清业务数据） |
| `npm run db:migrate` | 应用本地未执行的增量迁移 |
| `npm run db:remote` | 初始化远程 D1（建表 + 默认管理员 + 记录迁移） |
| `npm run db:migrate:remote` | 应用远程未执行的增量迁移 |
| `npm run deploy -- --branch=main` | 构建并部署到 Cloudflare Pages |
| `npm run backup:dev` | 本地调试自动备份 Worker |
| `npm run backup:deploy` | 部署自动备份 Worker |
| `npm run demo:seed` | 通过线上 API 生成 6 个月日用百货演示数据（先执行 `db/demo-reset.sql` 清空） |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm run build` | 类型检查 + 生产构建到 `dist/` |
| `npm test` | 运行单元测试（需 Node 22.5+） |

## 目录结构

```text
efengsky/
├── functions/api/[[route]].ts   # Pages Functions 入口，转发到 Hono 应用
├── server/                      # 后端（Hono + D1）
│   ├── app.ts                   # 应用入口、鉴权中间件、路由注册
│   ├── auth.ts                  # 会话登录、PBKDF2 密码哈希、登录限流
│   ├── permissions.ts           # 角色权限矩阵与请求归类
│   ├── backup-core.ts           # 备份/恢复/自动备份核心（Pages 与 Worker 共用）
│   ├── db.ts / audit.ts         # D1 工具、库存事务、操作日志
│   └── routes/                  # 业务路由（单据、收付款、查询、报表、备份、用户等）
├── worker/                      # 自动备份定时 Worker（Cron）
├── src/                         # 前端（React 18 + TypeScript + Tailwind）
│   ├── pages/                   # 仪表盘、出入库、调拨、收付款、库存、备份、用户管理等
│   ├── components/              # 通用表格/弹窗/库存矩阵/悬停明细/打印/错误边界等
│   └── lib/                     # API 封装、权限、导出、打印、图表主题、分包恢复
├── db/
│   ├── schema.sql               # 完整表结构与视图
│   ├── migrations/              # 增量迁移脚本（001~017）
│   └── demo-reset.sql           # 清空业务数据（用于重置演示数据）
├── scripts/                     # 初始化、迁移与演示数据脚本
├── tests/                       # 单元测试（备份核心、权限矩阵）
├── public/_headers              # 安全响应头与静态资源缓存策略
├── docs/screenshots/            # README 截图
├── docs/donate/                 # 赞赏码（支付宝 / 微信）
├── wrangler.toml                # Cloudflare Pages + D1 配置模板
└── LICENSE
```

## 数据备份与恢复

- 完整备份为 JSON，包含所有业务表；不包含账号、会话与备份快照本身。
- 恢复会覆盖当前业务数据（保留账号密码及备份元数据），操作前需二次确认；建议恢复前先导出一份完整备份。
- 自动备份每天 03:00（北京时间）运行，若业务数据指纹（SHA-256）与上一份相同则跳过，最多保留 30 份。
- 备份/恢复核心逻辑在 `server/backup-core.ts`，由 Pages Functions 与定时 Worker 共用，并有单元测试覆盖。

## 测试

```bash
npm test
```

当前共 55 个用例：备份/恢复/自动备份核心逻辑，以及角色权限矩阵与接口归类。

## 常见问题

- **忘记管理员密码怎么办？** 可在 Cloudflare Dashboard 的 D1 控制台把 `users` 表中该账号的 `password_hash` 替换为默认管理员哈希（见 `db/migrations/003_auth.sql`，对应密码 `Admin@2026`），登录后立即修改密码。
- **免费额度会用完吗？** 正常使用很难用完；超出后 D1 当日读写会被限流，次日 UTC 0 点自动重置，不会产生费用。
- **支持多仓库、小数数量吗？** 支持多仓库，明细行可独立选择仓库；数量为 `REAL`，可记录小数（如公斤）。
- **数据量大了会慢吗？** 已为高频查询建立索引，免费额度 5 GB 存储足够存放几十万行单据记录。
- **页面提示「系统已更新，正在加载最新版本…」？** 发版后旧页面检测到分包加载失败会自动刷新一次以加载新版本，属于正常现象。

## 请作者喝杯咖啡

efengsky 完全免费、核心功能不锁，也不会弹窗要打赏。如果它帮你省了时间、省了钱，欢迎自愿请作者喝杯咖啡（完全自愿，不影响任何功能）。

| 支付宝 | 微信支付 |
|:---:|:---:|
| <img src="docs/donate/alipay.jpg" alt="支付宝收款码" width="260" /> | <img src="docs/donate/wechat.jpg" alt="微信收款码" width="260" /> |

> 扫码时请核对收款人姓名，谨防扫错。感谢每一份支持，也欢迎直接点个 Star ⭐。
> 可以为你定制开发你想要的功能，请联系我QQ；21025793

## 参与贡献

欢迎提交 Issue 和 Pull Request。提交前请先运行 `npm run typecheck` 与 `npm test`。

## License

[MIT](LICENSE) © efengsky contributors
