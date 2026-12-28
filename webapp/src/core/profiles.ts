import { num, objs, str } from './json.ts'
import { iso } from './models.ts'
import { dot, normalized } from '../voice/cluster.ts'

export interface Profile { id: string; name: string; embedding: number[]; sampleCount: number; createdAt: string; updatedAt: string; lastSeenAt?: string; consentAt?: string; notes?: string }
export interface Match { profile: Profile; similarity: number; kind: 'auto' | 'suggested' }

export const AUTO = 0.7
export const SUGGESTED = 0.55
export const MARGIN = 0.08
export const DIM = 256

export function match(v: ArrayLike<number>, profiles: Profile[]): Match | undefined {
  const probe = normalized(Array.from(v))
  const scored = profiles.filter(p => p.name && p.embedding.length === DIM).map(profile => ({ profile, similarity: dot(probe, normalized(profile.embedding)) })).sort((a, b) => b.similarity - a.similarity)
  const best = scored[0]
  if (!best || best.similarity < SUGGESTED) return undefined
  const rival = scored.find(x => x.profile.name !== best.profile.name)
  return { ...best, kind: best.similarity >= AUTO && (!rival || best.similarity - rival.similarity >= MARGIN) ? 'auto' : 'suggested' }
}

export function create(name: string, v: ArrayLike<number>): Profile {
  const now = iso(new Date())
  return { id: crypto.randomUUID().toUpperCase(), name: name.trim(), embedding: Array.from(normalized(Array.from(v))), sampleCount: 1, createdAt: now, updatedAt: now, consentAt: now }
}

export function blend(p: Profile, v: ArrayLike<number>): Profile {
  const fresh = normalized(Array.from(v))
  const w = Math.min(Math.max(1, p.sampleCount), 20)
  return { ...p, embedding: Array.from(normalized(p.embedding.map((x, i) => x * w + fresh[i]))), sampleCount: p.sampleCount + 1, updatedAt: iso(new Date()) }
}

export const readProfiles = (v: unknown): Profile[] => objs(v).flatMap(o => {
  const name = str(o.name)
  const embedding = Array.isArray(o.embedding) ? o.embedding.map(Number) : []
  if (!name || embedding.length !== DIM || !embedding.every(Number.isFinite)) return []
  const now = iso(new Date())
  return [{ id: str(o.id) ?? crypto.randomUUID().toUpperCase(), name, embedding, sampleCount: num(o.sampleCount) ?? 1, createdAt: str(o.createdAt) ?? now, updatedAt: str(o.updatedAt) ?? now, lastSeenAt: str(o.lastSeenAt), consentAt: str(o.consentAt), notes: str(o.notes) }]
})
