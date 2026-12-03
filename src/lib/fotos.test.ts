import { describe, expect, it } from 'vitest'
import { canUploadOriginal, extensionFor, fitSize, isHeic, MAX_BYTES, photoPath } from './fotos'

describe('fotos de respaldo', () => {
  it('achica la foto manteniendo la proporción', () => {
    expect(fitSize(4032, 3024)).toEqual({ w: 1600, h: 1200 }) // iPhone horizontal
    expect(fitSize(3024, 4032)).toEqual({ w: 1200, h: 1600 }) // iPhone vertical
    expect(fitSize(8160, 6120)).toEqual({ w: 1600, h: 1200 }) // Android de 50 MP
  })

  it('no agranda fotos chicas', () => {
    expect(fitSize(800, 600)).toEqual({ w: 800, h: 600 })
  })

  it('nunca deja un lado en cero', () => {
    expect(fitSize(10000, 2)).toEqual({ w: 1600, h: 1 })
  })

  it('guarda cada foto en la carpeta de su hogar y su turno', () => {
    expect(photoPath('h1', 't1', 'f1')).toBe('h1/t1/f1.jpg')
    expect(photoPath('h1', 't1', 'f1', 'png')).toBe('h1/t1/f1.png')
  })

  it('usa la extensión según el tipo de archivo', () => {
    expect(extensionFor('image/jpeg')).toBe('jpg')
    expect(extensionFor('image/png')).toBe('png')
    expect(extensionFor('image/webp')).toBe('webp')
    expect(extensionFor('image/heic')).toBe('jpg')
  })

  it('sube la foto original solo si el almacenamiento la acepta tal cual', () => {
    expect(canUploadOriginal('image/jpeg', 2_000_000)).toBe(true)
    expect(canUploadOriginal('image/webp', MAX_BYTES)).toBe(true)
    expect(canUploadOriginal('image/jpeg', MAX_BYTES + 1)).toBe(false) // muy pesada
    expect(canUploadOriginal('image/heic', 1_000_000)).toBe(false) // formato no aceptado
    expect(canUploadOriginal('image/jpeg', 0)).toBe(false) // vacía (foto aún en la nube)
    expect(canUploadOriginal('', 1_000_000)).toBe(false)
  })

  it('reconoce fotos HEIC por tipo o por nombre', () => {
    expect(isHeic('image/heic', 'IMG_1.HEIC')).toBe(true)
    expect(isHeic('image/heif', 'foto')).toBe(true)
    expect(isHeic('', 'IMG_20261202.heic')).toBe(true)
    expect(isHeic('image/jpeg', 'IMG_1.jpg')).toBe(false)
  })
})
