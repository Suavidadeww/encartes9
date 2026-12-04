import type { AdminSupabase } from '../../lib/admin-supabase'
import { inputClass } from '../catalog/CatalogDialog'
import { EditorForm } from '../catalog/EditorForm'
import { positionLabel } from './ad-config'
import { campaignStatuses, financialLabel, financialStatuses, localDate, parseLink, readText, saveCampaign, statusLabel } from './ad-admin-data'
import type { Advertiser, AdvertiserFields, Campaign, SponsoredSlot } from './ad-admin-data'

const advertiserFields = [
  { key: 'name', label: 'Nome', type: 'text', required: true, max: 150 },
  { key: 'logo_url', label: 'URL do logotipo', type: 'url', max: 2048 },
  { key: 'phone', label: 'Telefone', type: 'tel', max: 40 },
  { key: 'email', label: 'E-mail', type: 'email', max: 254 },
  { key: 'contact_name', label: 'Pessoa de contato', type: 'text', max: 150 },
  { key: 'website_url', label: 'Endereço do site', type: 'url', max: 2048 },
] as const

export function AdvertiserEditor({ client, advertiser, onSaved, onClose }: {
  client: AdminSupabase; advertiser?: Advertiser; onSaved: () => void; onClose: () => void
}) {
  async function save(form: FormData) {
    const fields: AdvertiserFields = {
      name: readText(form, 'name'), logo_url: parseLink(readText(form, 'logo_url')),
      phone: readText(form, 'phone') || null, email: readText(form, 'email') || null,
      contact_name: readText(form, 'contact_name') || null, website_url: parseLink(readText(form, 'website_url')),
      notes: readText(form, 'notes') || null, active: form.has('active'),
    }
    if (!fields.name) throw new Error('Informe o nome do anunciante.')
    const mutation = advertiser
      ? client.from('advertisers').update(fields).eq('id', advertiser.id).eq('updated_at', advertiser.updated_at).is('deleted_at', null)
      : client.from('advertisers').insert(fields)
    const { data, error } = await mutation.select('id').maybeSingle()
    if (error || !data) throw new Error('Não foi possível salvar o anunciante. Reabra o cadastro e tente novamente.')
    onSaved()
  }

  return (
    <EditorForm title={advertiser ? 'Editar anunciante' : 'Novo anunciante'} onSave={save} onClose={onClose}>
      {advertiserFields.map(field => (
        <label key={field.key} className="block">{field.label}
          <input className={inputClass} type={field.type} name={field.key} defaultValue={advertiser?.[field.key] ?? ''}
            required={field.key === 'name'} maxLength={field.max} />
        </label>
      ))}
      <label className="block">Observações
        <textarea className={inputClass} name="notes" defaultValue={advertiser?.notes ?? ''} maxLength={4000} />
      </label>
      <label className="flex min-h-10 items-center gap-2"><input type="checkbox" name="active" defaultChecked={advertiser?.active ?? true} />Anunciante ativo</label>
    </EditorForm>
  )
}

export function CampaignEditor({ client, campaign, advertisers, spaces, markets, onSaved, onClose }: {
  client: AdminSupabase; campaign?: Campaign; advertisers: Advertiser[]; spaces: SponsoredSlot[];
  markets: { id: string; name: string }[]; onSaved: () => void; onClose: () => void
}) {
  return (
    <EditorForm title={campaign ? 'Editar campanha' : 'Nova campanha'} onClose={onClose}
      onSave={async form => { await saveCampaign(client, campaign, form); onSaved() }}>
      <label className="block">Nome
        <input className={inputClass} name="name" required maxLength={150} defaultValue={campaign?.name} />
      </label>
      <label className="block">Anunciante
        <select className={inputClass} name="advertiser_id" required defaultValue={campaign?.advertiser_id ?? ''}>
          <option value="">Escolha um anunciante</option>
          {advertisers.map(item => (
            <option key={item.id} value={item.id}>{item.name}{item.active ? '' : ' (inativo)'}</option>
          ))}
        </select>
      </label>
      <label className="block">Posição
        <select className={inputClass} name="slot_id" required defaultValue={campaign?.slot_id ?? ''}>
          <option value="">Escolha uma posição</option>
          {spaces.map(item => <option key={item.id} value={item.id}>{positionLabel[item.position]}{item.enabled ? '' : ' (desativada)'}</option>)}
        </select>
      </label>
      <label className="block">Supermercado vinculado (opcional)
        <select className={inputClass} name="supermarket_id" defaultValue={campaign?.supermarket_id ?? ''} aria-describedby="market-banner-hint">
          <option value="">Campanha independente</option>
          {campaign?.supermarket_id && !markets.some(market => market.id === campaign.supermarket_id) &&
            <option value={campaign.supermarket_id}>Supermercado vinculado</option>}
          {markets.map(market => <option key={market.id} value={market.id}>{market.name}</option>)}
        </select>
      </label>
      <p id="market-banner-hint" className="text-sm text-muted">Um banner vinculado depende do benefício aprovado no plano do supermercado.</p>
      <label className="block">Link de destino
        <input className={inputClass} name="destination_url" type="url" required maxLength={2048} defaultValue={campaign?.destination_url} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">Início (São Paulo)
          <input className={inputClass} name="starts_at" type="datetime-local" required defaultValue={localDate(campaign?.starts_at)} />
        </label>
        <label className="block">Término (São Paulo)
          <input className={inputClass} name="ends_at" type="datetime-local" required defaultValue={localDate(campaign?.ends_at)} />
        </label>
      </div>
      <label className="block">Valor contratado (R$)
        <input className={inputClass} name="value" inputMode="decimal" required maxLength={15}
          defaultValue={((campaign?.contracted_value_cents ?? 0) / 100).toFixed(2).replace('.', ',')} />
      </label>
      <label className="block">Status
        <select className={inputClass} name="status" defaultValue={campaign?.status ?? 'draft'}>
          {campaignStatuses.map(status => <option key={status} value={status}>{statusLabel[status]}</option>)}
        </select>
      </label>
      <label className="block">Situação financeira
        <select className={inputClass} name="financial_status" defaultValue={campaign?.financial_status ?? 'pending'}>
          {financialStatuses.map(status => <option key={status} value={status}>{financialLabel[status]}</option>)}
        </select>
      </label>
      <fieldset className="space-y-2" aria-describedby="ad-banner-form-help">
        <legend className="font-semibold">Banners</legend>
        <p id="ad-banner-form-help" className="text-sm">JPEG, PNG ou WebP de até 3 MB. Para ativar, envie as duas versões.</p>
        <label className="block">Celular{campaign?.mobile_banner_path ? ' (arquivo salvo)' : ''}
          <input className={inputClass} name="mobile" type="file" accept="image/jpeg,image/png,image/webp" />
        </label>
        <label className="block">Computador{campaign?.desktop_banner_path ? ' (arquivo salvo)' : ''}
          <input className={inputClass} name="desktop" type="file" accept="image/jpeg,image/png,image/webp" />
        </label>
      </fieldset>
    </EditorForm>
  )
}

