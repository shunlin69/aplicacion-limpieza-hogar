// Calendario semanal de toda la casa: quién limpia qué día, quién descansa,
// ausencias y turnos que se deben. Todo visible para todos.
import { useState } from 'react'
import { addDays, localDateOf, weekDays, weekStart as weekStartOf, type LocalDate } from '../../core/dates'
import { useWeek, type WeekShift } from '../../hooks/useWeek'
import { describeDays, inBlock, shortRange } from '../../core/bloques'
import { shiftPhase } from '../../core/completion'
import { useApp } from '../../state/AppState'
import { Avatar } from '../../ui/Avatar'
import { ShiftCard } from '../../ui/ShiftCard'
import { BotonCambio } from '../cambios/BotonCambio'
import { useSwaps } from '../../hooks/useSwaps'
import { useShiftPhotos } from '../../lib/fotos'
import { BotonFotos } from '../fotos/FotosTurno'

const fmtDay = (d: string) => new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`))

/**
 * Agrupa los días de la semana: un turno de varios días (ej: lunes y martes)
 * se muestra una sola vez bajo "Lunes y martes", sin repetir el martes.
 */
function weekSections(week: LocalDate, shifts: WeekShift[]) {
  const out: { from: LocalDate; to: LocalDate; shifts: WeekShift[] }[] = []
  let coveredUntil = ''
  for (const d of weekDays(week)) {
    const starting = shifts.filter((s) => s.date === d)
    if (!starting.length && d <= coveredUntil) continue // es parte del turno de arriba
    const to = starting.reduce((m, s) => (s.endDate > m ? s.endDate : m), d)
    if (to > coveredUntil) coveredUntil = to
    out.push({ from: d, to, shifts: starting })
  }
  return out
}

export function SemanaPage() {
  const { household, members, me } = useApp()
  const tz = household?.timezone ?? 'America/Santiago'
  const today = localDateOf(new Date(), tz)
  const [week, setWeek] = useState(() => weekStartOf(today))
  const { shifts, checks, cutoffOf, isProjection, debts, absences, loading } = useWeek(household, members, week)

  const { swaps } = useSwaps(household)
  const fotos = useShiftPhotos(household?.id, shifts.flatMap((s) => (s.id ? [s.id] : [])))
  const name = (id: string) => members.find((m) => m.id === id)?.profile.display_name ?? 'alguien'
  const participants = members.filter((m) => m.participates)
  const resting = participants.filter((m) => !shifts.some((s) => s.memberId === m.id))
  const weekAbsences = absences.filter((a) => a.weekStart === week)
  const openDebts = debts.filter((d) => !d.settledWeek)
  const isCurrent = week === weekStartOf(today)
  // Pie de cada turno: fotos de respaldo y pedir cambio (si es mío y viene)
  const pie = (s: (typeof shifts)[number]) => {
    const ph = s.id ? fotos.photos[s.id] : undefined
    const cambio = s.id && s.memberId === me?.id && s.status === 'pending' && s.date >= today
    if (!ph && !cambio) return undefined
    return (
      <>
        {ph && <BotonFotos photos={ph} title={`${describeDays(s.date, s.endDate)} ${shortRange(s.date, s.endDate)} · ${name(s.memberId ?? '')}`} />}
        {cambio && <BotonCambio shift={s} swaps={swaps} today={today} />}
      </>
    )
  }

  return (
    <div className="page">
      <h1 className="page-title">Semana</h1>

      <div className="week-nav">
        <button className="btn btn-soft btn-small" onClick={() => setWeek(addDays(week, -7))} aria-label="Semana anterior">‹</button>
        <div style={{ textAlign: 'center' }}>
          <div className="member-name">{isCurrent ? 'Esta semana' : week === addDays(weekStartOf(today), 7) ? 'Próxima semana' : `Semana del ${fmtDay(week)}`}</div>
          <div className="small muted">{fmtDay(week)} al {fmtDay(addDays(week, 6))}</div>
        </div>
        <button className="btn btn-soft btn-small" onClick={() => setWeek(addDays(week, 7))} aria-label="Semana siguiente">›</button>
      </div>

      {!household?.rotation_start ? (
        <div className="card empty">
          <span className="big">🎲</span>
          <p className="muted">La rotación aún no empieza. Un admin debe hacer el sorteo del orden en Ajustes.</p>
        </div>
      ) : week < household.rotation_start ? (
        <div className="card empty">
          <span className="big">⏳</span>
          <p className="muted">La rotación parte el lunes {fmtDay(household.rotation_start)}.</p>
          <button className="btn btn-soft btn-small" style={{ marginTop: 12 }} onClick={() => setWeek(household.rotation_start!)}>Ver la primera semana</button>
        </div>
      ) : loading ? (
        <div className="spinner" style={{ marginTop: 40 }} />
      ) : (
        <>
          {isProjection && <div className="alert alert-info small">🔮 Proyección: así quedaría según la rotación. Se confirma el domingo anterior a las 18:00.</div>}

          {weekSections(week, shifts).map(({ from, to, shifts: dayShifts }) => {
            const isToday = inBlock(today, from, to)
            return (
              <section key={from} className={`day${isToday ? ' day-today' : ''}${dayShifts.length ? '' : ' day-free'}`}>
                <div className="day-label">
                  <b>{describeDays(from, to)}</b> <span className="muted small">{shortRange(from, to)}</span>
                  {isToday && <span className="badge badge-me">Hoy</span>}
                </div>
                {dayShifts.length ? dayShifts.map((s) => <ShiftCard key={s.templateId + s.date} shift={s} members={members} meId={me?.id} compact showDays={s.endDate !== to} checked={(s.id && checks[s.id]) || []} late={s.status === 'pending' && shiftPhase(today, s.date, cutoffOf(s.date, s.endDate), s.endDate) === 'late'} footer={pie(s)} />) : <span className="small muted">Sin turno</span>}
              </section>
            )
          })}

          {resting.length > 0 && (
            <div className="card row" style={{ flexWrap: 'wrap' }}>
              <span>😴 Descansa{resting.length > 1 ? 'n' : ''}:</span>
              {resting.map((m) => (
                <span key={m.id} className="row" style={{ gap: 6 }}>
                  <Avatar profile={m.profile} /> <b>{m.profile.display_name}</b>
                </span>
              ))}
            </div>
          )}

          {weekAbsences.length > 0 && (
            <div className="card stack">
              <h2>📚 No disponibles esta semana</h2>
              {weekAbsences.map((a) => (
                <p key={a.id}>
                  <b>{name(a.memberId)}</b>
                  {a.reason ? ` · ${a.reason}` : ''}
                </p>
              ))}
            </div>
          )}
        </>
      )}

      {openDebts.length > 0 && (
        <div className="card stack">
          <h2>🤝 Turnos por devolver</h2>
          {openDebts.map((d) => (
            <p key={d.id}>
              <b>{name(d.debtorId)}</b> le debe un turno a <b>{name(d.creditorId)}</b>
            </p>
          ))}
          <p className="small muted">Se devuelven solos en la próxima semana de descanso de quien debe.</p>
        </div>
      )}
    </div>
  )
}
