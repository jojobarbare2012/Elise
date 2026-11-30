import { describe, expect, it } from 'vitest'
import { deplacerPage, depuisCorbeille, enfantsTries, objectifEtSerie, purgerCorbeille, versCorbeille } from './organisation'
import type { Carte, Page, Revision } from './types'

const page = (id: string, parentId: string | null, creeLe = 0): Page => ({ id, parentId, titre: id, icone: 'page', contenu: null, creeLe, modifieLe: 0 })
const carte = (id: string, pageId: string | null) => ({ id, pageId, recto: 'q', verso: 'r', facilite: 2.5, intervalle: 0, repetitions: 0, echeance: 0 }) as Carte

describe('corbeille', () => {
  const etat = {
    pages: [page('bio', null), page('ch1', 'bio'), page('ch2', 'bio'), page('sous', 'ch1'), page('autre', null)],
    cartes: [carte('c1', 'ch1'), carte('c2', 'sous'), carte('c3', 'autre')],
    qcms: [], taches: [], examens: [{ id: 'e', titre: 'Partiel', date: '2026-12-10', pageId: 'ch1' }],
  }
  it('retire la page et ses sous-pages, détache les liens et les mémorise', () => {
    const r = versCorbeille(etat, 'ch1', 'x', 1000)
    expect(r.pages.map((p) => p.id)).toEqual(['bio', 'ch2', 'autre'])
    expect(r.cartes.map((c) => c.pageId)).toEqual([null, null, 'autre'])
    expect(r.examens[0].pageId).toBeNull()
    expect(r.entree.pages.map((p) => p.id).sort()).toEqual(['ch1', 'sous'])
    expect(r.entree.liens).toHaveLength(3)
  })
  it('restaure pages et liens à l’identique', () => {
    const r = versCorbeille(etat, 'ch1', 'x')
    const s = depuisCorbeille(r, r.entree)
    expect(s.pages.find((p) => p.id === 'sous')?.parentId).toBe('ch1')
    expect(s.pages.find((p) => p.id === 'ch1')?.parentId).toBe('bio')
    expect(s.cartes.map((c) => c.pageId)).toEqual(['ch1', 'sous', 'autre'])
    expect(s.examens[0].pageId).toBe('ch1')
  })
  it('restaure à la racine si le parent a disparu entre-temps', () => {
    const r = versCorbeille(etat, 'ch1', 'x')
    const sansBio = { ...r, pages: r.pages.filter((p) => p.id !== 'bio') }
    expect(depuisCorbeille(sansBio, r.entree).pages.find((p) => p.id === 'ch1')?.parentId).toBeNull()
  })
  it('ne rattache pas un élément déjà relié ailleurs entre-temps', () => {
    const r = versCorbeille(etat, 'ch1', 'x')
    const deplace = { ...r, cartes: r.cartes.map((c) => (c.id === 'c1' ? { ...c, pageId: 'autre' } : c)) }
    expect(depuisCorbeille(deplace, r.entree).cartes.find((c) => c.id === 'c1')?.pageId).toBe('autre')
  })
  it('vide les entrées de plus de 30 jours', () => {
    const j = 24 * 3600 * 1000
    const c = [{ id: 'a', supprimeLe: 0, pages: [], liens: [] }, { id: 'b', supprimeLe: 20 * j, pages: [], liens: [] }]
    expect(purgerCorbeille(c, 31 * j).map((e) => e.id)).toEqual(['b'])
  })
})

describe('glisser-déposer des pages', () => {
  const pages = [page('a', null, 1), page('b', null, 2), page('c', null, 3), page('a1', 'a', 4), page('a2', 'a', 5)]
  const ordre = (ps: Page[], parent: string | null) => enfantsTries(ps, parent).map((p) => p.id)
  it('réordonne entre sœurs', () => {
    expect(ordre(deplacerPage(pages, 'c', 'a', 'avant')!, null)).toEqual(['c', 'a', 'b'])
    expect(ordre(deplacerPage(pages, 'a', 'b', 'apres')!, null)).toEqual(['b', 'a', 'c'])
  })
  it('range une page dans une autre (en dernier)', () => {
    const r = deplacerPage(pages, 'c', 'a', 'dans')!
    expect(ordre(r, 'a')).toEqual(['a1', 'a2', 'c'])
    expect(ordre(r, null)).toEqual(['a', 'b'])
  })
  it('sort une sous-page au niveau supérieur', () => {
    expect(ordre(deplacerPage(pages, 'a2', 'b', 'avant')!, null)).toEqual(['a', 'a2', 'b', 'c'])
  })
  it('refuse les boucles et les cibles invalides', () => {
    expect(deplacerPage(pages, 'a', 'a1', 'dans')).toBeNull()
    expect(deplacerPage(pages, 'a', 'a1', 'avant')).toBeNull()
    expect(deplacerPage(pages, 'a', 'a', 'dans')).toBeNull()
    expect(deplacerPage(pages, 'a', 'inconnue', 'dans')).toBeNull()
  })
})

describe('objectif quotidien et série', () => {
  const jour = (d: number, n: number): Revision[] => Array.from({ length: n }, (_, i) => ({ date: new Date(2026, 10, d, 9, i).getTime(), carteId: 'c', pageId: null, note: 'bien' }))
  const maintenant = new Date(2026, 10, 30, 18).getTime()
  it('compte les jours consécutifs où l’objectif est atteint', () => {
    const journal = [...jour(26, 25), ...jour(27, 3), ...jour(28, 20), ...jour(29, 22), ...jour(30, 5)]
    expect(objectifEtSerie(journal, 20, maintenant)).toEqual({ aujourdhui: 5, serie: 2, atteint: false })
  })
  it('aujourd’hui s’ajoute dès que l’objectif est atteint', () => {
    const journal = [...jour(29, 20), ...jour(30, 20)]
    expect(objectifEtSerie(journal, 20, maintenant)).toEqual({ aujourdhui: 20, serie: 2, atteint: true })
  })
  it('série nulle si hier est raté', () => {
    expect(objectifEtSerie([...jour(28, 30)], 20, maintenant).serie).toBe(0)
  })
})
