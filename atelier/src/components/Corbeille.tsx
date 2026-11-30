import { useStore } from '../lib/store'
import { DUREE_CORBEILLE } from '../lib/organisation'
import { Icone } from './Icone'

export function Corbeille({ onFermer }: { onFermer: () => void }) {
  const { corbeille, restaurerCorbeille, viderCorbeille } = useStore()
  const joursRestants = (t: number) => Math.max(0, Math.ceil((t + DUREE_CORBEILLE - Date.now()) / 86_400_000))
  return (
    <div className="voile" onMouseDown={onFermer}>
      <div className="dialogue" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Corbeille</h2>
        <p className="aide">Les pages supprimées sont gardées 30 jours, avec leurs cartes, QCM, tâches et examens rattachés.</p>
        {!corbeille.length && <p className="vide">La corbeille est vide.</p>}
        {corbeille.map((e) => (
          <div key={e.id} className="item-carte">
            <div>
              <strong>{e.pages[0]?.titre || 'Sans titre'}</strong>
              <div className="aide">
                {e.pages.length > 1 && `${e.pages.length - 1} sous-page(s) · `}
                supprimée le {new Date(e.supprimeLe).toLocaleDateString('fr-FR')} · effacée dans {joursRestants(e.supprimeLe)} j
              </div>
            </div>
            <div className="ligne">
              <button className="bouton principal" onClick={() => { restaurerCorbeille(e.id); onFermer() }}>Restaurer</button>
              <button className="icone-btn" title="Supprimer définitivement" onClick={() => confirm('Supprimer définitivement ? Impossible à annuler.') && viderCorbeille(e.id)}>
                <Icone nom="corbeille" taille={15} />
              </button>
            </div>
          </div>
        ))}
        <div className="ligne fin">
          {corbeille.length > 1 && <button className="bouton" onClick={() => confirm('Vider toute la corbeille ? Impossible à annuler.') && viderCorbeille()}>Tout vider</button>}
          <button className="bouton principal" onClick={onFermer}>Fermer</button>
        </div>
      </div>
    </div>
  )
}
