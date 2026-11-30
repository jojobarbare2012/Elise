import type { JSONContent } from '@tiptap/react'

const t = (texte: string): JSONContent[] => (texte ? [{ type: 'text', text: texte }] : [])
const titre = (texte: string, level = 2): JSONContent => ({ type: 'heading', attrs: { level }, content: t(texte) })
const p = (texte = ''): JSONContent => ({ type: 'paragraph', content: t(texte) })
const liste = (...items: string[]): JSONContent => ({ type: 'bulletList', content: items.map((i) => ({ type: 'listItem', content: [p(i)] })) })
const encadre = (variante: string, ...contenu: JSONContent[]): JSONContent => ({ type: 'encadre', attrs: { variante }, content: contenu })
const tableau = (lignes: string[][]): JSONContent => ({
  type: 'table',
  content: lignes.map((l, i) => ({ type: 'tableRow', content: l.map((c) => ({ type: i === 0 ? 'tableHeader' : 'tableCell', content: [p(c)] })) })),
})

export interface Modele { id: string; titre: string; icone: string; contenu: JSONContent }

/** Modèles de page pour des cours de BTS (structure seulement : à remplir). */
export const MODELES: Modele[] = [
  {
    id: 'chapitre', titre: 'Chapitre de cours', icone: 'livre',
    contenu: { type: 'doc', content: [
      titre('Objectifs'), liste('', ''),
      titre('Notions clés'), p(),
      encadre('definition', p('Terme : définition')),
      titre('Points importants'), liste(''),
      encadre('retenir', p('À retenir : ')),
      titre('Cartes à retenir'), p('Question :: Réponse'),
    ] },
  },
  {
    id: 'pathologie', titre: 'Fiche pathologie', icone: 'balance',
    contenu: { type: 'doc', content: [
      encadre('definition', p('Définition : ')),
      titre('Épidémiologie'), p(),
      titre('Physiopathologie'), p(),
      titre('Signes cliniques et biologiques'), liste(''),
      titre('Prise en charge diététique'), liste('Objectifs : ', 'Conseils : ', 'Aliments à privilégier : ', 'Aliments à limiter : '),
      encadre('attention', p('Points de vigilance : ')),
      titre('Valeurs repères'), tableau([['Paramètre', 'Valeur'], ['', '']]),
    ] },
  },
  {
    id: 'nutriment', titre: 'Fiche nutriment', icone: 'fiole',
    contenu: { type: 'doc', content: [
      encadre('definition', p('Définition / classification : ')),
      titre('Rôles'), liste(''),
      titre('Sources alimentaires'), liste(''),
      titre('Apports de référence'), tableau([['Population', 'Référence (RNP / AS)', 'Valeur'], ['Adulte', '', '']]),
      titre('Carence'), p(),
      titre('Excès'), p(),
      encadre('retenir', p('À retenir : ')),
    ] },
  },
  {
    id: 'methode', titre: 'Fiche méthode / calcul', icone: 'calcul',
    contenu: { type: 'doc', content: [
      titre('Quand l’utiliser'), p(),
      titre('Formule'), { type: 'codeBlock', content: t('…') },
      titre('Étapes'), { type: 'orderedList', content: [{ type: 'listItem', content: [p()] }] },
      titre('Exemple corrigé'), p(),
      encadre('attention', p('Erreurs fréquentes : ')),
    ] },
  },
]
