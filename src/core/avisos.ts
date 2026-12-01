// =============================================================
// Avisos del hogar (lógica pura). La base de datos aplica estas mismas
// reglas en mark_announcement(); la app las usa para mostrar el aviso
// y quién lo leyó.
//
//   - Deben leerlo todos los que ya estaban en el hogar cuando se
//     envió, menos quien lo escribió.
//   - "Visto": le apareció en la app. "Leído": tocó "¡Entendido!".
// =============================================================

export interface Aviso {
  id: string
  authorId: string | null
  title: string
  body: string
  createdAt: string
  allReadAt: string | null
}

export interface AvisoRead {
  avisoId: string
  memberId: string
  seenAt: string
  readAt: string | null
}

export interface AvisoMember {
  id: string
  joined_at?: string | null
}

export type ReadState = 'leido' | 'visto' | 'pendiente'

const t = (iso: string) => Date.parse(iso)

/** ¿Este integrante debe leer el aviso? */
export function isRecipient(aviso: Aviso, m: AvisoMember): boolean {
  if (m.id === aviso.authorId) return false
  return !m.joined_at || t(m.joined_at) <= t(aviso.createdAt)
}

export function recipients<T extends AvisoMember>(aviso: Aviso, members: T[]): T[] {
  return members.filter((m) => isRecipient(aviso, m))
}

export function readState(aviso: Aviso, reads: AvisoRead[], memberId: string): ReadState {
  const r = reads.find((x) => x.avisoId === aviso.id && x.memberId === memberId)
  if (!r) return 'pendiente'
  return r.readAt ? 'leido' : 'visto'
}

/** Cuántos deben leerlo, cuántos lo leyeron y cuántos solo lo vieron */
export function progress(aviso: Aviso, members: AvisoMember[], reads: AvisoRead[]) {
  const who = recipients(aviso, members)
  const states = who.map((m) => readState(aviso, reads, m.id))
  return {
    total: who.length,
    read: states.filter((s) => s === 'leido').length,
    seen: states.filter((s) => s === 'visto').length,
  }
}

/** Avisos que me faltan por leer, del más antiguo al más nuevo */
export function pendingFor(avisos: Aviso[], reads: AvisoRead[], me: AvisoMember): Aviso[] {
  return avisos
    .filter((a) => isRecipient(a, me) && readState(a, reads, me.id) !== 'leido')
    .sort((a, b) => t(a.createdAt) - t(b.createdAt))
}
