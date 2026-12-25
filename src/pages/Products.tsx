import { useEffect, useState } from 'react'
import { Tags } from 'lucide-react'
import CrudPage from './CrudPage'
import { Badge } from '../components/ui'
import { CategorySettingsModal } from '../components/CategorySettingsModal'
import { money } from '../lib/format'
import { useAuth } from '../lib/auth'
import {
  DEFAULT_CATEGORIES,
  categoryName,
  categoryTone,
  fetchCategories,
  type ProductCategory,
} from '../lib/categories'

export default function Products() {
  const { perms } = useAuth()
  const [categories, setCategories] = useState<ProductCategory[]>(() =>
    DEFAULT_CATEGORIES.map((c) => ({ ...c })),
  )
  const [categoryOpen, setCategoryOpen] = useState(false)

  useEffect(() => {
    void fetchCategories()
      .then(setCategories)
      .catch(() => {})
  }, [])

  const defaultCategory = categories[0]?.code ?? 'rice'

  return (
    <>
      <CrudPage
        endpoint="products"
        title="产品管理"
        desc="按品类维护产品资料，可自定义产品品类。"
        extraActions={
          perms.update ? (
            <button className="btn-ghost" onClick={() => setCategoryOpen(true)}>
              <Tags size={15} /> 品类管理
            </button>
          ) : undefined
        }
        columns={[
          { key: 'sku', title: '编码', render: (r) => <span className="font-mono text-xs">{r.sku}</span> },
          { key: 'name', title: '名称', render: (r) => <span className="font-medium">{r.name}</span> },
          {
            key: 'category',
            title: '品类',
            render: (r) => (
              <Badge tone={categoryTone(categories, String(r.category))}>
                {categoryName(categories, String(r.category))}
              </Badge>
            ),
          },
          { key: 'unit', title: '单位', render: (r) => String(r.unit) },
          { key: 'price', title: '参考单价(元)', align: 'right', render: (r) => money(Number(r.reference_price)) },
          { key: 'active', title: '状态', render: (r) => <Badge tone={Number(r.is_active) ? 'green' : 'slate'}>{Number(r.is_active) ? '启用' : '停用'}</Badge> },
        ]}
        fields={[
          { key: 'sku', label: '编码', required: true, placeholder: 'RICE' },
          { key: 'name', label: '名称', required: true },
          {
            key: 'category',
            label: '品类',
            type: 'select',
            defaultValue: defaultCategory,
            options: categories.map((c) => ({ value: c.code, label: c.name })),
          },
          { key: 'unit', label: '单位', defaultValue: '包' },
          { key: 'spec', label: '规格' },
          { key: 'reference_price_yuan', label: '参考单价(元)', type: 'number', defaultValue: 0 },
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
        mapToForm={(r) => ({ ...r, reference_price_yuan: Number(r.reference_price) / 100 })}
        mapFromForm={(f) => ({
          ...f,
          reference_price: Math.round(Number(f.reference_price_yuan ?? 0) * 100),
          is_active: Number(f.is_active),
        })}
      />
      {perms.update && (
        <CategorySettingsModal
          open={categoryOpen}
          onClose={() => setCategoryOpen(false)}
          onSaved={setCategories}
        />
      )}
    </>
  )
}
