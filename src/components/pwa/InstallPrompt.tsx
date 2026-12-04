import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'

type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
const dismissal = 'encarte.install.deferUntil'
const opened = 'encarte.install.opened'
const eventName = 'encarte:reader-opened'

export function markReaderOpened() {
  try { sessionStorage.setItem(opened, '1') } catch { /* The event still works during this visit. */ }
  window.dispatchEvent(new Event(eventName))
}

function previouslyOpened() {
  try { return sessionStorage.getItem(opened) === '1' } catch { return false }
}

function dismissed() {
  try { return Number(localStorage.getItem(dismissal)) > Date.now() } catch { return false }
}

function safariIos() {
  const ua = navigator.userAgent
  return ((/iPhone|iPad|iPod/.test(ua)) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) &&
    /Version\/.+Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)
}

export function InstallPrompt() {
  const [event, setEvent] = useState<InstallEvent>()
  const [seen, setSeen] = useState(previouslyOpened)
  const [hidden, setHidden] = useState(dismissed)
  const [installed, setInstalled] = useState(() => matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator && navigator.standalone === true))
  const { pathname } = useLocation()

  useEffect(() => {
    const remember = () => setSeen(true)
    const capture = (candidate: Event) => {
      candidate.preventDefault()
      if ('prompt' in candidate) setEvent(candidate as InstallEvent)
    }
    const saved = () => setInstalled(true)
    const mode = matchMedia('(display-mode: standalone)')
    function status(change: MediaQueryListEvent) { setInstalled(change.matches) }
    window.addEventListener(eventName, remember)
    window.addEventListener('beforeinstallprompt', capture)
    window.addEventListener('appinstalled', saved)
    mode.addEventListener('change', status)
    return () => {
      window.removeEventListener(eventName, remember)
      window.removeEventListener('beforeinstallprompt', capture)
      window.removeEventListener('appinstalled', saved)
      mode.removeEventListener('change', status)
    }
  }, [])

  function later() {
    setHidden(true)
    try { localStorage.setItem(dismissal, String(Date.now() + 14 * 86_400_000)) } catch { /* Keep the dismissal for this visit. */ }
  }

  async function install() {
    if (!event) return
    setEvent(undefined)
    try {
      await event.prompt()
      if ((await event.userChoice).outcome === 'accepted') setInstalled(true)
      else later()
    } catch { later() }
  }

  if (!seen || hidden || installed || pathname.startsWith('/admin') || pathname === '/offline' || (!event && !safariIos())) return null
  return (
    <aside className="public-container pwa-install" aria-label="Instalar o ENCARTE">
      <p>{event ? 'Instale o ENCARTE para abrir os encartes salvos pela tela inicial.' :
        'No Safari, toque em Compartilhar e depois em Adicionar à Tela de Início.'}</p>
      <div className="flex flex-wrap gap-2">
        {event && <button type="button" className="public-button public-button-primary" onClick={() => void install()}>Instalar</button>}
        <button type="button" className="public-button" onClick={later}>Agora não</button>
      </div>
    </aside>
  )
}

