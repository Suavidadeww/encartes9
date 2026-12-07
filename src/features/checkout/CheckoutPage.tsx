import { useCallback, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowDownRight, ArrowLeft, ArrowUpRight, Check, CircleHelp, ClipboardList, Pencil, Plus, ReceiptText, ScanBarcode, Trash2, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { CatalogDialog } from '../catalog/CatalogDialog'
import { usePageTitle } from '../public/usePageTitle'
import { BarcodeScanner } from './BarcodeScanner'
import type { ScanResult } from './BarcodeScanner'
import { checkoutTotals, expectedTotal, money, parseMoney, parseQuantity, quantityLabel, readCheckout, storeCheckout } from './checkout-data'
import type { CheckoutItem, CheckoutUnit } from './checkout-data'
import './checkout.css'

const empty = { name: '', quantity: '1', unit: 'un' as CheckoutUnit, shelf: '', barcode: '', detail: '' }
const decimalText = (value: number, digits: number) => value.toFixed(digits).replace('.', ',')
const delta = (cents: number) => `${cents > 0 ? '+' : '−'}${money(Math.abs(cents))}`

function CheckoutRow({ item, onEdit, onRemove, onPaid }: {
  item: CheckoutItem
  onEdit: () => void
  onRemove: () => void
  onPaid: (value: number | null) => void
}) {
  const [amount, setAmount] = useState(() => item.paid === null ? '' : decimalText(item.paid / 100, 2))
  const expected = expectedTotal(item)
  const difference = item.paid === null ? null : item.paid - expected
  const invalid = Boolean(amount.trim()) && parseMoney(amount) === null
  return (
    <li className="checkout-row">
      <div className="checkout-product">
        <strong>{item.name}</strong>
        {item.detail && <small>{item.detail}</small>}
        <span>{quantityLabel(item)} × {money(item.shelf)}</span>
        <div className="checkout-product-actions">
          <button type="button" onClick={onEdit} aria-label={`Editar ${item.name}`}><Pencil size={15} aria-hidden="true" /> Editar</button>
          <button type="button" onClick={onRemove} aria-label={`Remover ${item.name}`}><X size={16} aria-hidden="true" /> Remover</button>
        </div>
      </div>
      <div className="checkout-row-total"><span>Total previsto</span><strong>{money(expected)}</strong></div>
      <div className="checkout-row-price">
        <label className="checkout-field"><span>Total no caixa<span className="sr-only"> de {item.name}</span></span>
          <span className="checkout-money">
            <span aria-hidden="true">R$</span>
            <input className="checkout-input" inputMode="decimal" placeholder="0,00" value={amount} maxLength={14}
              aria-invalid={invalid} onChange={event => {
                const value = event.target.value
                setAmount(value)
                onPaid(parseMoney(value))
              }} onBlur={() => {
                const value = parseMoney(amount)
                if (value !== null) setAmount(decimalText(value / 100, 2))
              }} />
          </span>
        </label>
        {invalid && <small className="checkout-error">Informe um valor válido.</small>}
        {!invalid && difference !== null && (
          <p className={`checkout-difference ${difference > 0 ? 'checkout-over' : 'checkout-under'}`}>
            {difference > 0 ? <ArrowUpRight size={16} aria-hidden="true" /> :
              difference < 0 ? <ArrowDownRight size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
            {difference === 0 ? 'Preço confere' : `${money(Math.abs(difference))} a ${difference > 0 ? 'mais' : 'menos'}`}
          </p>
        )}
      </div>
    </li>
  )
}

export default function CheckoutPage() {
  usePageTitle('Conferir preços')
  const [items, setItems] = useState(readCheckout)
  const [draft, setDraft] = useState(empty)
  const [editing, setEditing] = useState<string>()
  const [scanner, setScanner] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [storageWarning, setStorageWarning] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const productInput = useRef<HTMLInputElement>(null)
  const shelfInput = useRef<HTMLInputElement>(null)
  const totals = checkoutTotals(items)
  const compared = items.length - totals.pending

  function updateItems(next: CheckoutItem[]) {
    setItems(next)
    setStorageWarning(!storeCheckout(next))
  }

  function resetDraft() {
    setEditing(undefined)
    setDraft(empty)
    setError('')
  }

  function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = draft.name.trim()
    const quantity = parseQuantity(draft.quantity, draft.unit)
    const shelf = parseMoney(draft.shelf)
    if (!name || quantity === null || shelf === null) {
      setError(!name ? 'Digite o nome do produto.' : quantity === null ? 'Informe uma quantidade válida.' : 'Informe um preço de gôndola válido.')
      return
    }
    const details = { name, quantity, shelf, unit: draft.unit, barcode: draft.barcode || undefined, detail: draft.detail || undefined }
    if (editing) updateItems(items.map(item => item.id === editing ? { ...item, ...details } : item))
    else {
      const item = { ...details, id: crypto.randomUUID(), paid: null }
      updateItems([...items, item])
    }
    resetDraft()
    setMessage(editing ? `Dados de ${name} atualizados.` : `Você adicionou ${name} à lista.`)
    productInput.current?.focus()
  }

  function editItem(item: CheckoutItem) {
    setEditing(item.id)
    setError('')
    setMessage('')
    setDraft({
      name: item.name, quantity: String(item.quantity / 1000).replace('.', ','), unit: item.unit,
      shelf: decimalText(item.shelf / 100, 2), barcode: item.barcode ?? '', detail: item.detail ?? '',
    })
    productInput.current?.focus()
  }

  const receiveProduct = useCallback(({ code, product, message: notice }: ScanResult) => {
    setDraft(previous => ({ ...previous, barcode: code, name: product?.name ?? previous.name, detail: product?.detail ?? '' }))
    setScanner(false)
    setMessage(notice)
    requestAnimationFrame(() => (product ? shelfInput.current : productInput.current)?.focus())
  }, [])

  return (
    <main id="conteudo" tabIndex={-1} className="checkout-page">
      <div className="checkout-wrap">
        <Link to="/" className="checkout-back"><ArrowLeft size={17} aria-hidden="true" /> Voltar aos encartes</Link>

        <div className="checkout-heading">
          <div>
            <h1>Conferir no caixa</h1>
            <p>Compare o preço da gôndola com o valor cobrado.</p>
          </div>
        </div>

        <div className="checkout-layout">
          <div className="checkout-workspace">
            <section className="checkout-entry" aria-labelledby="checkout-entry-title">
              <div className="checkout-section-head">
                <div>
                  <h2 id="checkout-entry-title">{editing ? 'Editar produto' : 'Adicionar produto'}</h2>
                  <p>Digite o nome ou leia o código de barras.</p>
                </div>
                <button type="button" className="checkout-button checkout-secondary checkout-scan" onClick={() => setScanner(true)}>
                  <ScanBarcode size={20} aria-hidden="true" /> Escanear código
                </button>
              </div>

              <form className="checkout-add" onSubmit={addItem}>
                <label className="checkout-field checkout-name">Produto
                  <input ref={productInput} className="checkout-input" placeholder="Ex. leite integral 1 L" required maxLength={100}
                    value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} />
                </label>
                {(draft.detail || draft.barcode) && <p className="checkout-product-detail">
                  {draft.detail}{draft.detail && draft.barcode ? ' / ' : ''}{draft.barcode}
                </p>}
                <label className="checkout-field">Quantidade
                  <input className="checkout-input" inputMode={draft.unit === 'kg' ? 'decimal' : 'numeric'} required maxLength={12}
                    value={draft.quantity} onChange={event => setDraft({ ...draft, quantity: event.target.value })} />
                </label>
                <label className="checkout-field">Unidade
                  <select className="checkout-input" value={draft.unit} onChange={event => {
                    const unit = event.target.value === 'kg' ? 'kg' : 'un'
                    setDraft({ ...draft, unit })
                  }}>
                    <option value="un">Unidade</option>
                    <option value="kg">Quilo</option>
                  </select>
                </label>
                <label className="checkout-field">Preço da gôndola
                  <span className="checkout-money"><span aria-hidden="true">R$</span>
                    <input ref={shelfInput} className="checkout-input" inputMode="decimal" placeholder="0,00" maxLength={14} required
                      value={draft.shelf} onChange={event => setDraft({ ...draft, shelf: event.target.value })} />
                  </span>
                  <span className="checkout-field-hint">Por {draft.unit === 'kg' ? 'quilo' : 'unidade'}</span>
                </label>
                <div className="checkout-submit">
                  {editing && <button className="checkout-button checkout-secondary" type="button" onClick={resetDraft}>Cancelar</button>}
                  <button className="checkout-button checkout-primary" type="submit">
                    {editing ? <Check size={19} aria-hidden="true" /> : <Plus size={19} aria-hidden="true" />}
                    {editing ? 'Salvar produto' : 'Adicionar à lista'}
                  </button>
                </div>
                {error && <p role="alert" className="checkout-error checkout-product-detail">{error}</p>}
              </form>
              {message && <p className="checkout-notice" role="status">{message}</p>}
              {storageWarning && <p className="checkout-error" role="alert">O navegador não conseguiu salvar esta lista para depois.</p>}
            </section>

            <section className="checkout-list" aria-labelledby="checkout-list-title">
              <div className="checkout-section-head checkout-list-head">
                <div>
                  <h2 id="checkout-list-title">Lista de compras</h2>
                  {items.length > 0 && <p>Informe o total do item no caixa, após os descontos.</p>}
                </div>
                {items.length > 0 && <button type="button" className="checkout-clear" onClick={() => setClearing(true)}>
                  <Trash2 size={17} aria-hidden="true" /> Limpar lista
                </button>}
              </div>
              {items.length ? <ul className="checkout-items">
                {items.map(item => (
                  <CheckoutRow key={item.id} item={item} onEdit={() => editItem(item)}
                    onRemove={() => {
                      updateItems(items.filter(entry => entry.id !== item.id))
                      if (editing === item.id) resetDraft()
                      setMessage(`Você removeu ${item.name} da lista.`)
                    }} onPaid={paid => updateItems(items.map(entry => entry.id === item.id ? { ...entry, paid } : entry))} />
                ))}
              </ul> : <div className="checkout-empty">
                <ClipboardList size={26} strokeWidth={1.6} aria-hidden="true" />
                <div><strong>Sua lista está vazia</strong><p>Adicione um produto para começar.</p></div>
              </div>}
            </section>
          </div>

          <aside className="checkout-receipt" aria-labelledby="checkout-receipt-title">
            <div className="checkout-receipt-title">
              <h2 id="checkout-receipt-title">Resumo da compra</h2>
              <ReceiptText size={26} strokeWidth={1.65} aria-hidden="true" />
            </div>
            <dl className="checkout-receipt-values" aria-live="polite" aria-atomic="true">
              <div className="checkout-receipt-main"><dt>Total previsto</dt><dd>{money(totals.expected)}</dd></div>
              <div><dt>Registrado no caixa</dt><dd>{compared ? money(totals.paid) : '—'}</dd></div>
              <div><dt>Itens conferidos</dt><dd>{compared} de {items.length}</dd></div>
              <div className="checkout-receipt-gap">
                <dt>Diferença</dt><dd>{compared ? totals.difference === 0 ? money(0) : delta(totals.difference) : '—'}</dd>
              </div>
            </dl>
            <p className="checkout-receipt-note"><CircleHelp size={16} aria-hidden="true" />
              A diferença considera os itens já conferidos.
            </p>
          </aside>
        </div>
      </div>
      {scanner && <BarcodeScanner onClose={() => setScanner(false)} onResult={receiveProduct} />}
      {clearing && <CatalogDialog title="Limpar lista de compras?" onClose={() => setClearing(false)}>
        <p className="checkout-copy">Os produtos e valores desta compra serão apagados deste navegador.</p>
        <div className="checkout-dialog-actions">
          <button className="checkout-button checkout-secondary" type="button" onClick={() => setClearing(false)}>Cancelar</button>
          <button className="checkout-button checkout-primary" type="button" onClick={() => {
            updateItems([])
            resetDraft()
            setClearing(false)
            setMessage('Lista de compras limpa.')
            requestAnimationFrame(() => productInput.current?.focus())
          }}>Limpar lista</button>
        </div>
      </CatalogDialog>}
    </main>
  )
}
