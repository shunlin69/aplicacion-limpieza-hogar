// Un turno de la semana (ej: Miércoles y jueves = living + comedor + cocina).
// Los admins pueden cambiar el día en que empieza, cuántos días seguidos
// hay para hacerlo y los espacios que incluye.
import { useState } from 'react'
import { describeTemplateDays, maxBlockDays, MAX_DIAS_TURNO } from '../../core/bloques'
import { WEEKDAY_NAMES, type IsoWeekday } from '../../core/dates'
import { shiftMinutes, shiftPoints } from '../../core/effort'
import { templateRule, type ShiftTemplate, type Space } from '../../hooks/useCatalog'
import { mensajeError } from '../../lib/errors'
import { supabase } from '../../lib/supabase'

const DAYS: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7]
const DURATIONS = Array.from({ length: MAX_DIAS_TURNO }, (_, i) => i + 1)

export function TurnoCard({ template, spaces, householdId, isAdmin, onChange }: {
  template: ShiftTemplate
  spaces: Space[]
  householdId: string
  isAdmin: boolean
  onChange: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const included = spaces.filter((s) => template.spaceIds.includes(s.id))
  const rule = templateRule(template)
  const days = template.duration_days
  const dayText = describeTemplateDays(rule, days)
  const maxDays = maxBlockDays(rule)

  async function run(p: PromiseLike<{ error: unknown }>) {
    setError('')
    const { error: err } = await p
    if (err) setError(mensajeError(err))
    onChange()
  }

  const toggleDay = (d: IsoWeekday) => {
    const next = template.weekdays.includes(d) ? template.weekdays.filter((x) => x !== d) : [...template.weekdays, d].sort()
    if (next.length === 0) return setError('El turno necesita al menos un día')
    if (days > maxBlockDays({ kind: 'weekly', weekdays: next })) {
      return setError(`Este turno ya dura ${days} días (${dayText.toLowerCase()}). Marca solo el día en que empieza, o baja los días para hacerlo.`)
    }
    void run(supabase.from('shift_templates').update({ weekdays: next }).eq('id', template.id))
  }

  // Días seguidos para hacerlo. Si el nombre era el de sus días (ej: "Lunes"),
  // se actualiza solo (ej: "Lunes y martes").
  const setDuration = (n: number) => {
    if (n === days) return
    if (n > maxDays) return setError('Con esos días se pisaría con el siguiente inicio de este mismo turno')
    const autoName = template.name === dayText
    void run(
      supabase
        .from('shift_templates')
        .update({ duration_days: n, ...(autoName ? { name: describeTemplateDays(rule, n) } : {}) })
        .eq('id', template.id),
    )
  }

  const toggleSpace = (s: Space) => {
    if (template.spaceIds.includes(s.id)) {
      if (template.spaceIds.length === 1) return setError('El turno necesita al menos un espacio')
      void run(supabase.from('shift_template_spaces').delete().eq('shift_template_id', template.id).eq('space_id', s.id))
    } else {
      void run(supabase.from('shift_template_spaces').insert({ household_id: householdId, shift_template_id: template.id, space_id: s.id }))
    }
  }

  return (
    <article className="card stack">
      <div className="row-between">
        <div>
          <h2 style={{ marginBottom: 2 }}>{template.name}</h2>
          {/* Solo muestra los días si no son obvios por el nombre (ej: turno "Lunes y martes") */}
          {dayText !== template.name && <p className="small muted">{dayText}</p>}
        </div>
        <div className="points-pill">{shiftPoints(included)} pts</div>
      </div>

      <div className="chips">
        {included.map((s) => (
          <span key={s.id} className="chip">
            {s.icon} {s.name}
          </span>
        ))}
      </div>
      <p className="small muted">
        ≈ {shiftMinutes(included)} minutos en total{days > 1 ? ` · la misma persona tiene ${days} días para hacerlo` : ''}
      </p>

      {isAdmin && !editing && (
        <button className="btn btn-soft btn-small" onClick={() => setEditing(true)}>
          Editar turno
        </button>
      )}
      {editing && (
        <div className="stack edit-zone">
          <label className="small muted">{days > 1 ? 'Día en que empieza' : 'Días'}</label>
          <div className="day-toggles">
            {DAYS.map((d) => (
              <button key={d} className={`day-toggle${template.weekdays.includes(d) ? ' on' : ''}`} onClick={() => toggleDay(d)} aria-label={WEEKDAY_NAMES[d]}>
                {WEEKDAY_NAMES[d].slice(0, 2)}
              </button>
            ))}
          </div>
          <label className="small muted">Días seguidos para hacerlo</label>
          <div className="chips">
            {DURATIONS.map((n) => (
              <button key={n} className={`chip chip-toggle${days === n ? ' on' : ''}`} onClick={() => setDuration(n)} disabled={n > maxDays}>
                {n === 1 ? '1 día' : `${n} días`}
              </button>
            ))}
          </div>
          <p className="small muted">
            {days > 1
              ? `${dayText}: la misma persona hace la misma lista en ${days} días seguidos y gana los mismos puntos.`
              : 'Con 2 días, por ejemplo, quien empieza el lunes tiene lunes y martes para hacer la misma lista.'}
          </p>
          <label className="small muted">Espacios que incluye</label>
          <div className="chips">
            {spaces.map((s) => (
              <button key={s.id} className={`chip chip-toggle${template.spaceIds.includes(s.id) ? ' on' : ''}`} onClick={() => toggleSpace(s)}>
                {s.icon} {s.name}
              </button>
            ))}
          </div>
          <button className="btn btn-small" onClick={() => setEditing(false)}>
            Listo
          </button>
        </div>
      )}
      {error && <div className="alert alert-error">{error}</div>}
    </article>
  )
}
