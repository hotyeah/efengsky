import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { money, num } from '../lib/format'
import type { PrintConfig, PrintDocData } from '../lib/print'

export function DocPrintSheet({ doc, config }: { doc: PrintDocData; config: PrintConfig }) {
  const infoFields: [string, string][] =
    doc.kind === 'stock_in'
      ? [
          ['入库类型', doc.typeLabel],
          ['入库仓库', doc.warehouseName],
          [doc.counterpartyLabel, doc.counterpartyName],
          ['联系人/电话', doc.counterpartyContact || '—'],
        ]
      : [
          ['业务类型', doc.typeLabel],
          ['发货仓库', doc.warehouseName],
          [doc.counterpartyLabel, doc.counterpartyName],
          ['联系人/电话', doc.counterpartyContact || '—'],
        ]
  const signers = doc.kind === 'stock_in' ? config.stock_in_signers : config.stock_out_signers

  return (
    <div className="doc-print-root">
      <div className="doc-print-sheet">
        {config.company_name && <div className="doc-print-company">{config.company_name}</div>}
        {config.company_contact && <div className="doc-print-contact">{config.company_contact}</div>}
        <h1 className="doc-print-title">{doc.title}</h1>
        <div className="doc-print-meta">
          <span><b>单号：</b>{doc.isNew ? '保存后生成' : (doc.docNo || '—')}</span>
          <span><b>日期：</b>{doc.occurDate || '—'}</span>
        </div>
        <div className="doc-print-info">
          {infoFields.map(([label, value]) => (
            <div key={label}><b>{label}：</b>{value || '—'}</div>
          ))}
        </div>
        <table className="doc-print-table">
          <colgroup>
            <col style={{ width: '5%' }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '10%' }} />
            <col style={{ width: '6%' }} />
            <col style={{ width: '10%' }} />
            <col style={{ width: '8%' }} />
            <col style={{ width: '10%' }} />
            <col style={{ width: '12%' }} />
            <col style={{ width: '19%' }} />
          </colgroup>
          <thead>
            <tr>
              <th>序号</th>
              <th>产品名称</th>
              <th>规格</th>
              <th>单位</th>
              <th>{doc.kind === 'stock_out' ? '发货仓' : '入库仓'}</th>
              <th>数量</th>
              <th>单价(元)</th>
              <th>金额(元)</th>
              <th>备注</th>
            </tr>
          </thead>
          <tbody>
            {doc.items.map((it, idx) => (
              <tr key={idx}>
                <td className="doc-center">{idx + 1}</td>
                <td>{it.name}</td>
                <td>{it.spec || '—'}</td>
                <td className="doc-center">{it.unit || '—'}</td>
                <td>{it.warehouseName || '—'}</td>
                <td className="doc-right">{num(it.quantity)}</td>
                <td className="doc-right">{money(Math.round(it.unitPriceYuan * 100))}</td>
                <td className="doc-right">{money(it.amountCents)}</td>
                <td>{it.remark}</td>
              </tr>
            ))}
            <tr className="doc-print-total-row">
              <td colSpan={5} className="doc-right doc-strong">合计</td>
              <td className="doc-right doc-strong">{num(doc.totalQuantity)}</td>
              <td />
              <td className="doc-right doc-strong">{money(doc.totalAmountCents)}</td>
              <td />
            </tr>
          </tbody>
        </table>
        {doc.remark && <div className="doc-print-remark"><b>备注：</b>{doc.remark}</div>}
        {config.footer_note && <div className="doc-print-note">{config.footer_note}</div>}
        {config.show_signers && signers.length > 0 && (
          <div className="doc-print-signers">
            {signers.map((label, idx) => (
              <div key={`${label}-${idx}`} className="doc-print-signer">
                <span>{label}：</span>
                <span className="doc-print-signer-line" />
              </div>
            ))}
          </div>
        )}
        <div className="doc-print-printed-at">打印时间：{doc.printedAt}</div>
      </div>
    </div>
  )
}

/**
 * 打印当前单据快照：Portal 渲染到 body，等渲染完成后调用浏览器打印。
 * 打印期间给 body 加 printing-doc，打印样式只输出单据、隐藏主界面。
 */
export function useDocPrint(config: PrintConfig) {
  const [doc, setDoc] = useState<PrintDocData | null>(null)

  useEffect(() => {
    if (!doc) return
    let cleaned = false
    let fallbackTimer = 0
    function cleanup() {
      if (cleaned) return
      cleaned = true
      window.clearTimeout(fallbackTimer)
      window.removeEventListener('afterprint', onAfterPrint)
      document.body.classList.remove('printing-doc')
      setDoc(null)
    }
    function onAfterPrint() {
      cleanup()
    }

    document.body.classList.add('printing-doc')
    window.addEventListener('afterprint', onAfterPrint)

    // 等 Portal 渲染出打印内容后再唤起打印对话框
    const printTimer = window.setTimeout(() => {
      window.print()
      // 个别浏览器不触发 afterprint，打印返回后延迟清理
      fallbackTimer = window.setTimeout(cleanup, 60000)
    }, 80)

    return () => {
      cleaned = true
      window.clearTimeout(printTimer)
      window.clearTimeout(fallbackTimer)
      window.removeEventListener('afterprint', onAfterPrint)
      document.body.classList.remove('printing-doc')
    }
  }, [doc])

  const printNode: ReactNode = doc
    ? createPortal(<DocPrintSheet doc={doc} config={config} />, document.body)
    : null

  return { print: setDoc, printNode }
}
