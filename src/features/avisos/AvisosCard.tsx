// Ajustes (admins): enviar un aviso a todo el hogar y ver quién lo leyó
import { useState } from 'react'
import { progress, readState, recipients } from '../../core/avisos'
import { useAvisos } from '../../hooks/useAvisos'
import { mensajeError } from '../../lib/errors'
import { supabase } from '../../lib/supabase'
import { useApp } from '../../state/AppState'
import { Avatar } from '../../ui/Avatar'

const ESTADO = {
  leido: { icon: '✅', text: 'Leído' },
  visto: { icon: '👀', text: 'Lo abrió, falta ¡Entendido!' },
  pendiente: { icon: '⏳', text: 'Aún no lo abre' },
} as const

export function AvisosCard() {
  const { household, members } = useApp()
  const { avisos, reads, reload } = useAvisos(household)
  const [writing, setWriting] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const tz = household?.timezone ?? 'America/Santiago'
  const when = (iso: string) =>
    new Intl.DateTimeFormat('es-CL', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

  const send = async () => {
    if (!household) return
    setBusy(true)
    setError('')
    const { error: e } = await supabase.rpc('create_announcement', { p_household: household.id, p_title: title, p_body: body })
    setBusy(false)
    if (e) return setError(mensajeError(e))
    setTitle('')
    setBody('')
    setWriting(false)
    void reload()
  }

  return (
    <section className="card stack">
      <h2 style={{ marginBottom: 0 }}>📣 Avisos al hogar</h2>
      <p className="small muted">Llegan como notificación a todos y aparecen en Hoy hasta que tocan “¡Entendido!”. Aquí ves quién lo leyó.</p>

      {avisos.map((a) => {
        const p = progress(a, members, reads)
        return (
          <div key={a.id} className="aviso-item stack" style={{ gap: 6 }}>
            <div className="row-between">
              <b>{a.title}</b>
              <span className={`badge ${p.read === p.total ? 'status-done' : 'badge-info'}`}>
                {p.read === p.total ? 'Todos lo leyeron ✓' : `${p.read} de ${p.total} leído`}
              </span>
            </div>
            <span className="small muted">Enviado {when(a.createdAt)}</span>
            {recipients(a, members).map((m) => {
              const s = ESTADO[readState(a, reads, m.id)]
              return (
                <div key={m.id} className="row small" style={{ gap: 8 }}>
                  <Avatar profile={m.profile} /> <span style={{ flex: 1 }}>{m.profile.display_name}</span>
                  <span title={s.text}>{s.icon} {s.text}</span>
                </div>
              )
            })}
          </div>
        )
      })}

      {writing ? (
        <div className="stack edit-zone">
          <input className="input" placeholder="Título (ej: Cambio en los turnos)" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
          <textarea className="input" rows={5} placeholder="Mensaje para todos" maxLength={800} value={body} onChange={(e) => setBody(e.target.value)} />
          {error && <div className="alert alert-error">{error}</div>}
          <div className="row">
            <button className="btn btn-soft" onClick={() => setWriting(false)}>Cancelar</button>
            <button className="btn" style={{ flex: 1 }} disabled={busy || title.trim().length < 3 || body.trim().length < 3} onClick={send}>
              {busy ? 'Enviando…' : 'Enviar a todos'}
            </button>
          </div>
        </div>
      ) : (
        <button className="btn btn-soft btn-small" onClick={() => setWriting(true)}>+ Escribir un aviso</button>
      )}
    </section>
  )
}
