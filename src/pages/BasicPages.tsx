import CrudPage, { boolBadge } from './CrudPage'

export function Warehouses() {
  return (
    <CrudPage
      endpoint="warehouses"
      title="仓库管理"
      desc="维护工厂、中成套、驻地、在途等仓库。"
      columns={[
        { key: 'code', title: '编码', render: (r) => <span className="font-mono text-xs">{r.code}</span> },
        { key: 'name', title: '名称', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'location', title: '位置', render: (r) => String(r.location ?? '') },
        { key: 'active', title: '状态', render: (r) => boolBadge(r.is_active) },
      ]}
      fields={[
        { key: 'code', label: '编码', required: true },
        { key: 'name', label: '名称', required: true },
        { key: 'location', label: '位置' },
        {
          key: 'is_active',
          label: '状态',
          type: 'select',
          defaultValue: '1',
          options: [
            { value: '1', label: '启用' },
            { value: '0', label: '停用' },
          ],
        },
      ]}
      mapFromForm={(f) => ({ ...f, is_active: Number(f.is_active) })}
    />
  )
}

export function Partners() {
  return (
    <CrudPage
      endpoint="partners"
      title="往来单位"
      desc="客户与供应商档案。"
      columns={[
        { key: 'code', title: '编码', render: (r) => <span className="font-mono text-xs">{r.code}</span> },
        { key: 'name', title: '名称', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'type', title: '类型', render: (r) => (r.type === 'supplier' ? '供应商' : '客户') },
        { key: 'phone', title: '电话', render: (r) => String(r.phone ?? '') },
        { key: 'active', title: '状态', render: (r) => boolBadge(r.is_active) },
      ]}
      fields={[
        { key: 'code', label: '编码', required: true },
        { key: 'name', label: '名称', required: true },
        {
          key: 'type',
          label: '类型',
          type: 'select',
          defaultValue: 'customer',
          options: [
            { value: 'customer', label: '客户' },
            { value: 'supplier', label: '供应商' },
          ],
        },
        { key: 'contact', label: '联系人' },
        { key: 'phone', label: '电话' },
        {
          key: 'is_active',
          label: '状态',
          type: 'select',
          defaultValue: '1',
          options: [
            { value: '1', label: '启用' },
            { value: '0', label: '停用' },
          ],
        },
      ]}
      mapFromForm={(f) => ({ ...f, is_active: Number(f.is_active) })}
    />
  )
}

export function Receivers() {
  return (
    <CrudPage
      endpoint="receivers"
      title="收付款人"
      desc="维护收款人 / 付款人名单，供收款单、付款单选择经手人员。"
      columns={[
        { key: 'name', title: '姓名', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'created_at', title: '创建时间', render: (r) => String(r.created_at ?? '') },
      ]}
      fields={[
        { key: 'name', label: '姓名', required: true, placeholder: '如：张三' },
      ]}
    />
  )
}
