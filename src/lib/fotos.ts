// Fotos de respaldo de los turnos: se achican en el celular antes de subir
// (así suben rápido y no llenan el almacenamiento) y se guardan en un
// bucket privado. Para verlas se piden enlaces firmados que duran 1 hora.
// Si una foto falla, se anota el motivo en client_errors para poder revisarlo.
import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export const BUCKET = 'fotos-turnos'
export const MAX_FOTOS = 4
const MAX_LADO = 1600 // píxeles del lado más largo
const CALIDAD = 0.8

export interface ShiftPhoto {
  id: string
  shiftId: string
  path: string
  uploadedBy: string | null
  createdAt: string
}

/** Tamaño final manteniendo la proporción (nunca agranda) */
export function fitSize(w: number, h: number, max = MAX_LADO): { w: number; h: number } {
  const scale = Math.min(1, max / Math.max(w, h))
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) }
}

// Lo que el almacenamiento acepta (igual que el bucket en la base de datos)
const TIPOS_ACEPTADOS = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
])
export const MAX_BYTES = 5 * 1024 * 1024

/** Extensión del archivo según su tipo (las fotos achicadas siempre son JPEG) */
export const extensionFor = (type: string) => TIPOS_ACEPTADOS.get(type) ?? 'jpg'

/** ¿Se puede subir la foto tal cual, sin achicarla? */
export const canUploadOriginal = (type: string, size: number) => TIPOS_ACEPTADOS.has(type) && size > 0 && size <= MAX_BYTES

/** Fotos HEIC/HEIF (formato de iPhone y de algunos Android): solo Safari las sabe abrir */
export const isHeic = (type: string, name: string) => /hei[cf]/i.test(type) || /\.hei[cf]$/i.test(name)

/** Ruta del archivo en el bucket: <hogar>/<turno>/<id>.<ext> */
export const photoPath = (householdId: string, shiftId: string, id: string, ext = 'jpg') => `${householdId}/${shiftId}/${id}.${ext}`

/** Error al preparar o subir una foto, con lo que pasó por dentro para el registro de errores */
export class PhotoError extends Error {
  readonly step: 'preparar' | 'subir' | 'registrar'
  readonly attempts: string[]
  constructor(message: string, step: PhotoError['step'], attempts: string[] = []) {
    super(message)
    this.name = 'PhotoError'
    this.step = step
    this.attempts = attempts
  }
}

const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e))

/**
 * Carga la imagen esperando "load". No usa img.decode(): en celulares Android
 * con poca memoria decode() falla con fotos grandes aunque la foto esté bien.
 */
function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((ok, ko) => {
    const img = new Image()
    img.onload = () => (img.naturalWidth > 0 ? ok(img) : ko(new Error('imagen sin tamaño')))
    img.onerror = () => ko(new Error('el navegador no pudo abrir la imagen'))
    img.src = url
  })
}

/** Dibuja la imagen achicada y la pasa a JPEG; falla si el dibujo quedó vacío */
async function drawToJpeg(source: CanvasImageSource, w: number, h: number): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('sin lienzo 2d')
    ctx.drawImage(source, 0, 0, w, h)
    // Si el celular se quedó sin memoria, el dibujo sale transparente sin avisar
    const pts = [0.25, 0.5, 0.75].flatMap((x) => [0.25, 0.5, 0.75].map((y) => ctx.getImageData(Math.floor(w * x), Math.floor(h * y), 1, 1).data[3]))
    if (pts.every((a) => a === 0)) throw new Error('el dibujo quedó vacío')
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', CALIDAD))
    if (!blob || !blob.size) throw new Error('no salió el JPEG')
    return blob
  } finally {
    // Libera la memoria del lienzo al tiro (importa en celulares)
    canvas.width = 0
    canvas.height = 0
  }
}

/**
 * Achica la foto y la pasa a JPEG. Prueba varios caminos porque cada celular es distinto:
 *  1. <img> + lienzo: Safari así entiende HEIC y respeta la rotación.
 *  2. createImageBitmap: Chrome la abre ya achicada, con mucha menos memoria.
 *  3. La foto original tal cual, si ya es JPG/PNG/WebP de hasta 5 MB.
 */
export async function compressImage(file: File): Promise<Blob> {
  const attempts: string[] = []
  const url = URL.createObjectURL(file)
  let size: { w: number; h: number } | null = null
  try {
    try {
      const img = await loadImage(url)
      size = fitSize(img.naturalWidth, img.naturalHeight)
      return await drawToJpeg(img, size.w, size.h)
    } catch (e) {
      attempts.push(`img: ${errText(e)}`)
    }

    if (typeof createImageBitmap === 'function') {
      try {
        const bmp = size
          ? await createImageBitmap(file, { resizeWidth: size.w, resizeHeight: size.h, resizeQuality: 'high' })
          : await createImageBitmap(file)
        try {
          const s = size ?? fitSize(bmp.width, bmp.height)
          return await drawToJpeg(bmp, s.w, s.h)
        } finally {
          bmp.close()
        }
      } catch (e) {
        attempts.push(`bitmap: ${errText(e)}`)
      }
    }

    if (canUploadOriginal(file.type, file.size)) return file
    attempts.push(`original: ${file.type || 'sin tipo'}, ${file.size} bytes`)

    if (isHeic(file.type, file.name)) {
      throw new PhotoError(
        'Esta foto está en formato HEIC y este celular no la puede abrir. Sácala directo con la cámara desde el botón Agregar, o cambia la cámara a formato JPG.',
        'preparar',
        attempts,
      )
    }
    if (!file.size) throw new PhotoError('La foto llegó vacía. Si está en la nube (Google Fotos), descárgala primero o sácala de nuevo.', 'preparar', attempts)
    throw new PhotoError('Esa foto no se pudo preparar en este celular. Prueba sacándola de nuevo con la cámara.', 'preparar', attempts)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Anota en la base de datos por qué falló una foto (tipo y peso del archivo,
 * navegador y paso). Nadie lo ve en la app; sirve para encontrar la causa.
 */
async function reportPhotoError(householdId: string, shiftId: string, file: File, e: unknown): Promise<void> {
  const ext = file.name.includes('.') ? file.name.split('.').pop()?.slice(0, 8) : ''
  const detail = {
    shift_id: shiftId,
    step: e instanceof PhotoError ? e.step : 'otro',
    error: errText(e).slice(0, 300),
    attempts: e instanceof PhotoError ? e.attempts.map((a) => a.slice(0, 200)) : [],
    file_type: file.type || null,
    file_ext: ext || null,
    file_bytes: file.size,
    user_agent: navigator.userAgent.slice(0, 300),
    online: navigator.onLine,
  }
  await supabase
    .from('client_errors')
    .insert({ household_id: householdId, context: 'foto_turno', detail })
    .then(
      () => undefined,
      () => undefined,
    )
}

/** Sube una foto a un turno y la registra */
export async function uploadShiftPhoto(householdId: string, shiftId: string, file: File): Promise<void> {
  try {
    const blob = await compressImage(file)
    const type = TIPOS_ACEPTADOS.has(blob.type) ? blob.type : 'image/jpeg'
    const path = photoPath(householdId, shiftId, crypto.randomUUID(), extensionFor(type))
    const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: type, upsert: false })
    if (up.error) throw new PhotoError(up.error.message, 'subir')
    const { error } = await supabase.rpc('add_shift_photo', { p_shift: shiftId, p_path: path })
    if (error) {
      // Si no se pudo registrar, no deja el archivo suelto
      await supabase.functions.invoke('fotos', { body: { action: 'discard', path } }).catch(() => undefined)
      throw new PhotoError(error.message, 'registrar')
    }
  } catch (e) {
    await reportPhotoError(householdId, shiftId, file, e)
    throw e
  }
}

/** Quita una foto (registro y archivo). Lo hace el servidor tras revisar el permiso. */
export async function removeShiftPhoto(photoId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke<{ ok?: boolean; error?: string }>('fotos', { body: { action: 'remove', id: photoId } })
  if (error) {
    // El mensaje del servidor viene en el cuerpo de la respuesta
    const ctx = (error as { context?: Response }).context
    const msg = ctx ? await ctx.json().then((j: { error?: string }) => j.error).catch(() => undefined) : undefined
    throw new Error(msg ?? error.message)
  }
  if (data?.error) throw new Error(data.error)
}

// Enlaces firmados en memoria para no pedirlos cada vez
const urlCache = new Map<string, { url: string; until: number }>()

export async function signedUrls(paths: string[]): Promise<Record<string, string>> {
  const now = Date.now()
  const out: Record<string, string> = {}
  const missing: string[] = []
  for (const p of paths) {
    const c = urlCache.get(p)
    if (c && c.until > now) out[p] = c.url
    else missing.push(p)
  }
  if (missing.length) {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrls(missing, 3600)
    for (const d of data ?? []) {
      if (!d.signedUrl || !d.path) continue
      out[d.path] = d.signedUrl
      urlCache.set(d.path, { url: d.signedUrl, until: now + 50 * 60_000 })
    }
  }
  return out
}

/** Fotos de varios turnos, al día en tiempo real */
export function useShiftPhotos(householdId: string | undefined, shiftIds: string[]) {
  const [photos, setPhotos] = useState<Record<string, ShiftPhoto[]>>({})
  const key = [...shiftIds].sort().join(',')

  const load = useCallback(async () => {
    const ids = key ? key.split(',') : []
    if (!householdId || !ids.length) {
      setPhotos({})
      return
    }
    const { data } = await supabase
      .from('shift_photos')
      .select('id, shift_id, path, uploaded_by, created_at')
      .in('shift_id', ids)
      .order('created_at')
    const map: Record<string, ShiftPhoto[]> = {}
    for (const r of (data ?? []) as { id: string; shift_id: string; path: string; uploaded_by: string | null; created_at: string }[]) {
      ;(map[r.shift_id] ??= []).push({ id: r.id, shiftId: r.shift_id, path: r.path, uploadedBy: r.uploaded_by, createdAt: r.created_at })
    }
    setPhotos(map)
  }, [householdId, key])

  useEffect(() => {
    void load()
    if (!householdId || !key) return
    const ch = supabase
      .channel(`fotos-${householdId}-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shift_photos', filter: `household_id=eq.${householdId}` }, () => void load())
      .subscribe()
    return () => {
      void supabase.removeChannel(ch)
    }
  }, [householdId, key, load])

  return { photos, reload: load }
}
