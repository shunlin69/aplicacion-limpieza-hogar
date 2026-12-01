import { describe, expect, it } from 'vitest'
import { blockEnd, blockLength, describeDays, describeTemplateDays, inBlock, maxBlockDays, shortRange, turnoDias } from './bloques.ts'

const LUN = '2026-11-30'
const MAR = '2026-12-01'
const MIE = '2026-12-02'

describe('días de un turno', () => {
  it('fin del bloque', () => {
    expect(blockEnd(LUN, 1)).toBe(LUN)
    expect(blockEnd(LUN, 2)).toBe(MAR)
    expect(blockEnd(LUN, 3)).toBe(MIE)
    expect(blockEnd(LUN, 0)).toBe(LUN)
  })
  it('largo y pertenencia', () => {
    expect(blockLength(LUN, LUN)).toBe(1)
    expect(blockLength(LUN, MAR)).toBe(2)
    expect(inBlock(MAR, LUN, MAR)).toBe(true)
    expect(inBlock(MIE, LUN, MAR)).toBe(false)
    expect(inBlock('2026-11-29', LUN, MAR)).toBe(false)
  })
})

describe('textos', () => {
  it('nombres de los días', () => {
    expect(describeDays(LUN)).toBe('Lunes')
    expect(describeDays(LUN, MAR)).toBe('Lunes y martes')
    expect(describeDays(LUN, MIE)).toBe('Lunes a miércoles')
    expect(describeDays('2026-12-06', '2026-12-07')).toBe('Domingo y lunes')
  })
  it('fechas cortas', () => {
    expect(shortRange(MAR)).toBe('1 dic')
    expect(shortRange('2026-12-07', '2026-12-08')).toBe('7 y 8 dic')
    expect(shortRange(LUN, MAR)).toBe('30 nov y 1 dic')
    expect(shortRange('2026-12-07', '2026-12-09')).toBe('7 al 9 dic')
  })
  it('para frases', () => {
    expect(turnoDias('2026-12-09')).toBe('miércoles 9 dic')
    expect(turnoDias('2026-12-09', '2026-12-10')).toBe('miércoles y jueves 9 y 10 dic')
  })
  it('tarjeta del turno', () => {
    expect(describeTemplateDays({ kind: 'weekly', weekdays: [1] }, 2)).toBe('Lunes y martes')
    expect(describeTemplateDays({ kind: 'weekly', weekdays: [3] }, 2)).toBe('Miércoles y jueves')
    expect(describeTemplateDays({ kind: 'weekly', weekdays: [5] }, 1)).toBe('Viernes')
    expect(describeTemplateDays({ kind: 'weekly', weekdays: [1, 4] }, 2)).toBe('Lunes y jueves · 2 días cada vez')
  })
})

describe('máximo de días sin pisarse', () => {
  it('un inicio por semana: hasta 3', () => expect(maxBlockDays({ kind: 'weekly', weekdays: [1] })).toBe(3))
  it('lunes y miércoles: hasta 2', () => expect(maxBlockDays({ kind: 'weekly', weekdays: [1, 3] })).toBe(2))
  it('lunes y martes: 1', () => expect(maxBlockDays({ kind: 'weekly', weekdays: [1, 2] })).toBe(1))
  it('viernes y lunes (cruza el fin de semana): hasta 3', () => expect(maxBlockDays({ kind: 'weekly', weekdays: [1, 5] })).toBe(3))
  it('cada 2 días: hasta 2', () => expect(maxBlockDays({ kind: 'every_n_days', intervalDays: 2, anchor: LUN })).toBe(2))
})
