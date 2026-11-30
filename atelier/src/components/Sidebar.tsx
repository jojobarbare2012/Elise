import { useState } from 'react'
import { useStore } from '../lib/store'
import { descendantes } from '../lib/texte'
import type { Page, Vue } from '../lib/types'
import { Icone } from './Icone'
import { formaterDuree, useMinuteur } from '../lib/minuteur'
import { IndicateurDisque } from './BandeauSynchro'
import { ImportCours } from './ImportCours'
import { useState as useEtat } from 'react'
import { enfantsTries, type Position } from '../lib/organisation'
import { Corbeille } from './Corbeille'

// Page en cours de glissement (partagée entre les nœuds de l'arbre).
let glissee: string | null = null

function NoeudPage({ page, niveau }: { page: Page; niveau: number }) {
  const pages = useStore((s) => s.pages)
  const vue = useStore((s) => s.vue)
  const aller = useStore((s) => s.aller)
  const creerPage = useStore((s) => s.creerPage)
  const supprimerPage = useStore((s) => s.supprimerPage)
  const deplacerPageVers = useStore((s) => s.deplacerPageVers)
  const [ouvert, setOuvert] = useState(true)
  const [cible, setCible] = useState<Position | null>(null)
  const enfants = enfantsTries(pages, page.id)
  const actif = vue.type === 'page' && vue.pageId === page.id

  // Zone visée selon la hauteur du pointeur : haut = avant, bas = après, milieu = dans la page.
  const zone = (e: React.DragEvent<HTMLDivElement>): Position => {
    const r = e.currentTarget.getBoundingClientRect()
    const y = (e.clientY - r.top) / r.height
    return y < 0.28 ? 'avant' : y > 0.72 ? 'apres' : 'dans'
  }

  return (
    <div>
      <div
        className={'noeud' + (actif ? ' actif' : '') + (cible ? ' cible-' + cible : '')}
        style={{ paddingLeft: 8 + niveau * 14 }}
        draggable
        onDragStart={(e) => { glissee = page.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', page.id) }}
        onDragEnd={() => { glissee = null; setCible(null) }}
        onDragOver={(e) => { if (glissee && glissee !== page.id) { e.preventDefault(); setCible(zone(e)) } }}
        onDragLeave={() => setCible(null)}
        onDrop={(e) => {
          e.preventDefault()
          const pos = zone(e)
          setCible(null)
          if (glissee && deplacerPageVers(glissee, page.id, pos) && pos === 'dans') setOuvert(true)
          glissee = null
        }}
      >
        <button className="noeud-fleche" onClick={() => setOuvert(!ouvert)} aria-label="Déplier">
          {enfants.length ? <Icone nom={ouvert ? 'fleche_bas' : 'fleche'} taille={12} /> : null}
        </button>
        <button className="noeud-titre" onClick={() => aller({ type: 'page', pageId: page.id })}>
          <Icone nom={page.icone} taille={15} /> {page.titre || 'Sans titre'}
        </button>
        <span className="noeud-actions">
          <button title="Sous-page" onClick={() => { setOuvert(true); creerPage(page.id) }}><Icone nom="plus" taille={13} /></button>
          <button
            title="Mettre à la corbeille"
            onClick={() => {
              const n = descendantes(pages, page.id).length - 1 // toutes les sous-pages, pas seulement les directes
              if (confirm(`Mettre « ${page.titre || 'Sans titre'} »${n ? ` et ses ${n} sous-page(s)` : ''} à la corbeille ? (restaurable pendant 30 jours)`)) supprimerPage(page.id)
            }}
          >
            <Icone nom="corbeille" taille={13} />
          </button>
        </span>
      </div>
      {ouvert && enfants.map((e) => <NoeudPage key={e.id} page={e} niveau={niveau + 1} />)}
    </div>
  )
}

const NAV: { vue: Vue; icone: string; titre: string }[] = [
  { vue: { type: 'accueil' }, icone: 'accueil', titre: 'Aujourd’hui' },
  { vue: { type: 'cartes' }, icone: 'cartes', titre: 'Cartes' },
  { vue: { type: 'qcm' }, icone: 'qcm', titre: 'QCM' },
  { vue: { type: 'taches' }, icone: 'taches', titre: 'Tâches' },
  { vue: { type: 'planning' }, icone: 'planning', titre: 'Planning' },
  { vue: { type: 'calendrier' }, icone: 'calendrier', titre: 'Calendrier' },
  { vue: { type: 'stats' }, icone: 'graphique', titre: 'Statistiques' },
  { vue: { type: 'espace' }, icone: 'modules', titre: 'Espace de travail' },
]

export function Sidebar({ onRecherche, onReglages }: { onRecherche: () => void; onReglages: () => void }) {
  const pages = useStore((s) => s.pages)
  const vue = useStore((s) => s.vue)
  const aller = useStore((s) => s.aller)
  const creerPage = useStore((s) => s.creerPage)
  const racines = enfantsTries(pages, null)
  const favoris = pages.filter((p) => p.favori)
  const nbCorbeille = useStore((s) => s.corbeille.length)
  const [corbeille, setCorbeille] = useEtat(false)
  const { actif, finLe, maintenant, phase } = useMinuteur()
  const [importer, setImporter] = useEtat(false)

  return (
    <aside className="sidebar">
      <div className="marque"><span className="reacteur" /><span>ATELIER</span></div>
      <button className="recherche-btn" onClick={onRecherche}><Icone nom="recherche" /> Rechercher <kbd>Ctrl K</kbd></button>
      <nav>
        {NAV.map((n) => (
          <button
            key={n.vue.type}
            className={'nav-item' + (vue.type === n.vue.type ? ' actif' : '')}
            onClick={() => aller(n.vue)}
          >
            <Icone nom={n.icone} /> {n.titre}
          </button>
        ))}
      </nav>
      <button className="nav-item import-cours" title="Importer un cours (PDF, photos)" onClick={() => setImporter(true)}>
        <Icone nom="livre" /> Importer un cours
      </button>
      {favoris.length > 0 && (
        <>
          <div className="sidebar-section"><span>Favoris</span></div>
          <div className="favoris">
            {favoris.map((p) => (
              <button key={p.id} className={'noeud-titre favori' + (vue.type === 'page' && vue.pageId === p.id ? ' actif' : '')} onClick={() => aller({ type: 'page', pageId: p.id })}>
                <Icone nom="etoile" taille={13} /> {p.titre || 'Sans titre'}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="sidebar-section">
        <span>Pages & matières</span>
        <button title="Nouvelle page" onClick={() => creerPage(null)}><Icone nom="plus" taille={15} /></button>
      </div>
      <div className="arbre">
        {racines.map((p) => <NoeudPage key={p.id} page={p} niveau={0} />)}
        {!racines.length && <p className="vide">Aucune page.</p>}
        {nbCorbeille > 0 && (
          <button className="noeud-titre lien-corbeille" onClick={() => setCorbeille(true)}>
            <Icone nom="corbeille" taille={13} /> Corbeille ({nbCorbeille})
          </button>
        )}
      </div>
      {corbeille && <Corbeille onFermer={() => setCorbeille(false)} />}
      {actif && finLe && (
        <button className="minuteur-mini" onClick={() => aller({ type: 'planning' })}>
          <span className="voyant" />
          <span className="etiquette">{phase === 'travail' ? 'Travail' : 'Pause'}</span>
          <span className="mono">{formaterDuree(finLe - maintenant)}</span>
        </button>
      )}
      {importer && <ImportCours parentInitial={vue.type === 'page' ? vue.pageId : null} onFermer={() => setImporter(false)} />}
      <IndicateurDisque />
      <button className="nav-item reglages" onClick={onReglages}><Icone nom="reglages" /> Réglages et sauvegarde</button>
    </aside>
  )
}
