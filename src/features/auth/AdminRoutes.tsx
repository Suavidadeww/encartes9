import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, FileText, LayoutDashboard } from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import { useQuery } from '@tanstack/react-query'
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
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
      <button type="button" disabled={busy} onClick={() => void signOut()} className="rounded-lg border border-ink/20 bg-paper px-4 py-2 text-sm font-semibold text-ink">
        {busy ? 'Saindo…' : 'Sair'}
      </button>
      {failed && <p role="alert" className="rounded-lg bg-paper px-3 py-2 text-sm text-red-800">Não foi possível sair. Tente novamente.</p>}
    </>
  )
}

const primaryLinks = [
  { path: '/admin', label: 'Painel', icon: LayoutDashboard },
  { path: '/admin/encartes', label: 'Encartes', icon: FileText },
]

function AdminNavigation({ client, owner }: { client: AdminSupabase; owner: boolean }) {
  const { pathname } = useLocation()
  const groups = [{
    label: 'Catálogo',
    links: [
      { path: '/admin/supermercados', label: 'Supermercados' },
      { path: '/admin/categorias', label: 'Categorias' },
      ...(owner ? [{ path: '/admin/cidades', label: 'Cidades' }] : []),
    ],
  }, ...(owner ? [{
    label: 'Comercial',
    links: [
      { path: '/admin/campanhas', label: 'Anunciantes e campanhas' },
      { path: '/admin/publicidade', label: 'Publicidade' },
      { path: '/admin/planos', label: 'Planos' },
      { path: '/admin/assinaturas', label: 'Assinaturas' },
      { path: '/admin/financeiro', label: 'Financeiro' },
    ],
  }, {
    label: 'Acompanhamento',
    links: [
      { path: '/admin/estatisticas', label: 'Estatísticas' },
      { path: '/admin/configuracoes/ia', label: 'Inteligência artificial' },
    ],
  }] : [])]
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${isActive ? 'bg-brand text-ink' : 'hover:bg-paper/10'}`
  const groupLinks = groups.map(group => (
    <div key={group.label} className="grid gap-1">
      <p className="px-3 text-xs font-semibold text-muted-inverse">{group.label}</p>
      {group.links.map(link => <NavLink key={link.path} to={link.path} end className={navClass}>{link.label}</NavLink>)}
    </div>
  ))

  return (
    <div className="contrast-surface p-4 lg:border-t lg:border-paper/15 lg:py-6">
      <nav aria-label="Painel administrativo" className="grid gap-4">
        <div className="flex flex-wrap gap-1 lg:grid">
          {primaryLinks.map(({ path, label, icon: Icon }) => (
            <NavLink key={path} to={path} end className={navClass}><Icon aria-hidden="true" size={17} />{label}</NavLink>
          ))}
          <details className="group lg:hidden" key={pathname}>
            <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1 rounded-lg px-3 py-2 text-sm font-semibold hover:bg-paper/10 [&::-webkit-details-marker]:hidden">
              Menu <ChevronDown aria-hidden="true" size={15} className="group-open:rotate-180" />
            </summary>
            <div className="mt-3 grid gap-4">{groupLinks}<div><SignOutButton client={client} /></div></div>
          </details>
        </div>
        <div className="hidden gap-5 lg:grid">{groupLinks}<div className="border-t border-paper/20 pt-4"><SignOutButton client={client} /></div></div>
      </nav>
    </div>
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
  return (
    <div className="mx-auto min-h-[calc(100dvh-4.5rem)] max-w-[100rem] lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <AdminNavigation client={client} owner={owner} />
      <div className="min-w-0">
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
      </div>
    </div>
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
