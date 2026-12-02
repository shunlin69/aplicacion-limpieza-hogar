// Aviso del hogar que me falta leer: aparece arriba en Hoy hasta tocar "¡Entendido!"
import { useEffect, useRef, useState } from 'react'
import type { Aviso } from '../../core/avisos'
import { mensajeError } from '../../lib/errors'
import { supabase, type Member } from '../../lib/supabase'
import { Avatar } from '../../ui/Avatar'

interface Props {
  aviso: Aviso
  author: Member | undefined
  timeZone: string
  onRead: () => void
}

export function AvisoPendiente({ aviso, author, timeZone, onRead }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const marked = useRef(false)

  // Registra que lo vio (una sola vez). Ojo: la consulta de Supabase solo se
  // envía al esperarla (then/await); sin eso nunca sale.
  useEffect(() => {
    if (marked.current) return
    marked.current = true
    void supabase.rpc('mark_announcement', { p_id: aviso.id, p_confirm: false }).then(() => undefined)
  }, [aviso.id])

  const ok = async () => {
    setBusy(true)
    setError('')
    const { error: e } = await supabase.rpc('mark_announcement', { p_id: aviso.id, p_confirm: true })
    setBusy(false)
    if (e) return setError(mensajeError(e))
    onRead()
  }

  const when = new Intl.DateTimeFormat('es-CL', { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(aviso.createdAt))
  return (
    <div className="card card-hero stack aviso-card" role="alert">
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <span className="aviso-icon" aria-hidden>📣</span>
        <div style={{ minWidth: 0 }}>
          <p className="small muted">Aviso del hogar · {when}</p>
          <h2 style={{ margin: 0 }}>{aviso.title}</h2>
        </div>
      </div>
      <p className="aviso-body">{aviso.body}</p>
      {author && (
        <div className="row small muted" style={{ gap: 8 }}>
          <Avatar profile={author.profile} /> {author.profile.display_name}
        </div>
      )}
      {error && <div className="alert alert-error">{error}</div>}
      <button className="btn btn-block" onClick={ok} disabled={busy}>
        {busy ? 'Guardando…' : '¡Entendido! 👍'}
      </button>
    </div>
  )
}
