import { lazy, Suspense } from 'react'
import { usePageTitle } from './features/public/usePageTitle'
import { Link, Route, Routes } from 'react-router-dom'
import { InstallPrompt } from './components/pwa/InstallPrompt'
import { UpdatePrompt } from './components/pwa/UpdatePrompt'
import { PublicRoutes } from './features/public/PublicRoutes'
import logo from '../brand/logo.svg'

const AdminRoutes = lazy(() => import('./features/auth/AdminRoutes'))

function AdminShell() {
  usePageTitle('Painel administrativo')
  return (
    <>
      <header className="contrast-surface px-gutter py-4">
        <Link to="/" className="inline-flex items-center" aria-label="ENCARTE, início">
          <img src={logo} width={149} height={35} alt="ENCARTE" />
        </Link>
      </header>
      <Suspense fallback={<main className="mx-auto max-w-5xl px-gutter py-12"><p role="status">Carregando painel…</p></main>}>
        <AdminRoutes />
      </Suspense>
    </>
  )
}

export function App() {
  return (
    <>
      <Routes>
        <Route path="/admin/*" element={<AdminShell />} />
        <Route path="*" element={<PublicRoutes />} />
      </Routes>
      <UpdatePrompt />
      <InstallPrompt />
    </>
  )
}
