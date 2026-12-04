import { useEffect, useRef, useState } from 'react'

export function UpdatePrompt() {
  const [waiting, setWaiting] = useState<ServiceWorker>()
  const reloadRequested = useRef(false)

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    const service = navigator.serviceWorker
    let mounted = true
    let registration: ServiceWorkerRegistration | undefined
    let installing: ServiceWorker | null = null
    function controllerChanged() {
      if (reloadRequested.current) window.location.reload()
    }
    function installChanged() {
      if (mounted && service.controller && installing?.state === 'installed') {
        setWaiting(registration?.waiting || installing)
      }
    }
    function updateFound() {
      installing?.removeEventListener('statechange', installChanged)
      installing = registration?.installing ?? null
      installing?.addEventListener('statechange', installChanged)
    }

    service.addEventListener('controllerchange', controllerChanged)
    void service.register('/sw.js', { scope: '/' }).then(result => {
      if (!mounted) return
      registration = result
      if (service.controller && result.waiting) setWaiting(result.waiting)
      result.addEventListener('updatefound', updateFound)
      updateFound()
    }).catch(() => undefined)
    return () => {
      mounted = false
      service.removeEventListener('controllerchange', controllerChanged)
      registration?.removeEventListener('updatefound', updateFound)
      installing?.removeEventListener('statechange', installChanged)
    }
  }, [])

  if (!waiting) return null

  function update() {
    reloadRequested.current = true
    waiting?.postMessage({ type: 'SKIP_WAITING' })
  }

  return (
    <aside className="update-prompt fixed right-4 z-10 rounded-panel bg-ink p-4 text-paper shadow-panel">
      <p role="status">Nova versão disponível</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <button className="rounded bg-brand px-3 py-2 font-semibold text-ink" onClick={update}>Atualizar</button>
        <button className="px-3 py-2" onClick={() => setWaiting(undefined)}>Depois</button>
      </div>
    </aside>
  )
}

