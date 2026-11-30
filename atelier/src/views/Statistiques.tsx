import { useMemo } from 'react'
import { useStore } from '../lib/store'
import { objectifEtSerie } from '../lib/organisation'
import { previsionCharge, progressionQcm, reussiteParSemaine, revisionsParJour, tempsParMatiere } from '../lib/stats'
import { SEUIL_MAITRISE_JOURS } from '../lib/maitrise'
import { Module } from '../components/Module'
import { Barres, BarresH, Courbe } from '../components/Graphiques'

export const OBJECTIF_DEFAUT = 20

export function Statistiques() {
  const { journalRevisions, cartes, qcms, sessions, pages, reglages, majReglages } = useStore()
  const objectif = reglages.objectifCartes ?? OBJECTIF_DEFAUT
  const o = objectifEtSerie(journalRevisions, objectif)
  const parJour = useMemo(() => revisionsParJour(journalRevisions, 30), [journalRevisions])
  const prevision = useMemo(() => previsionCharge(cartes, 14), [cartes])
  const reussite = useMemo(() => reussiteParSemaine(journalRevisions, 8), [journalRevisions])
  const temps = useMemo(() => tempsParMatiere(sessions, pages, 30), [sessions, pages])
  const progression = useMemo(() => progressionQcm(qcms, pages), [qcms, pages])
  const maitrisees = cartes.filter((c) => c.intervalle >= SEUIL_MAITRISE_JOURS).length
  const sur30 = journalRevisions.filter((r) => r.date >= Date.now() - 30 * 86_400_000)
  const taux = sur30.length ? Math.round((sur30.filter((r) => r.note !== 'encore').length / sur30.length) * 100) : null
  const minutes30 = temps.reduce((n, p) => n + p.valeur, 0)

  return (
    <section className="vue large">
      <header className="vue-entete">
        <h1>Statistiques</h1>
        <label className="objectif">
          Objectif
          <input type="number" min={1} max={500} value={objectif}
            onChange={(e) => majReglages({ objectifCartes: Math.min(500, Math.max(1, Number(e.target.value) || OBJECTIF_DEFAUT)) })} />
          cartes / jour
        </label>
      </header>

      <div className="tuiles">
        <div className="tuile">
          <span className="tuile-nb">{o.aujourdhui}<small>/{objectif}</small></span>
          <span>cartes révisées aujourd’hui{o.atteint ? ' : objectif atteint' : ''}</span>
          <span className="jauge"><span style={{ width: `${Math.min(100, (o.aujourdhui / objectif) * 100)}%` }} /></span>
        </div>
        <div className="tuile"><span className="tuile-nb">{o.serie}</span><span>jour(s) d’affilée à l’objectif</span></div>
        <div className="tuile"><span className="tuile-nb">{taux === null ? '--' : `${taux} %`}</span><span>de réussite aux cartes (30 jours)</span></div>
        <div className="tuile"><span className="tuile-nb">{maitrisees}<small>/{cartes.length}</small></span><span>cartes maîtrisées (≥ {SEUIL_MAITRISE_JOURS} jours)</span></div>
      </div>

      <div className="grille-stats">
        <Module titre="Cartes révisées, 30 derniers jours" icone="graphique">
          {journalRevisions.length ? <Barres points={parJour} titre="Cartes révisées par jour" etiquettesTous={5} /> : <p className="vide">Les révisions de cartes s’afficheront ici.</p>}
        </Module>
        <Module titre="Charge à venir, 14 jours" icone="calendrier">
          {cartes.length ? <Barres points={prevision} titre="Cartes dues par jour" etiquettesTous={2} /> : <p className="vide">Aucune carte pour l’instant.</p>}
          <p className="aide">Cartes à réviser chaque jour si tu suis le rythme (le retard compte pour aujourd’hui).</p>
        </Module>
        <Module titre="Taux de réussite par semaine" icone="cible">
          {journalRevisions.length ? <Barres points={reussite} unite=" %" titre="Taux de réussite hebdomadaire" /> : <p className="vide">Pas encore de révisions.</p>}
        </Module>
        <Module titre={`Temps de travail par matière (30 jours : ${Math.floor(minutes30 / 60)} h ${minutes30 % 60} min)`} icone="planning">
          {temps.length ? <BarresH points={temps} unite=" min" /> : <p className="vide">Lance le minuteur en choisissant une matière : le temps s’affichera ici.</p>}
        </Module>
        <Module titre="Progression aux QCM par matière" icone="qcm" className="large-stats">
          {!progression.length && <p className="vide">Passe des QCM : chaque matière aura sa courbe.</p>}
          <div className="multiples">
            {progression.map((g) => (
              <div key={g.cle} className="multiple">
                <div className="etiquette">{g.matiere} · {g.scores.length} QCM</div>
                <Courbe valeurs={g.scores.map((s) => s.pct)} libelles={g.scores.map((s) => `${new Date(s.date).toLocaleDateString('fr-FR')} · ${s.titre}`)} />
              </div>
            ))}
          </div>
        </Module>
      </div>
    </section>
  )
}
