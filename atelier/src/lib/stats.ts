import { dateLocale } from './store'
import { ancetres } from './texte'
import type { Carte, Page, Qcm, Revision, SessionTravail } from './types'

const JOUR = 86_400_000
const debutJour = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }

export interface Point { cle: string; libelle: string; valeur: number; detail?: string }

/** Cartes révisées par jour sur les `n` derniers jours (aujourd'hui inclus). */
export function revisionsParJour(journal: Revision[], n: number, maintenant = Date.now()): Point[] {
  const compte = new Map<string, number>()
  for (const r of journal) { const k = dateLocale(new Date(r.date)); compte.set(k, (compte.get(k) ?? 0) + 1) }
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(debutJour(maintenant) - (n - 1 - i) * JOUR)
    const k = dateLocale(d)
    return { cle: k, libelle: d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }), valeur: compte.get(k) ?? 0 }
  })
}

/** Charge à venir : cartes dues chaque jour des `n` prochains jours (le retard compte pour aujourd'hui). */
export function previsionCharge(cartes: Carte[], n: number, maintenant = Date.now()): Point[] {
  const debut = debutJour(maintenant)
  const pts = Array.from({ length: n }, (_, i) => {
    const d = new Date(debut + i * JOUR)
    return { cle: dateLocale(d), libelle: i === 0 ? 'auj.' : d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }), valeur: 0 }
  })
  for (const c of cartes) {
    const i = Math.max(0, Math.floor((debutJour(c.echeance) - debut) / JOUR))
    if (i < n) pts[i].valeur++
  }
  return pts
}

/** Taux de réussite (tout sauf « À revoir ») par semaine glissante, sur `n` semaines ; null si aucune révision. */
export function reussiteParSemaine(journal: Revision[], n: number, maintenant = Date.now()): (Point & { total: number })[] {
  const fin = debutJour(maintenant) + JOUR
  return Array.from({ length: n }, (_, i) => {
    const a = fin - (n - i) * 7 * JOUR, b = a + 7 * JOUR
    const semaine = journal.filter((r) => r.date >= a && r.date < b)
    const ok = semaine.filter((r) => r.note !== 'encore').length
    const debut = new Date(a)
    return {
      cle: dateLocale(debut),
      libelle: i === n - 1 ? 'cette sem.' : debut.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }),
      valeur: semaine.length ? Math.round((ok / semaine.length) * 100) : 0,
      total: semaine.length,
      detail: semaine.length ? `${ok}/${semaine.length} réussies` : 'aucune révision',
    }
  })
}

/** Matière (page racine) d'une page. */
export function matiereDe(pages: Page[], pageId: string | null): Page | null {
  if (!pageId) return null
  const page = pages.find((p) => p.id === pageId)
  if (!page) return null
  return ancetres(pages, pageId)[0] ?? page
}

/** Minutes de travail (minuteur) par matière sur les `jours` derniers jours, triées décroissantes. */
export function tempsParMatiere(sessions: SessionTravail[], pages: Page[], jours: number, maintenant = Date.now()): Point[] {
  const depuis = debutJour(maintenant) - (jours - 1) * JOUR
  const m = new Map<string, Point>()
  for (const s of sessions.filter((x) => x.date >= depuis)) {
    const mat = matiereDe(pages, s.pageId)
    const cle = mat?.id ?? '-'
    const p = m.get(cle) ?? { cle, libelle: mat ? mat.titre || 'Sans titre' : 'Sans matière', valeur: 0 }
    p.valeur += s.minutes
    m.set(cle, p)
  }
  return [...m.values()].sort((a, b) => b.valeur - a.valeur)
}

/** Scores successifs des QCM (en %) regroupés par matière, dans l'ordre chronologique. */
export function progressionQcm(qcms: Qcm[], pages: Page[]): { matiere: string; cle: string; scores: { date: number; pct: number; titre: string }[] }[] {
  const m = new Map<string, { matiere: string; cle: string; scores: { date: number; pct: number; titre: string }[] }>()
  for (const q of qcms) {
    const mat = matiereDe(pages, q.pageId)
    const cle = mat?.id ?? '-'
    const g = m.get(cle) ?? { matiere: mat ? mat.titre || 'Sans titre' : 'Sans matière', cle, scores: [] }
    for (const t of q.tentatives) if (t.total) g.scores.push({ date: t.date, pct: Math.round((t.score / t.total) * 100), titre: q.titre })
    m.set(cle, g)
  }
  return [...m.values()].filter((g) => g.scores.length).map((g) => ({ ...g, scores: g.scores.sort((a, b) => a.date - b.date) }))
}
