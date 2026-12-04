import { useState } from 'react'
import type { FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { inputClass, primaryButton, secondaryButton } from '../catalog/CatalogDialog'
import { adConfigSchema, positionLabel, positions } from './ad-config'
import type { AdConfig } from './ad-config'
import { loadAdvertising, readText } from './ad-admin-data'
import type { SponsoredSlot } from './ad-admin-data'

function SettingsForm({ client, config, version, onSaved }: {
  client: AdminSupabase; config: AdConfig; version?: string; onSaved: () => void
}) {
  const [interval, setInterval] = useState(config.interval)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const parsed = adConfigSchema.safeParse({
      enabled: form.has('enabled'), publisher_id: readText(form, 'publisher').replace(/^ca-/, ''),
      interval: Number(readText(form, 'interval')),
      placements: positions.map(position => ({
        position, enabled: form.has(position), slot_id: readText(form, position + '-id'),
      })),
    })
    if (!parsed.success) {
      setError(parsed.error.issues.some(issue => !issue.path.length) ? parsed.error.issues.find(issue => !issue.path.length)!.message
        : 'Confira o Publisher ID, os IDs numéricos dos blocos e o intervalo.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const mutation = version
        ? client.from('site_settings').update({ value: parsed.data }).eq('setting_key', 'adsense').eq('updated_at', version)
        : client.from('site_settings').insert({ setting_key: 'adsense', value: parsed.data })
      const { data, error: failure } = await mutation.select('updated_at').maybeSingle()
      if (failure || !data) throw new Error('Não foi possível salvar. Recarregue o painel e confira a configuração.')
      onSaved()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível salvar.') }
    finally { setBusy(false) }
  }

  return (
    <form onSubmit={event => void save(event)} className="space-y-4">
      <label className="flex min-h-10 items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={config.enabled} />Ativar Google AdSense</label>
      <label className="block">Publisher ID
        <input className={inputClass} name="publisher" placeholder="pub-0000000000000000" defaultValue={config.publisher_id} />
      </label>
      <label className="block">Encartes entre blocos do Google
        <input className={inputClass} name="interval" type="number" min={1} max={12} value={interval || ''}
          onChange={event => setInterval(Number(event.target.value))} required />
      </label>
      <div className="grid gap-3 md:grid-cols-3">
        {positions.map(position => {
          const saved = config.placements.find(item => item.position === position)
          return (
            <fieldset className="rounded-panel border border-ink/20 px-3 pb-3" key={position}>
              <legend className="px-1 font-semibold">{positionLabel[position]}</legend>
              <label className="flex min-h-10 items-center gap-2"><input name={position} type="checkbox" defaultChecked={saved?.enabled} />Ativar espaço</label>
              <label className="block">ID numérico do bloco
                <input className={inputClass} inputMode="numeric" name={position + '-id'} defaultValue={saved?.slot_id} />
              </label>
            </fieldset>
          )
        })}
      </div>
      {error && <p role="alert" className="text-red-800">{error}</p>}
      <button type="submit" className={primaryButton} disabled={busy}>{busy ? 'Salvando…' : 'Salvar AdSense'}</button>
      <a className="ml-4 underline" href="/ads.txt" target="_blank" rel="noopener">Abrir ads.txt</a>
      <section className="space-y-2 rounded-panel border border-ink/20 p-4" aria-label="Prévia dos posicionamentos">
        <p className="font-semibold">Prévia dos posicionamentos</p>
        <div>Categorias</div>
        <div className="rounded-lg bg-ice px-3 py-2">Publicidade abaixo das categorias</div>
        <div>{interval || 1} {(interval || 1) === 1 ? 'encarte' : 'encartes'}</div>
        <div className="rounded-lg bg-ice px-3 py-2">Publicidade entre os encartes</div>
        <div>Demais encartes</div>
        <div className="rounded-lg bg-ice px-3 py-2">Publicidade no rodapé</div>
      </section>
    </form>
  )
}

export function AdsSettingsPage({ client, scope }: { client: AdminSupabase; scope: string }) {
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const query = useQuery({
    queryKey: ['admin-advertising', scope], queryFn: ({ signal }) => loadAdvertising(client, signal), retry: false,
  })

  async function toggle(slot: SponsoredSlot) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const { data, error: failure } = await client.from('ad_slots').update({ enabled: !slot.enabled })
        .eq('id', slot.id).eq('updated_at', slot.updated_at).select('id').maybeSingle()
      if (failure || !data) throw new Error('A posição mudou. Recarregue e tente novamente.')
      await query.refetch()
      setMessage('Posição atualizada.')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível atualizar a posição.') }
    finally { setBusy(false) }
  }

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-gutter py-8">
      <h1 className="text-3xl font-bold">Publicidade</h1>
      {query.isPending && <p role="status">Carregando publicidade…</p>}
      {query.isError && <p role="alert">Não foi possível carregar a publicidade. <button className={secondaryButton} onClick={() => void query.refetch()}>Tentar novamente</button></p>}
      {query.data && (
        <>
          <SettingsForm client={client} config={query.data.config} version={query.data.version}
            key={query.data.version ?? 'default'} onSaved={() => { setMessage('Configuração salva.'); void query.refetch() }} />
          <section className="space-y-3" aria-label="Posições patrocinadas">
            <h2 className="text-xl font-bold">Posições patrocinadas</h2>
            {query.data.spaces.map(space => (
              <div className="flex flex-wrap items-center gap-3" key={space.id}>
                <p>{positionLabel[space.position]} · {space.enabled ? 'Ativa' : 'Desativada'}</p>
                <button type="button" className={secondaryButton} disabled={busy} onClick={() => void toggle(space)}>
                  {space.enabled ? 'Desativar' : 'Ativar'}<span className="sr-only"> {positionLabel[space.position]}</span>
                </button>
              </div>
            ))}
          </section>
        </>
      )}
      <p role="status">{message}</p>
      {error && <p role="alert" className="text-red-800">{error}</p>}
    </main>
  )
}

