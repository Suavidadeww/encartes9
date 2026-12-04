import { useState } from 'react'
import type { FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { CatalogDialog, inputClass, primaryButton, secondaryButton } from '../catalog/CatalogDialog'
import { edge, flyerError } from './flyer-data'
import { canvasBlob, imagePayload } from './media'

const providers = {
  gemini: { name: 'Google Gemini', key: 'https://aistudio.google.com/apikey' },
  groq: { name: 'Groq', key: 'https://console.groq.com/keys' },
  openrouter: { name: 'OpenRouter', key: 'https://openrouter.ai/keys' },
  mistral: { name: 'Mistral', key: 'https://console.mistral.ai/api-keys' },
  custom_openai: { name: 'OpenAI compatível', key: null },
} as const
type ProviderName = keyof typeof providers
const providerName = z.enum(['gemini', 'groq', 'openrouter', 'mistral', 'custom_openai'])
const statuses: Record<string, string> = {
  unconfigured: 'Não testado', ok: 'Conexão válida', invalid_key: 'Chave inválida',
  quota_exhausted: 'Cota esgotada', no_vision: 'Modelo sem visão', error: 'Erro de conexão ou de leitura',
}
const slotSchema = z.object({
  priority: z.number(), provider: providerName, model: z.string().nullable(), base_url: z.string().nullable(),
  key_last4: z.string().nullable(), active: z.boolean(), daily_limit: z.number().nullable(),
  status: z.string(), usage_count: z.number(), usage_date: z.string().nullable(), last_used_at: z.string().nullable(),
})
type Slot = z.infer<typeof slotSchema>
const listSchema = z.object({ slots: z.array(slotSchema) })
const resultSchema = z.object({ ok: z.boolean() })
const presets: ProviderName[] = ['gemini', 'groq', 'openrouter']

async function testImage() {
  const canvas = document.createElement('canvas')
  canvas.width = 980; canvas.height = 320
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Não foi possível preparar o teste.')
  context.fillStyle = 'white'; context.fillRect(0, 0, 980, 320)
  context.fillStyle = 'black'; context.font = 'bold 46px sans-serif'
  context.fillText('ENCARTE DE TESTE', 48, 110)
  context.font = '34px sans-serif'
  context.fillText('Válido de 12/01/2030 a 16/01/2030', 48, 205)
  return imagePayload(await canvasBlob(canvas, 'image/png'))
}

function SlotForm({ client, priority, slot, onRefresh, onMove, previous, next, onDrag, onDrop }: {
  client: AdminSupabase; priority: number; slot?: Slot; onRefresh: () => void;
  onMove: (direction: number) => void; previous: boolean; next: boolean; onDrag: () => void; onDrop: () => void
}) {
  const [provider, setProvider] = useState<ProviderName>(slot?.provider ?? presets[priority - 1])
  const [model, setModel] = useState(slot?.model ?? '')
  const [models, setModels] = useState<string[]>([])
  const [tested, setTested] = useState(slot?.status)
  const [confirmedFree, setConfirmedFree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [confirmation, setConfirmation] = useState(false)

  async function act(operation: 'save' | 'remove' | 'models' | 'test', event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (busy) return
    const form = event ? new FormData(event.currentTarget) : null
    const key = form ? String(form.get('key') ?? '').trim() : ''
    setBusy(true); setMessage(''); setError('')
    try {
      if (operation === 'save' && form) {
        const active = form.has('active')
        if (active && !confirmedFree) throw new Error('Confirme o uso de uma conta e modelo gratuitos antes de ativar.')
        const limit = String(form.get('daily_limit') ?? '')
        await edge(client, 'ai-settings', {
          action: 'save', priority, ...(key ? { key } : {}),
          config: {
            provider, model: model.trim() || null, active, free_confirmed: confirmedFree,
            daily_limit: limit ? Number(limit) : null,
            base_url: provider === 'custom_openai' ? String(form.get('base_url') ?? '').trim() : null,
          },
        }, resultSchema)
        setMessage('Slot salvo.')
        onRefresh()
      } else if (operation === 'remove') {
        await edge(client, 'ai-settings', { action: operation, priority }, resultSchema)
        setConfirmation(false)
        onRefresh()
      } else if (operation === 'models') {
        const result = await edge(client, 'ai-settings', { action: operation, priority }, z.object({ models: z.array(z.string()) }))
        setModels(result.models)
        setMessage(result.models.length ? 'Modelos carregados. Escolha no campo Modelo.' : 'O catálogo não informou modelos com suporte a imagens. Informe o modelo e teste a conexão.')
      } else if (operation === 'test') {
        if (!confirmedFree) throw new Error('Confirme o uso gratuito antes de testar.')
        const result = await edge(client, 'ai-settings', {
          action: operation, priority, free_confirmed: confirmedFree, image: await testImage(),
        }, resultSchema.extend({ status: z.string() }))
        setTested(result.status)
        if (result.ok) setMessage('Conexão validada com a imagem de teste.')
        else setError(statuses[result.status] ?? 'O modelo não leu a validade corretamente.')
      }
    } catch (reason) { setError(flyerError(reason)) }
    finally { setBusy(false) }
  }

  const keyLink = providers[provider].key
  return (
    <section className="space-y-3 rounded-panel border border-ink/10 p-4" onDragOver={event => event.preventDefault()} onDrop={event => {
      event.preventDefault(); onDrop()
    }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold" draggable={Boolean(slot)} onDragStart={event => {
          event.dataTransfer.setData('text/plain', String(priority)); onDrag()
        }}>Prioridade {priority}</h2>
        {slot && <div className="flex gap-2">
          <button className={secondaryButton} type="button" disabled={!previous || busy} onClick={() => onMove(-1)} aria-label={`Aumentar prioridade do slot ${priority}`}>↑</button>
          <button className={secondaryButton} type="button" disabled={!next || busy} onClick={() => onMove(1)} aria-label={`Reduzir prioridade do slot ${priority}`}>↓</button>
        </div>}
      </div>
      {slot && <p className="text-sm text-muted">{statuses[tested ?? 'unconfigured']} · {slot.usage_count} chamadas em {slot.usage_date ?? '—'}{slot.last_used_at ? ` · Último uso ${new Date(slot.last_used_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}` : ''}</p>}
      <form className="space-y-3" onSubmit={event => void act('save', event)}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm font-semibold">Provedor
            <select className={inputClass} value={provider} onChange={event => {
              const value = providerName.safeParse(event.target.value)
              if (value.success) { setProvider(value.data); setModels([]); setModel('') }
            }}>
              {Object.entries(providers).map(([value, item]) => <option key={value} value={value}>{item.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-semibold">Modelo
            <input className={inputClass} value={model} list={`models-${priority}`} onChange={event => setModel(event.target.value)} />
            <datalist id={`models-${priority}`}>{models.map(value => <option key={value} value={value} />)}</datalist>
          </label>
          {provider === 'custom_openai' && <label className="grid gap-1 text-sm font-semibold sm:col-span-2">URL base HTTPS
            <input className={inputClass} type="url" name="base_url" defaultValue={slot?.base_url ?? ''} required />
          </label>}
          <label className="grid gap-1 text-sm font-semibold">Chave de API
            <input className={inputClass} name="key" type="password" autoComplete="new-password" placeholder={slot?.key_last4 ? `••••••••${slot.key_last4}` : ''} />
          </label>
          <label className="grid gap-1 text-sm font-semibold">Limite diário local
            <input className={inputClass} name="daily_limit" type="number" min="1" step="1" defaultValue={slot?.daily_limit ?? ''} />
          </label>
        </div>
        {keyLink && <a href={keyLink} target="_blank" rel="noopener noreferrer" className="text-sm underline">Gerar chave no provedor</a>}
        <label className="flex items-center gap-2 text-sm">
          <input name="active" type="checkbox" defaultChecked={slot?.active ?? false} />Ativar slot
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={confirmedFree} onChange={event => setConfirmedFree(event.target.checked)} />Confirmo que a conta e o modelo estão na camada gratuita.
        </label>
        {message && <p role="status">{message}</p>}
        {error && !confirmation && <p role="alert" className="text-red-800">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button className={primaryButton} type="submit" disabled={busy}>{busy ? 'Processando…' : 'Salvar slot'}</button>
          <button className={secondaryButton} type="button" disabled={!slot?.key_last4 || busy} onClick={() => void act('models')}>Listar modelos</button>
          <button className={secondaryButton} type="button" disabled={!slot?.key_last4 || busy} onClick={() => void act('test')}>Testar conexão</button>
          {slot && <button className={secondaryButton} type="button" disabled={busy} onClick={() => setConfirmation(true)}>Remover slot</button>}
        </div>
      </form>
      {confirmation && <CatalogDialog title="Remover slot?" busy={busy} onClose={() => setConfirmation(false)}>
        <p>A configuração e a chave associada serão removidas.</p>
        {error && <p role="alert" className="mt-2 text-red-800">{error}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button className={secondaryButton} type="button" disabled={busy} onClick={() => setConfirmation(false)}>Cancelar</button>
          <button className={primaryButton} type="button" disabled={busy} onClick={() => void act('remove')}>Confirmar remoção</button>
        </div>
      </CatalogDialog>}
    </section>
  )
}

export function AiSettingsPage({ client, scope }: { client: AdminSupabase; scope: string }) {
  const [dragged, setDragged] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [moving, setMoving] = useState(false)
  const query = useQuery({
    queryKey: ['admin-ai-settings', scope],
    queryFn: () => edge(client, 'ai-settings', { action: 'list' }, listSchema),
    gcTime: 0, retry: false, refetchOnWindowFocus: false,
  })
  const slots = query.data?.slots ?? []
  const active = slots.filter(slot => slot.active)

  async function move(priority: number, target: number) {
    const order = slots.map(slot => slot.priority)
    const index = order.indexOf(priority)
    if (moving || index < 0 || target < 0 || target >= order.length || target === index) return
    order.splice(index, 1); order.splice(target, 0, priority)
    setError(''); setMoving(true)
    try {
      await edge(client, 'ai-settings', { action: 'reorder', priorities: order }, resultSchema)
      await query.refetch()
    } catch (reason) { setError(flyerError(reason)) }
    finally { setMoving(false); setDragged(null) }
  }

  return (
    <main className="mx-auto max-w-5xl space-y-4 px-gutter py-8">
      <h1 className="text-3xl font-bold tracking-tight">Inteligência artificial</h1>
      <p className="text-sm text-muted">Camadas gratuitas têm limite de uso e podem usar os dados enviados para treinamento. Os encartes são conteúdo público, mas não envie material sigiloso.</p>
      {active.length > 0 && active.every(slot => slot.status === 'quota_exhausted' || slot.status === 'error' || slot.status === 'invalid_key' || slot.status === 'no_vision') &&
        <p role="status" className="rounded-lg bg-ice p-3">Slots indisponíveis no momento. A leitura tenta OCR local e permite preenchimento manual.</p>}
      {error && <p role="alert" className="text-red-800">{error}</p>}
      {query.isPending ? <p role="status">Carregando slots…</p> : query.isError ? (
        <div><p role="alert">Não foi possível carregar os slots.</p><button type="button" className={secondaryButton} onClick={() => void query.refetch()}>Tentar novamente</button></div>
      ) : [1, 2, 3].map(priority => {
        const index = slots.findIndex(slot => slot.priority === priority)
        return <SlotForm key={`${priority}:${query.dataUpdatedAt}`} client={client} priority={priority} slot={slots[index]}
          onRefresh={() => { void query.refetch() }} previous={index > 0 && !moving} next={index >= 0 && index < slots.length - 1 && !moving}
          onMove={direction => void move(priority, index + direction)} onDrag={() => setDragged(priority)}
          onDrop={() => { if (dragged !== null) void move(dragged, index) }} />
      })}
    </main>
  )
}
