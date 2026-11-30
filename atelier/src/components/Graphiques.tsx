import { useState } from 'react'
import type { Point } from '../lib/stats'

// Graphiques d'une seule série (couleur d'accent) : barres fines arrondies côté donnée, carrées sur la ligne de base,
// grille discrète, infobulle au survol ET au clavier, vue tableau disponible.

function Infobulle({ x, titre, valeur }: { x: string; titre: string; valeur: string }) {
  return (
    <div className="infobulle" style={{ left: x }} role="status">
      <span className="etiquette">{titre}</span>
      <strong className="mono">{valeur}</strong>
    </div>
  )
}

/** Maximum d'axe « rond » (1, 2, 5, 10, 20, 50…) au-dessus de la valeur, pour des graduations lisibles. */
export function maxRond(v: number): number {
  if (v <= 1) return 1
  const p = 10 ** Math.floor(Math.log10(v))
  for (const m of [1, 2, 5, 10]) if (m * p >= v) return m * p
  return 10 * p
}

/** Chemin d'une barre verticale : coins arrondis (4px) en haut, carrée à la base. */
const barre = (x: number, y: number, l: number, h: number) => {
  const r = Math.min(4, l / 2, h)
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + l - r}Q${x + l},${y} ${x + l},${y + r}V${y + h}Z`
}

export function Barres({
  points, unite = '', hauteur = 160, etiquettesTous = 1, titre,
}: { points: Point[]; unite?: string; hauteur?: number; etiquettesTous?: number; titre: string }) {
  const [survol, setSurvol] = useState<number | null>(null)
  const [tableau, setTableau] = useState(false)
  const max = maxRond(Math.max(1, ...points.map((p) => p.valeur)))
  const largeur = 640, haut = 12, bas = 22, gauche = 30
  const zone = hauteur - haut - bas
  const pas = (largeur - gauche) / points.length
  const epaisseur = Math.min(24, pas * 0.62)
  // Graduations entières et distinctes : 0, moitié (si entière), max.
  const graduations = max % 2 === 0 ? [0, max / 2, max] : [0, max]
  const fmt = (v: number) => `${v}${unite}`

  if (tableau) {
    return (
      <div>
        <table className="table compacte" aria-label={titre}>
          <thead><tr><th>Période</th><th>Valeur</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.cle}><td>{p.libelle}</td><td className="mono">{fmt(p.valeur)}{p.detail ? ` (${p.detail})` : ''}</td></tr>)}</tbody>
        </table>
        <button className="lien" onClick={() => setTableau(false)}>Voir le graphique</button>
      </div>
    )
  }
  return (
    <div className="graphique" onMouseLeave={() => setSurvol(null)}>
      <svg viewBox={`0 0 ${largeur} ${hauteur}`} role="img" aria-label={titre}>
        {graduations.map((g, i) => {
          const y = haut + zone - (g / max) * zone
          return (
            <g key={i}>
              <line x1={gauche} x2={largeur} y1={y} y2={y} className="grille" />
              <text x={gauche - 6} y={y + 4} className="axe" textAnchor="end">{g}</text>
            </g>
          )
        })}
        {points.map((p, i) => {
          const h = (p.valeur / max) * zone
          const x = gauche + i * pas + (pas - epaisseur) / 2
          return (
            <g key={p.cle}>
              {/* zone de survol plus grande que la barre */}
              <rect x={gauche + i * pas} y={haut} width={pas} height={zone} className="cible" tabIndex={0}
                aria-label={`${p.libelle} : ${fmt(p.valeur)}`}
                onMouseEnter={() => setSurvol(i)} onFocus={() => setSurvol(i)} onBlur={() => setSurvol(null)} />
              {p.valeur > 0 && <path d={barre(x, haut + zone - h, epaisseur, h)} className={'barre' + (survol === i ? ' active' : '')} />}
              {i % etiquettesTous === 0 && (
                <text x={x + epaisseur / 2} y={hauteur - 6} className="axe" textAnchor="middle">{p.libelle}</text>
              )}
            </g>
          )
        })}
        <line x1={gauche} x2={largeur} y1={haut + zone} y2={haut + zone} className="base" />
      </svg>
      {survol !== null && (
        <Infobulle x={`${((gauche + survol * pas + pas / 2) / largeur) * 100}%`}
          titre={points[survol].libelle} valeur={fmt(points[survol].valeur) + (points[survol].detail ? ` · ${points[survol].detail}` : '')} />
      )}
      <button className="lien voir-tableau" onClick={() => setTableau(true)}>Voir en tableau</button>
    </div>
  )
}

/** Barres horizontales triées (une ligne par élément), valeur écrite au bout. */
export function BarresH({ points, unite = '' }: { points: Point[]; unite?: string }) {
  const max = Math.max(1, ...points.map((p) => p.valeur))
  return (
    <div className="barres-h">
      {points.map((p) => (
        <div key={p.cle} className="bh-ligne" title={`${p.libelle} : ${p.valeur}${unite}`}>
          <span className="bh-libelle">{p.libelle}</span>
          <span className="bh-piste"><span style={{ width: `${(p.valeur / max) * 100}%` }} /></span>
          <span className="mono bh-valeur">{p.valeur}{unite}</span>
        </div>
      ))}
    </div>
  )
}

/** Petite courbe (0–100 %) avec point final et dernière valeur écrite. */
export function Courbe({ valeurs, libelles }: { valeurs: number[]; libelles: string[] }) {
  const [survol, setSurvol] = useState<number | null>(null)
  const l = 220, h = 56, m = 6
  const x = (i: number) => (valeurs.length === 1 ? l / 2 : m + (i / (valeurs.length - 1)) * (l - 2 * m))
  const y = (v: number) => m + (1 - v / 100) * (h - 2 * m)
  const d = valeurs.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('')
  const dernier = valeurs.length - 1
  return (
    <div className="courbe" onMouseLeave={() => setSurvol(null)}>
      <svg viewBox={`0 0 ${l} ${h}`} role="img" aria-label={`Scores : ${valeurs.join(', ')} %`}>
        <line x1={m} x2={l - m} y1={y(50)} y2={y(50)} className="grille" />
        <path d={d} className="trait" />
        {valeurs.map((v, i) => (
          <circle key={i} cx={x(i)} cy={y(v)} r={i === dernier || i === survol ? 4 : 2.5} className={'point' + (i === survol ? ' actif' : '')}
            tabIndex={0} aria-label={`${libelles[i]} : ${v} %`} onMouseEnter={() => setSurvol(i)} onFocus={() => setSurvol(i)} onBlur={() => setSurvol(null)} />
        ))}
      </svg>
      <span className="mono courbe-valeur">{survol !== null ? `${valeurs[survol]} %` : `${valeurs[dernier]} %`}</span>
      {survol !== null && <span className="aide courbe-detail">{libelles[survol]}</span>}
    </div>
  )
}
