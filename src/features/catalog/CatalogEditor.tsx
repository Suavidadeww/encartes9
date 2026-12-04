import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { SupermarketRow } from '../../types/database'
import type { CatalogKind, CatalogOption, CatalogOptions, EntityInput, EntityRow } from './catalog-data'
import { optionLabel } from './catalog-data'
import { brazilianStates, readCatalogForm, socialLinks, socialNetworks } from './catalog-form'
import { CatalogDialog, inputClass, primaryButton, secondaryButton } from './CatalogDialog'

function Field({ title, children }: { title: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1.5 text-sm font-semibold">{title}{children}</label>
}

function relationChoices(choices: CatalogOption[], selected: string | undefined) {
  return choices.filter(option => option.id === selected || (option.active && !option.deleted_at))
}

function MarketFields({ row, options }: { row?: SupermarketRow; options: CatalogOptions }) {
  const storedLinks = socialLinks(row?.social_links)

  return (
    <>
      <Field title="Cidade">
        <select className={inputClass} name="city_id" defaultValue={row?.city_id ?? ''} required>
          <option value="">Selecione</option>
          {relationChoices(options.cities, row?.city_id).map(city => (
            <option key={city.id} value={city.id}>{optionLabel(city)}{!city.active || city.deleted_at ? ' (inativa)' : ''}</option>
          ))}
        </select>
      </Field>
      <Field title="Categoria">
        <select className={inputClass} name="category_id" defaultValue={row?.category_id ?? ''} required>
          <option value="">Selecione</option>
          {relationChoices(options.categories, row?.category_id).map(category => (
            <option key={category.id} value={category.id}>{category.name}{!category.active || category.deleted_at ? ' (inativa)' : ''}</option>
          ))}
        </select>
      </Field>
      <Field title="URL do logotipo"><input className={inputClass} name="logo_url" type="url" defaultValue={row?.logo_url ?? ''} /></Field>
      <Field title="Site"><input className={inputClass} name="website_url" type="url" defaultValue={row?.website_url ?? ''} /></Field>
      <Field title="Telefone"><input className={inputClass} name="phone" type="tel" defaultValue={row?.phone ?? ''} /></Field>
      <Field title="WhatsApp"><input className={inputClass} name="whatsapp" type="tel" defaultValue={row?.whatsapp ?? ''} /></Field>
      {Object.entries(socialNetworks).map(([key, title]) => (
        <Field key={key} title={title}>
          <input className={inputClass} name={key} type="url" defaultValue={typeof storedLinks[key] === 'string' ? storedLinks[key] : ''} />
        </Field>
      ))}
      <div className="sm:col-span-2">
        <Field title="Endereço físico"><input className={inputClass} name="address" defaultValue={row?.address ?? ''} /></Field>
      </div>
      <div className="sm:col-span-2">
        <Field title="Descrição">
          <textarea className={inputClass} name="description" rows={3} defaultValue={row?.description ?? ''} />
        </Field>
      </div>
    </>
  )
}

export function CatalogEditor({ kind, title, row, options, busy, serverError, onSave, onClose }: {
  kind: CatalogKind
  title: string
  row: EntityRow | null
  options: CatalogOptions
  busy: boolean
  serverError: string | undefined
  onSave: (input: EntityInput) => void
  onClose: () => void
}) {
  const [validationError, setValidationError] = useState<string>()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    const parsed = readCatalogForm(kind, new FormData(event.currentTarget), row)
    if ('error' in parsed) {
      setValidationError(parsed.error)
      return
    }
    setValidationError(undefined)
    onSave(parsed.input)
  }

  return (
    <CatalogDialog title={title} busy={busy} onClose={onClose}>
      <form className="space-y-5" onSubmit={submit} aria-busy={busy}>
        <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
          <Field title="Nome"><input className={inputClass} name="name" defaultValue={row?.name ?? ''} required /></Field>
          <Field title="Endereço na URL">
            <input className={inputClass} name="slug" defaultValue={row?.slug ?? ''} placeholder="Gerado pelo nome se vazio" />
          </Field>
          {kind === 'cities' && (
            <Field title="UF">
              <select className={inputClass} name="state" defaultValue={row && 'state' in row ? row.state : ''} required>
                <option value="">Selecione</option>
                {brazilianStates.map(state => <option key={state}>{state}</option>)}
              </select>
            </Field>
          )}
          {kind === 'categories' && (
            <Field title="Ordem">
              <input className={inputClass} name="sort_order" type="number" step="1" defaultValue={row && 'sort_order' in row ? row.sort_order : 0} required />
            </Field>
          )}
          {kind === 'supermarkets' && <MarketFields options={options} row={row && 'city_id' in row ? row : undefined} />}
          <label className="flex min-h-10 items-center gap-2 text-sm font-semibold sm:col-span-2">
            <input
              className="h-4 w-4 accent-ink"
              type="checkbox"
              name="active"
              defaultChecked={row?.active ?? true}
              disabled={Boolean(row && 'is_default' in row && row.is_default)}
            />
            Ativo no catálogo
            {row && 'is_default' in row && row.is_default && (
              <>
                <input name="active" type="hidden" value="true" />
                <span className="text-muted">(cidade padrão)</span>
              </>
            )}
          </label>
        </fieldset>
        {(validationError || serverError) && <p role="alert" className="text-sm font-semibold text-red-800">{validationError ?? serverError}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={secondaryButton} disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="submit" className={primaryButton} disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </CatalogDialog>
  )
}
