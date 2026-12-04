import { useState } from 'react'
import type { FormEvent } from 'react'
import { Mail } from 'lucide-react'
import { z } from 'zod'
import type { AdminSupabase } from '../../lib/admin-supabase'

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
})

const inputStyle = 'mt-2 w-full rounded-lg border border-ink/25 bg-paper px-3 py-2.5 text-ink'

export function LoginForm({ client }: { client: AdminSupabase }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    const form = new FormData(event.currentTarget)
    const email = form.get('email')
    const result = loginSchema.safeParse({
      email: typeof email === 'string' ? email.trim() : email,
      password: form.get('password'),
    })
    if (!result.success) {
      setError('Informe um e-mail válido e sua senha.')
      return
    }

    setBusy(true)
    setError('')
    try {
      const { error: authError } = await client.auth.signInWithPassword(result.data)
      if (authError) {
        setError(authError.status === 429
          ? 'Muitas tentativas. Aguarde alguns instantes e tente novamente.'
          : authError.code === 'invalid_credentials'
            ? 'E-mail ou senha inválidos.'
            : 'Não foi possível entrar agora. Tente novamente.')
      }
    } catch {
      setError('Não foi possível entrar agora. Tente novamente.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto mt-12 max-w-lg px-gutter">
      <div className="rounded-panel border border-ink/10 p-6 shadow-panel sm:p-8">
        <Mail aria-hidden="true" className="mb-5 rounded-lg bg-brand p-2 text-ink" size={36} />
        <h1 className="text-2xl font-bold tracking-tight">Entrar no painel</h1>
        <form className="mt-6 space-y-5" onSubmit={event => void onSubmit(event)} aria-busy={busy}>
          <label className="block text-sm font-semibold">
            E-mail
            <input className={inputStyle} name="email" type="email" autoComplete="username" required />
          </label>
          <label className="block text-sm font-semibold">
            Senha
            <input className={inputStyle} name="password" type="password" autoComplete="current-password" required />
          </label>
          {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
          <button type="submit" disabled={busy} className="w-full rounded-lg bg-brand px-4 py-3 font-bold text-ink disabled:opacity-60">
            {busy ? 'Entrando…' : 'Entrar'}
          </button>
        </form>
      </div>
    </main>
  )
}
