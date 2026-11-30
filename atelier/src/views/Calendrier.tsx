import { useMemo, useState } from 'react'
import { aujourdhui, dateLocale, useStore } from '../lib/store'
import { usePlans } from '../components/PlanRevision'
import { Icone } from '../components/Icone'

const JOURS = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.']

interface Evenement { type: 'examen' | 'tache' | 'seance'; titre: string; fait?: boolean; ouvrir?: () => void }

/** Les 6 semaines affichées pour un mois (commence un lundi). */
function grilleMois(annee: number, mois: number): string[] {
  const premier = new Date(annee, mois, 1)
  const decalage = (premier.getDay() + 6) % 7
  return Array.from({ length: 42 }, (_, i) => dateLocale(new Date(annee, mois, 1 - decalage + i)))
}

export function Calendrier() {
  const { examens, taches, journalRevisions, aller } = useStore()
  const plans = usePlans()
  const jour = aujourdhui()
  const [curseur, setCurseur] = useState(() => { const d = new Date(); return { annee: d.getFullYear(), mois: d.getMonth() } })
  const [choisi, setChoisi] = useState(jour)

  const parJour = useMemo(() => {
    const m = new Map<string, Evenement[]>()
    const ajouter = (d: string, e: Evenement) => m.set(d, [...(m.get(d) ?? []), e])
    for (const e of examens) ajouter(e.date, { type: 'examen', titre: e.titre, ouvrir: e.pageId ? () => aller({ type: 'page', pageId: e.pageId! }) : undefined })
    for (const t of taches) if (t.echeance) ajouter(t.echeance, { type: 'tache', titre: t.titre, fait: t.statut === 'fait', ouvrir: () => aller({ type: 'taches' }) })
    for (const { examen, jours } of plans) {
      for (const j of jours) for (const s of j.seances) {
        const fait = examen.faits?.some((k) => k.startsWith(`${j.date}|${s.type}|${s.pageId ?? ''}`))
        ajouter(j.date, { type: 'seance', titre: `${s.type === 'examen-blanc' ? 'Examen blanc' : s.type === 'apprendre' ? 'Apprendre' : 'Revoir'} : ${s.titre}`, fait, ouvrir: () => aller(s.pageId ? { type: 'page', pageId: s.pageId } : { type: 'qcm' }) })
      }
    }
    return m
  }, [examens, taches, plans, aller])

  const revisions = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of journalRevisions) { const d = dateLocale(new Date(r.date)); m.set(d, (m.get(d) ?? 0) + 1) }
    return m
  }, [journalRevisions])

  const cases = grilleMois(curseur.annee, curseur.mois)
  const changer = (n: number) => setCurseur(({ annee, mois }) => { const d = new Date(annee, mois + n, 1); return { annee: d.getFullYear(), mois: d.getMonth() } })
  const detail = parJour.get(choisi) ?? []

  return (
    <section className="vue large">
      <header className="vue-entete">
        <h1>Calendrier</h1>
        <div className="ligne">
          <button className="bouton" aria-label="Mois précédent" onClick={() => changer(-1)}><Icone nom="fleche" taille={14} style={{ transform: 'scaleX(-1)' }} /></button>
          <span className="mois">{new Date(curseur.annee, curseur.mois, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</span>
          <button className="bouton" aria-label="Mois suivant" onClick={() => changer(1)}><Icone nom="fleche" taille={14} /></button>
          <button className="bouton" onClick={() => { const d = new Date(); setCurseur({ annee: d.getFullYear(), mois: d.getMonth() }); setChoisi(jour) }}>Aujourd’hui</button>
        </div>
      </header>
      <div className="calendrier">
        {JOURS.map((j) => <div key={j} className="cal-entete etiquette">{j}</div>)}
        {cases.map((d) => {
          const evs = parJour.get(d) ?? []
          const horsMois = Number(d.slice(5, 7)) - 1 !== curseur.mois
          const nb = revisions.get(d)
          return (
            <button key={d} className={'cal-case' + (horsMois ? ' hors' : '') + (d === jour ? ' aujourdhui' : '') + (d === choisi ? ' choisi' : '')} onClick={() => setChoisi(d)}>
              <span className="cal-num">{Number(d.slice(8))}</span>
              {evs.slice(0, 3).map((e, i) => <span key={i} className={'cal-ev ' + e.type + (e.fait ? ' fait' : '')}>{e.titre}</span>)}
              {evs.length > 3 && <span className="cal-plus">+{evs.length - 3}</span>}
              {nb ? <span className="cal-revisions mono" title={`${nb} carte(s) révisée(s)`}>{nb}</span> : null}
            </button>
          )
        })}
      </div>
      <div className="panneau cal-detail">
        <h3>{new Date(choisi + 'T00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
        {!detail.length && !revisions.get(choisi) && <p className="vide">Rien ce jour-là.</p>}
        {detail.map((e, i) => (
          <div key={i} className="ligne-donnee">
            <span className={'badge-seance ' + (e.type === 'examen' ? 'examen-blanc' : e.type === 'tache' ? 'apprendre' : 'revoir')}>{e.type === 'examen' ? 'Examen' : e.type === 'tache' ? 'Tâche' : 'Séance'}</span>
            {e.ouvrir ? <button className={'lien' + (e.fait ? ' barre' : '')} onClick={e.ouvrir}>{e.titre}</button> : <span>{e.titre}</span>}
          </div>
        ))}
        {revisions.get(choisi) ? <p className="aide">{revisions.get(choisi)} carte(s) révisée(s) ce jour-là.</p> : null}
      </div>
    </section>
  )
}
