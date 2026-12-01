// Avisos del hogar y quién los leyó (en vivo)
import { useCallback, useEffect, useState } from 'react'
import type { Aviso, AvisoRead } from '../core/avisos'
import { supabase, type Household } from '../lib/supabase'

const DIAS = 60 // se muestran los avisos de los últimos 60 días

export function useAvisos(household: Household | null) {
  const [avisos, setAvisos] = useState<Aviso[]>([])
  const [reads, setReads] = useState<AvisoRead[]>([])

  const load = useCallback(async () => {
    if (!household) return
    const since = new Date(Date.now() - DIAS * 86_400_000).toISOString()
    const { data, error } = await supabase
      .from('announcements')
      .select('id, author_member_id, title, body, created_at, all_read_at')
      .eq('household_id', household.id)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(20)
    if (error) return // si la base aún no tiene avisos, la app sigue igual
    type Row = { id: string; author_member_id: string | null; title: string; body: string; created_at: string; all_read_at: string | null }
    const list = ((data ?? []) as Row[]).map((r) => ({
      id: r.id, authorId: r.author_member_id, title: r.title, body: r.body, createdAt: r.created_at, allReadAt: r.all_read_at,
    }))
    setAvisos(list)
    if (!list.length) return setReads([])
    const r = await supabase.from('announcement_reads').select('announcement_id, member_id, seen_at, read_at').in('announcement_id', list.map((a) => a.id))
    type R = { announcement_id: string; member_id: string; seen_at: string; read_at: string | null }
    setReads(((r.data ?? []) as R[]).map((x) => ({ avisoId: x.announcement_id, memberId: x.member_id, seenAt: x.seen_at, readAt: x.read_at })))
  }, [household])

  useEffect(() => {
    void load()
    if (!household) return
    const filter = `household_id=eq.${household.id}`
    const ch = supabase.channel(`avisos-${household.id}-${crypto.randomUUID()}`)
    for (const table of ['announcements', 'announcement_reads']) ch.on('postgres_changes', { event: '*', schema: 'public', table, filter }, () => void load())
    ch.subscribe()
    return () => {
      void supabase.removeChannel(ch)
    }
  }, [household, load])

  return { avisos, reads, reload: load }
}
