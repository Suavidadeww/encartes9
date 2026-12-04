import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQuery } from '@tanstack/react-query'
import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { adminSupabase } from '../../lib/admin-supabase'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { AdsSettingsPage } from '../ads/AdsSettingsPage'
import { CampaignsPage } from '../ads/CampaignsPage'
import { PlansPage, SubscriptionsPage } from '../commercial/CommercialPages'
import { FinancePage } from '../commercial/FinancePage'
import { LoginForm } from './LoginForm'
import { CatalogPage } from '../catalog/CatalogPage'
import { FlyersPage } from '../flyers/FlyersPage'
import { DashboardPage } from '../statistics/DashboardPage'
import { StatisticsPage } from '../statistics/StatisticsPage'
import { AiSettingsPage } from '../flyers/AiSettingsPage'

function AdminPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-5xl px-gutter py-12">
      <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
      <div className="mt-4">{children}</div>
    </main>
  )
}

function SignOutButton({ client }: { client: AdminSupabase }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function signOut() {
    setBusy(true)
    setFailed(false)
    try {
      const { error } = await client.auth.signOut({ scope: 'local' })
      setFailed(Boolean(error))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" disabled={busy} onClick={() => void signOut()} className="rounded-lg border border-ink/20 bg-paper px-4 py-2 text-sm font-semibold">
        {busy ? 'Saindo…' : 'Sair'}
      </button>
      {failed && <p role="alert" className="mt-3 text-red-800">Não foi possível sair. Tente novamente.</p>}
    </>
  )
}

function VerifiedAdmin({ client, session, revision }: { client: AdminSupabase; session: Session; revision: number }) {
  const scope = useId()
  const role = useQuery({
    queryKey: ['admin-role', scope, session.user.id, revision],
    queryFn: async ({ signal }) => {
      const { data, error } = await client.rpc('current_admin_role').abortSignal(signal)
      if (error) throw error
      return data === 'owner' || data === 'editor' ? data : null
    },
    retry: false,
    gcTime: 0,
    refetchInterval: 60_000,
  })

  if (role.isPending) {
    return <AdminPage title="Área administrativa"><p role="status">Verificando acesso…</p></AdminPage>
  }
  if (role.isError) {
    return (
      <AdminPage title="Área administrativa">
        <p role="alert">Não foi possível verificar seu acesso.</p>
        <button type="button" className="mt-4 mr-4 rounded-lg bg-brand px-4 py-2 font-semibold" onClick={() => void role.refetch()}>
          Tentar novamente
        </button>
        <SignOutButton client={client} />
      </AdminPage>
    )
  }
  if (role.data === null) {
    return (
      <AdminPage title="Acesso restrito">
        <p>Esta conta não tem acesso à área administrativa.</p>
        <SignOutButton client={client} />
      </AdminPage>
    )
  }

  const owner = role.data === 'owner'
  const catalogScope = `${session.user.id}:${role.data}`
  const navItems = [
    { path: '/admin', label: 'Painel' },
    ...(owner ? [{ path: '/admin/cidades', label: 'Cidades' }] : []),
    { path: '/admin/categorias', label: 'Categorias' },
    { path: '/admin/supermercados', label: 'Supermercados' },
    { path: '/admin/encartes', label: 'Encartes' },
    ...(owner ? [{ path: '/admin/publicidade', label: 'Publicidade' },
      { path: '/admin/campanhas', label: 'Anunciantes e campanhas' },
      { path: '/admin/planos', label: 'Planos' },
      { path: '/admin/assinaturas', label: 'Assinaturas' },
      { path: '/admin/financeiro', label: 'Financeiro' },
      { path: '/admin/estatisticas', label: 'Estatísticas' }] : []),
    ...(owner ? [{ path: '/admin/configuracoes/ia', label: 'Inteligência artificial' }] : []),
  ]

  return (
    <>
      <div className="border-b border-ink/10 bg-ice">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-gutter py-2">
          <nav aria-label="Painel administrativo" className="flex flex-wrap gap-1">
            {navItems.map(item => (
              <NavLink
                to={item.path}
                key={item.path}
                end
                className={({ isActive }) => `rounded-lg px-3 py-2 text-sm font-semibold ${isActive ? 'bg-ink text-paper' : 'text-ink hover:bg-paper'}`}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <SignOutButton client={client} />
        </div>
      </div>
      <Routes>
        <Route path="login" element={<Navigate to="/admin" replace />} />
        <Route index element={<DashboardPage client={client} scope={catalogScope} owner={owner} />} />
        <Route path="estatisticas" element={owner ? <StatisticsPage client={client} scope={catalogScope} />
          : <AdminPage title="Acesso restrito"><p>Os relatórios são exclusivos do proprietário.</p></AdminPage>} />
        <Route path="cidades" element={owner
          ? <CatalogPage key="cities" kind="cities" client={client} scope={catalogScope} owner={owner} />
          : <AdminPage title="Acesso restrito"><p>A gestão de cidades é exclusiva do proprietário.</p></AdminPage>} />
        <Route path="categorias" element={<CatalogPage key="categories" kind="categories" client={client} scope={catalogScope} owner={owner} />} />
        <Route path="supermercados" element={<CatalogPage key="supermarkets" kind="supermarkets" client={client} scope={catalogScope} owner={owner} />} />
        <Route path="encartes" element={<FlyersPage client={client} scope={catalogScope} />} />
        <Route path="publicidade" element={owner
          ? <AdsSettingsPage client={client} scope={catalogScope} />
          : <AdminPage title="Acesso restrito"><p>A publicidade é gerenciada pelo proprietário.</p></AdminPage>} />
        <Route path="campanhas" element={owner
          ? <CampaignsPage client={client} scope={catalogScope} />
          : <AdminPage title="Acesso restrito"><p>As campanhas são gerenciadas pelo proprietário.</p></AdminPage>} />
        <Route path="planos" element={owner ? <PlansPage client={client} scope={catalogScope} />
          : <AdminPage title="Acesso restrito"><p>Os planos são gerenciados pelo proprietário.</p></AdminPage>} />
        <Route path="assinaturas" element={owner ? <SubscriptionsPage client={client} scope={catalogScope} />
          : <AdminPage title="Acesso restrito"><p>As assinaturas são gerenciadas pelo proprietário.</p></AdminPage>} />
        <Route path="financeiro" element={owner ? <FinancePage client={client} scope={catalogScope} />
          : <AdminPage title="Acesso restrito"><p>O financeiro é exclusivo do proprietário.</p></AdminPage>} />
        <Route path="configuracoes/ia" element={owner
          ? <AiSettingsPage client={client} scope={catalogScope} />
          : <AdminPage title="Acesso restrito"><p>As configurações são exclusivas do proprietário.</p></AdminPage>} />
        <Route path="*" element={<AdminPage title="Página administrativa não encontrada"><p>Escolha uma seção no menu.</p></AdminPage>} />
      </Routes>
    </>
  )
}

function AdminSession({ client }: { client: AdminSupabase }) {
  const [snapshot, setSnapshot] = useState<{ session: Session | null; revision: number }>()

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      setSnapshot(previous => {
        if (previous && previous.session?.access_token === session?.access_token) return previous
        return { session, revision: (previous?.revision ?? 0) + 1 }
      })
    })
    return () => subscription.unsubscribe()
  }, [client])

  if (!snapshot) {
    return <AdminPage title="Área administrativa"><p role="status">Carregando sessão…</p></AdminPage>
  }
  if (snapshot.session) {
    return <VerifiedAdmin client={client} session={snapshot.session} revision={snapshot.revision} />
  }
  return (
    <Routes>
      <Route path="login" element={<LoginForm client={client} />} />
      <Route path="*" element={<Navigate to="/admin/login" replace />} />
    </Routes>
  )
}

export default function AdminRoutes() {
  if (!adminSupabase) {
    return <AdminPage title="Área administrativa"><p>A conexão com o Supabase precisa ser configurada.</p></AdminPage>
  }
  return <AdminSession client={adminSupabase} />
}
