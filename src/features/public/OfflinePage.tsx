import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { usePageTitle } from './usePageTitle'

export function useOffline() {
  const [offline, setOffline] = useState(() => !navigator.onLine)
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return offline
}

export function OfflinePage() {
  usePageTitle('Você está offline')
  return (
    <main className="public-content" id="conteudo" tabIndex={-1}>
      <h1 className="public-title">Você está offline</h1>
      <p className="mt-3 max-w-prose">Você pode reabrir encartes salvos que ainda estejam dentro da validade. Reconecte-se para ver as ofertas mais recentes.</p>
      <Link className="public-button public-button-primary mt-5 inline-flex" to="/">Voltar ao catálogo</Link>
    </main>
  )
}

