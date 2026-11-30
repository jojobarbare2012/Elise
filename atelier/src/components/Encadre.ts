import { Node, mergeAttributes } from '@tiptap/core'

export type VarianteEncadre = 'retenir' | 'attention' | 'definition'
export const VARIANTES: VarianteEncadre[] = ['retenir', 'attention', 'definition']

/** Bloc encadré coloré (« À retenir », « Attention », « Définition ») qui peut contenir paragraphes et listes. */
export const Encadre = Node.create({
  name: 'encadre',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return {
      variante: {
        default: 'retenir',
        parseHTML: (el) => (VARIANTES.includes(el.getAttribute('data-variante') as VarianteEncadre) ? el.getAttribute('data-variante') : 'retenir'),
        renderHTML: (attrs) => ({ 'data-variante': attrs.variante }),
      },
    }
  },
  parseHTML() {
    return [{ tag: 'div[data-type="encadre"]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'encadre', class: 'encadre' }), 0]
  },
})
