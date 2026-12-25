import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  ROLES,
  can,
  normalizeRole,
  permissionForRequest,
  type Permission,
  type Role,
} from '../server/permissions'

const ALL: Permission[] = ['read', 'create', 'update', 'delete', 'restore', 'backup', 'manage_users']

describe('角色权限矩阵', () => {
  it('管理员拥有全部权限', () => {
    for (const p of ALL) assert.equal(can('admin', p), true, p)
  })

  it('录入可查看、新增、执行备份，但不能修改、删除、恢复或管理用户', () => {
    assert.equal(can('operator', 'read'), true)
    assert.equal(can('operator', 'create'), true)
    assert.equal(can('operator', 'backup'), true)
    assert.equal(can('operator', 'update'), false)
    assert.equal(can('operator', 'delete'), false)
    assert.equal(can('operator', 'restore'), false)
    assert.equal(can('operator', 'manage_users'), false)
  })

  it('查看仅可读取，其余权限全部拒绝', () => {
    assert.equal(can('viewer', 'read'), true)
    for (const p of ALL.filter((x) => x !== 'read')) {
      assert.equal(can('viewer', p), false, p)
    }
  })

  it('未知或缺失角色按最小权限的「查看」处理', () => {
    assert.equal(normalizeRole('operator'), 'operator')
    assert.equal(normalizeRole('admin'), 'admin')
    assert.equal(normalizeRole('root'), 'viewer')
    assert.equal(normalizeRole(undefined), 'viewer')
    assert.equal(normalizeRole(null), 'viewer')
    assert.deepEqual([...ROLES], ['admin', 'operator', 'viewer'])
  })
})

describe('请求权限归类', () => {
  const cases: [string, string, ReturnType<typeof permissionForRequest>][] = [
    ['GET', '/api/health', 'public'],
    ['POST', '/api/auth/login', 'public'],
    ['POST', '/api/auth/logout', 'self'],
    ['POST', '/api/auth/password', 'self'],
    ['GET', '/api/auth/me', 'read'],
    ['GET', '/api/products', 'read'],
    ['GET', '/api/stock-outs/12', 'read'],
    ['GET', '/api/backup', 'read'],
    ['GET', '/api/users', 'manage_users'],
    ['POST', '/api/users', 'manage_users'],
    ['PUT', '/api/users/2', 'manage_users'],
    ['DELETE', '/api/users/2', 'manage_users'],
    ['POST', '/api/products', 'create'],
    ['POST', '/api/stock-outs', 'create'],
    ['POST', '/api/vouchers', 'create'],
    ['POST', '/api/transfers', 'create'],
    ['POST', '/api/auto-backups/run', 'backup'],
    ['POST', '/api/restore', 'restore'],
    ['POST', '/api/auto-backups/3/restore', 'restore'],
    ['PUT', '/api/products/1', 'update'],
    ['PUT', '/api/print-settings', 'update'],
    ['PATCH', '/api/products/1', 'update'],
    ['DELETE', '/api/stock-outs/1', 'delete'],
    ['DELETE', '/api/auto-backups/3', 'delete'],
  ]
  for (const [method, path, expected] of cases) {
    it(`${method} ${path} -> ${expected}`, () => {
      assert.equal(permissionForRequest(method, path), expected)
    })
  }

  it('录入与查看的写操作权限判定符合需求', () => {
    const check = (role: Role, method: string, path: string) => {
      const need = permissionForRequest(method, path)
      return need === 'public' || need === 'self' || can(role, need)
    }
    // 录入：可新增、可执行备份；不可修改、删除、恢复、管理用户
    assert.equal(check('operator', 'POST', '/api/stock-outs'), true)
    assert.equal(check('operator', 'POST', '/api/auto-backups/run'), true)
    assert.equal(check('operator', 'PUT', '/api/stock-outs/1'), false)
    assert.equal(check('operator', 'DELETE', '/api/stock-outs/1'), false)
    assert.equal(check('operator', 'POST', '/api/restore'), false)
    assert.equal(check('operator', 'POST', '/api/auto-backups/1/restore'), false)
    assert.equal(check('operator', 'GET', '/api/users'), false)
    // 查看：只读、下载、打印（打印走 GET 配置）；不可新增
    assert.equal(check('viewer', 'GET', '/api/stock-outs'), true)
    assert.equal(check('viewer', 'GET', '/api/backup'), true)
    assert.equal(check('viewer', 'GET', '/api/print-settings'), true)
    assert.equal(check('viewer', 'POST', '/api/stock-outs'), false)
    assert.equal(check('viewer', 'POST', '/api/vouchers'), false)
    assert.equal(check('viewer', 'POST', '/api/auto-backups/run'), false)
  })
})
