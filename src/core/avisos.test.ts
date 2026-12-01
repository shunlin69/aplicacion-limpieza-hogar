import { describe, expect, it } from 'vitest'
import { isRecipient, pendingFor, progress, readState, type Aviso, type AvisoRead } from './avisos.ts'

const aviso: Aviso = { id: 'a1', authorId: 'admin', title: 'Cambio en los turnos', body: '...', createdAt: '2026-12-01T22:30:00+00:00', allReadAt: null }
const members = [
  { id: 'admin', joined_at: '2026-11-09T21:52:55+00:00' },
  { id: 'ana', joined_at: '2026-11-09T22:00:00+00:00' },
  { id: 'beto', joined_at: '2026-11-10T00:24:42+00:00' },
  { id: 'caro', joined_at: '2026-11-10T00:30:00+00:00' },
  { id: 'nuevo', joined_at: '2026-12-02T10:00:00+00:00' }, // llegó después del aviso
]
const reads: AvisoRead[] = [
  { avisoId: 'a1', memberId: 'ana', seenAt: '2026-12-01T22:40:00Z', readAt: '2026-12-01T22:41:00Z' },
  { avisoId: 'a1', memberId: 'beto', seenAt: '2026-12-01T23:00:00Z', readAt: null },
]

describe('quién debe leer el aviso', () => {
  it('quien lo escribió no', () => expect(isRecipient(aviso, members[0])).toBe(false))
  it('los que ya estaban sí', () => expect(isRecipient(aviso, members[1])).toBe(true))
  it('quien llegó después no', () => expect(isRecipient(aviso, members[4])).toBe(false))
})

describe('estado de lectura', () => {
  it('leído, visto y pendiente', () => {
    expect(readState(aviso, reads, 'ana')).toBe('leido')
    expect(readState(aviso, reads, 'beto')).toBe('visto')
    expect(readState(aviso, reads, 'caro')).toBe('pendiente')
  })
  it('progreso: 1 de 3 leído, 1 visto', () => {
    expect(progress(aviso, members, reads)).toEqual({ total: 3, read: 1, seen: 1 })
  })
})

describe('avisos que me faltan', () => {
  const otro: Aviso = { ...aviso, id: 'a0', createdAt: '2026-11-30T12:00:00+00:00' }
  it('se muestran los no leídos, del más antiguo al más nuevo', () => {
    expect(pendingFor([aviso, otro], reads, members[3]).map((a) => a.id)).toEqual(['a0', 'a1'])
  })
  it('el visto sigue pendiente hasta tocar ¡Entendido!', () => {
    expect(pendingFor([aviso], reads, members[2]).map((a) => a.id)).toEqual(['a1'])
  })
  it('el leído ya no aparece, ni al autor', () => {
    expect(pendingFor([aviso], reads, members[1])).toEqual([])
    expect(pendingFor([aviso], reads, members[0])).toEqual([])
  })
})
