import type { Carte, EntreeCorbeille, Examen, Page, Qcm, Revision, Tache } from './types'
import { descendantes } from './texte'

export const DUREE_CORBEILLE = 30 * 24 * 60 * 60 * 1000

interface Contenus { pages: Page[]; cartes: Carte[]; qcms: Qcm[]; taches: Tache[]; examens: Examen[] }

/** Met une page et ses sous-pages à la corbeille ; mémorise les liens pour pouvoir les rétablir. */
export function versCorbeille<T extends Contenus>(etat: T, pageId: string, idEntree: string, maintenant = Date.now()): Contenus & { entree: EntreeCorbeille } {
  const retirees = descendantes(etat.pages, pageId)
  const ids = new Set(retirees.map((p) => p.id))
  const liens: EntreeCorbeille['liens'] = []
  const detacher = <X extends { id: string; pageId: string | null }>(liste: X[], type: EntreeCorbeille['liens'][number]['type']) =>
    liste.map((x) => {
      if (!x.pageId || !ids.has(x.pageId)) return x
      liens.push({ type, id: x.id, pageId: x.pageId })
      return { ...x, pageId: null }
    })
  return {
    pages: etat.pages.filter((p) => !ids.has(p.id)),
    cartes: detacher(etat.cartes, 'cartes'),
    qcms: detacher(etat.qcms, 'qcms'),
    taches: detacher(etat.taches, 'taches'),
    examens: detacher(etat.examens, 'examens'),
    entree: { id: idEntree, supprimeLe: maintenant, pages: retirees, liens },
  }
}

/** Restaure une entrée : pages remises (à la racine si leur parent n'existe plus), liens rétablis s'ils sont encore libres. */
export function depuisCorbeille<T extends Contenus>(etat: T, entree: EntreeCorbeille): Contenus {
  const existantes = new Set(etat.pages.map((p) => p.id))
  const revenues = new Set(entree.pages.map((p) => p.id))
  const pages = [
    ...etat.pages,
    ...entree.pages
      .filter((p) => !existantes.has(p.id))
      .map((p) => (p.parentId && !existantes.has(p.parentId) && !revenues.has(p.parentId) ? { ...p, parentId: null } : p)),
  ]
  const relier = <X extends { id: string; pageId: string | null }>(liste: X[], type: EntreeCorbeille['liens'][number]['type']) => {
    const parId = new Map(entree.liens.filter((l) => l.type === type).map((l) => [l.id, l.pageId]))
    return liste.map((x) => (x.pageId === null && parId.has(x.id) ? { ...x, pageId: parId.get(x.id)! } : x))
  }
  return { pages, cartes: relier(etat.cartes, 'cartes'), qcms: relier(etat.qcms, 'qcms'), taches: relier(etat.taches, 'taches'), examens: relier(etat.examens, 'examens') }
}

export const purgerCorbeille = (corbeille: EntreeCorbeille[], maintenant = Date.now()) =>
  corbeille.filter((e) => maintenant - e.supprimeLe < DUREE_CORBEILLE)

/** Enfants d'une page dans l'ordre d'affichage (ordre choisi, sinon date de création). */
export function enfantsTries(pages: Page[], parentId: string | null): Page[] {
  return pages
    .filter((p) => p.parentId === parentId)
    .sort((a, b) => (a.ordre ?? Number.MAX_SAFE_INTEGER) - (b.ordre ?? Number.MAX_SAFE_INTEGER) || a.creeLe - b.creeLe)
}

export type Position = 'avant' | 'apres' | 'dans'

/**
 * Déplace une page par glisser-déposer : avant/après une page sœur, ou dans une page.
 * Renvoie null si le déplacement est impossible (dans elle-même ou dans une de ses sous-pages).
 */
export function deplacerPage(pages: Page[], id: string, cibleId: string, position: Position): Page[] | null {
  if (id === cibleId) return null
  const cible = pages.find((p) => p.id === cibleId)
  const page = pages.find((p) => p.id === id)
  if (!cible || !page) return null
  const interdits = new Set(descendantes(pages, id).map((p) => p.id))
  const nouveauParent = position === 'dans' ? cible.id : cible.parentId
  if (nouveauParent && interdits.has(nouveauParent)) return null
  const freres = enfantsTries(pages, nouveauParent).filter((p) => p.id !== id)
  const index = position === 'dans' ? freres.length : freres.findIndex((p) => p.id === cibleId) + (position === 'apres' ? 1 : 0)
  freres.splice(index, 0, { ...page, parentId: nouveauParent })
  const ordres = new Map(freres.map((p, i) => [p.id, i]))
  return pages.map((p) => (p.id === id ? { ...p, parentId: nouveauParent, ordre: ordres.get(p.id)! } : ordres.has(p.id) ? { ...p, ordre: ordres.get(p.id)! } : p))
}

const cleJour = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` }

/** Révisions faites aujourd'hui et série de jours consécutifs où l'objectif a été atteint. */
export function objectifEtSerie(journal: Revision[], objectif: number, maintenant = Date.now()): { aujourdhui: number; serie: number; atteint: boolean } {
  const parJour = new Map<string, number>()
  for (const r of journal) parJour.set(cleJour(r.date), (parJour.get(cleJour(r.date)) ?? 0) + 1)
  const jour = (decalage: number) => { const d = new Date(maintenant); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - decalage); return d.getTime() }
  const aujourdhui = parJour.get(cleJour(maintenant)) ?? 0
  const atteint = aujourdhui >= objectif
  // La série compte hier et avant ; aujourd'hui s'y ajoute dès que l'objectif est atteint (on ne la casse pas en cours de journée).
  let serie = 0
  for (let k = 1; (parJour.get(cleJour(jour(k))) ?? 0) >= objectif; k++) serie++
  return { aujourdhui, serie: serie + (atteint ? 1 : 0), atteint }
}
