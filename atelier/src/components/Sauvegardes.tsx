import { useEffect, useState } from 'react'
import { lireJeton, prendreDisque } from '../lib/synchro'

interface Sauvegarde { nom: string; revision?: number; modifieLe?: number; pages?: number; cartes?: number; illisible?: boolean }
interface Reponse { sauvegardes: Sauvegarde[]; externe: string | null; etatExterne: { ok: boolean; le: number; erreur?: string } | null }

const entetes = (): Record<string, string> => { const j = lireJeton(); return j ? { Authorization: `Bearer ${j}` } : {} }

/** Liste des sauvegardes quotidiennes du serveur, avec restauration en un clic. */
export function Sauvegardes() {
  const [donnees, setDonnees] = useState<Reponse | null>(null)
  const [message, setMessage] = useState('')
  const [occupe, setOccupe] = useState(false)

  const charger = async () => {
    try {
      const r = await fetch('/api/sauvegardes', { headers: entetes() })
      if (!(r.headers.get('content-type') ?? '').includes('application/json') || !r.ok) return setDonnees(null)
      setDonnees(await r.json())
    } catch { setDonnees(null) }
  }
  useEffect(() => { void charger() }, [])

  const restaurer = async (s: Sauvegarde) => {
    const quand = s.nom.slice(8, 18)
    if (!confirm(`Restaurer la sauvegarde du ${new Date(quand + 'T00:00').toLocaleDateString('fr-FR')} (${s.pages} page(s), ${s.cartes} carte(s)) ?\n\nL’état actuel n’est pas perdu : il reste dans la sauvegarde d’aujourd’hui.`)) return
    setOccupe(true)
    try {
      const r = await fetch('/api/sauvegardes/restaurer', { method: 'POST', headers: { ...entetes(), 'Content-Type': 'application/json' }, body: JSON.stringify({ nom: s.nom }) })
      if (!r.ok) throw new Error((await r.json()).erreur ?? r.status)
      await prendreDisque() // cet appareil adopte la version restaurée
      setMessage('Sauvegarde restaurée.')
      void charger()
    } catch (e) {
      setMessage(`Restauration impossible : ${(e as Error).message}`)
    } finally {
      setOccupe(false)
    }
  }

  if (!donnees) return <p className="aide">Sauvegardes disponibles seulement avec le serveur d’Atelier.</p>
  return (
    <div className="sauvegardes">
      <p className="aide">
        Une sauvegarde par jour, 30 jours gardés.{' '}
        {donnees.externe
          ? <>Copie externe : <span className="mono">{donnees.externe}</span>{donnees.etatExterne && !donnees.etatExterne.ok && <strong className="erreur"> (dernière copie impossible : {donnees.etatExterne.erreur})</strong>}.</>
          : <>Copie externe : non configurée (variable <span className="mono">ATELIER_SAUVEGARDE_EXTERNE</span> dans atelier/.env).</>}
      </p>
      {!donnees.sauvegardes.length && <p className="vide">Aucune sauvegarde pour l’instant (la première est faite au premier enregistrement de la journée).</p>}
      <div className="liste-sauvegardes">
        {donnees.sauvegardes.map((s) => (
          <div key={s.nom} className="ligne-donnee">
            <span>{new Date(s.nom.slice(8, 18) + 'T00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
            <span className="aide">{s.illisible ? 'illisible' : `${s.pages} page(s) · ${s.cartes} carte(s)`}</span>
            {!s.illisible && <button className="lien" disabled={occupe} onClick={() => restaurer(s)}>Restaurer</button>}
          </div>
        ))}
      </div>
      {message && <p className="aide">{message}</p>}
    </div>
  )
}
