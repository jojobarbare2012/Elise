import { describe, expect, it } from 'vitest'
import { matiereDe, previsionCharge, progressionQcm, reussiteParSemaine, revisionsParJour, tempsParMatiere } from './stats'
import type { Carte, Page, Qcm, Revision } from './types'

const maintenant = new Date(2026, 10, 30, 15).getTime()
const jour = (d: number, h = 10) => new Date(2026, 10, d, h).getTime()
const rev = (d: number, note: Revision['note'] = 'bien'): Revision => ({ date: jour(d), carteId: 'c', pageId: null, note })
const page = (id: string, parentId: string | null): Page => ({ id, parentId, titre: id, icone: 'page', contenu: null, creeLe: 0, modifieLe: 0 })
const pages = [page('bio', null), page('ch1', 'bio'), page('sous', 'ch1'), page('physio', null)]

describe('statistiques', () => {
  it('révisions par jour, aujourd’hui en dernier', () => {
    const p = revisionsParJour([rev(30), rev(30), rev(28)], 3, maintenant)
    expect(p.map((x) => x.valeur)).toEqual([1, 0, 2])
  })
  it('prévision : le retard compte pour aujourd’hui', () => {
    const c = (echeance: number) => ({ echeance }) as Carte
    const p = previsionCharge([c(jour(20)), c(jour(30, 20)), c(jour(30 + 2)), c(jour(30 + 40))], 7, maintenant)
    expect(p.map((x) => x.valeur)).toEqual([2, 0, 1, 0, 0, 0, 0])
  })
  it('réussite par semaine (tout sauf « À revoir »)', () => {
    const p = reussiteParSemaine([rev(29), rev(29, 'encore'), rev(30, 'facile'), rev(30, 'difficile'), rev(10)], 2, maintenant)
    expect(p[1]).toMatchObject({ valeur: 75, total: 4 })
    expect(p[0]).toMatchObject({ valeur: 0, total: 0, detail: 'aucune révision' })
  })
  it('matière = page racine', () => {
    expect(matiereDe(pages, 'sous')?.id).toBe('bio')
    expect(matiereDe(pages, 'physio')?.id).toBe('physio')
    expect(matiereDe(pages, null)).toBeNull()
  })
  it('temps par matière sur la période, trié', () => {
    const s = [{ id: '1', date: jour(30), minutes: 25, pageId: 'sous' }, { id: '2', date: jour(29), minutes: 25, pageId: 'ch1' },
      { id: '3', date: jour(30), minutes: 25, pageId: 'physio' }, { id: '4', date: jour(1), minutes: 99, pageId: 'physio' }, { id: '5', date: jour(30), minutes: 10, pageId: null }]
    expect(tempsParMatiere(s, pages, 7, maintenant).map((p) => [p.libelle, p.valeur])).toEqual([['bio', 50], ['physio', 25], ['Sans matière', 10]])
  })
  it('progression des QCM par matière, chronologique', () => {
    const q = (id: string, pageId: string, t: [number, number, number][]): Qcm => ({ id, titre: id, source: '', pageId, creeLe: 0, questions: [], tentatives: t.map(([date, score, total], i) => ({ id: id + i, date, score, total, erreurs: [] })) })
    const g = progressionQcm([q('a', 'ch1', [[jour(20), 5, 10]]), q('b', 'sous', [[jour(10), 2, 10], [jour(25), 9, 10]]), q('c', 'physio', [])], pages)
    expect(g).toHaveLength(1)
    expect(g[0].scores.map((s) => s.pct)).toEqual([20, 50, 90])
  })
})

import { maxRond } from '../components/Graphiques'
describe('axe des graphiques', () => {
  it('maximum rond pour des graduations entières', () => {
    expect([0, 1, 2, 3, 7, 12, 21, 48, 99, 130].map(maxRond)).toEqual([1, 1, 2, 5, 10, 20, 50, 50, 100, 200])
  })
})
