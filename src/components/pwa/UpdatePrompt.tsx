import { useEffect, useRef, useState } from 'react'

const dismissedKey = 'encarte.update.dismissed'

function hasDismissedUpdate() {
  try { return sessionStorage.getItem(dismissedKey) === '1' }
  catch { return false }
}

export function UpdatePrompt() {
  const [waiting, setWaiting] = useState<ServiceWorker>()
  const [updating, setUpdating] = useState(false)
  const [activationError, setActivationError] = useState(false)
  const registration = useRef<ServiceWorkerRegistration>()
  const dismissed = useRef(false)
  const reloadRequested = useRef(false)
  const timer = useRef<number>()

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    const service = navigator.serviceWorker
    let mounted = true
    let installing: ServiceWorker | null = null
    dismissed.current = hasDismissedUpdate()

    function syncWaiting() {
      if (!mounted) return
      const candidate = registration.current?.waiting
      setWaiting(service.controller && !dismissed.current && candidate?.state === 'installed' ? candidate : undefined)
    }

    function controllerChanged() {
      window.clearTimeout(timer.current)
      dismissed.current = false
      try { sessionStorage.removeItem(dismissedKey) } catch { /* Session storage is optional. */ }
      if (reloadRequested.current) {
        reloadRequested.current = false
        window.location.reload()
        return
      }
      setUpdating(false)
      setActivationError(false)
      syncWaiting()
    }

    function updateFound() {
      installing?.removeEventListener('statechange', syncWaiting)
      installing = registration.current?.installing ?? null
      installing?.addEventListener('statechange', syncWaiting)
      syncWaiting()
    }

    service.addEventListener('controllerchange', controllerChanged)
    void service.register('/sw.js', { scope: '/' }).then(result => {
      if (!mounted) return
      registration.current = result
      result.addEventListener('updatefound', updateFound)
      updateFound()
    }).catch(() => undefined)
    return () => {
      mounted = false
      window.clearTimeout(timer.current)
      service.removeEventListener('controllerchange', controllerChanged)
      registration.current?.removeEventListener('updatefound', updateFound)
      installing?.removeEventListener('statechange', syncWaiting)
    }
  }, [])

  if (!waiting) return null

  function dismiss() {
    dismissed.current = true
    try { sessionStorage.setItem(dismissedKey, '1') } catch { /* Session storage is optional. */ }
    setWaiting(undefined)
  }

  function update() {
    if (reloadRequested.current) return
    const worker = registration.current?.waiting
    if (!worker || worker.state !== 'installed') {
      window.location.reload()
      return
    }
    setUpdating(true)
    setActivationError(false)
    reloadRequested.current = true
    worker.postMessage({ type: 'SKIP_WAITING' })
    timer.current = window.setTimeout(() => {
      reloadRequested.current = false
      setUpdating(false)
      setActivationError(true)
    }, 8000)
  }

  return (
    <aside className="update-prompt contrast-surface fixed right-4 z-10 rounded-panel p-4 shadow-panel">
      <p role="status">{updating ? 'Atualizando a página…' : 'Nova versão disponível'}</p>
      {!updating && <p className="mt-1 text-sm">{activationError ? 'A atualização demorou. Tente carregar a nova versão novamente.' : 'Atualize para carregar a nova versão do ENCARTE.'}</p>}
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" className="rounded bg-brand px-3 py-2 font-semibold text-ink disabled:opacity-60" onClick={update} disabled={updating}>Atualizar</button>
        <button type="button" className="px-3 py-2 disabled:opacity-60" onClick={dismiss} disabled={updating}>Depois</button>
      </div>
    </aside>
  )
}
