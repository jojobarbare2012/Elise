// Stockage sur disque : un seul fichier JSON lisible + une copie .bak + une sauvegarde par jour.
// Écriture atomique (fichier temporaire puis renommage) et révision pour détecter les conflits.
import { copyFile, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

const GARDER_SAUVEGARDES = 30
const MOTIF_SAUVEGARDE = /^atelier-\d{4}-\d{2}-\d{2}\.json$/

const dateLocale = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * @param {string} dossier
 * @param {{ externe?: string }} [options] `externe` : second dossier (clé USB, dossier synchronisé) qui reçoit aussi les sauvegardes du jour.
 */
export function creerStockage(dossier, { externe } = {}) {
  const fichier = path.join(dossier, 'atelier.json')
  const dossierSauvegardes = path.join(dossier, 'sauvegardes')
  let file = Promise.resolve() // une seule écriture à la fois
  let etatExterne = null

  async function lire() {
    for (const candidat of [fichier, fichier + '.bak']) {
      try {
        const doc = JSON.parse(await readFile(candidat, 'utf8'))
        if (doc && typeof doc.revision === 'number' && doc.donnees) return doc
      } catch (e) {
        if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e
      }
    }
    return null
  }

  async function copierEtPurger(dest) {
    await mkdir(dest, { recursive: true })
    try {
      await copyFile(fichier, path.join(dest, `atelier-${dateLocale()}.json`), 1) // 1 = ne pas écraser
    } catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'ENOENT') throw e
    }
    const anciennes = (await readdir(dest)).filter((n) => MOTIF_SAUVEGARDE.test(n)).sort()
    for (const nom of anciennes.slice(0, Math.max(0, anciennes.length - GARDER_SAUVEGARDES))) {
      await unlink(path.join(dest, nom))
    }
  }

  async function sauvegardeDuJour() {
    await copierEtPurger(dossierSauvegardes)
    if (externe) {
      // Une clé USB débranchée ne doit jamais bloquer l'enregistrement : on le signale seulement.
      try { await copierEtPurger(externe); etatExterne = { ok: true, le: Date.now() } }
      catch (e) { etatExterne = { ok: false, le: Date.now(), erreur: e.code ?? String(e) }; console.error('[ATELIER] sauvegarde externe impossible :', e.code ?? e) }
    }
  }

  /** Sauvegardes quotidiennes disponibles, de la plus récente à la plus ancienne. */
  async function listerSauvegardes() {
    let noms = []
    try { noms = (await readdir(dossierSauvegardes)).filter((n) => MOTIF_SAUVEGARDE.test(n)).sort().reverse() } catch (e) { if (e.code !== 'ENOENT') throw e }
    const liste = []
    for (const nom of noms) {
      try {
        const doc = JSON.parse(await readFile(path.join(dossierSauvegardes, nom), 'utf8'))
        liste.push({ nom, revision: doc.revision, modifieLe: doc.modifieLe, pages: doc.donnees?.pages?.length ?? 0, cartes: doc.donnees?.cartes?.length ?? 0 })
      } catch { liste.push({ nom, illisible: true }) }
    }
    return liste
  }

  async function lireSauvegarde(nom) {
    if (!MOTIF_SAUVEGARDE.test(nom)) return null // nom strict : aucun chemin arbitraire
    try {
      const doc = JSON.parse(await readFile(path.join(dossierSauvegardes, nom), 'utf8'))
      return doc?.donnees ?? null
    } catch { return null }
  }

  /** Écrit `donnees` si `base` est bien la révision actuelle ; sinon signale le conflit. */
  function ecrire(base, donnees) {
    const tache = file.then(async () => {
      const actuel = await lire()
      const revisionActuelle = actuel?.revision ?? 0
      if (base !== revisionActuelle) return { conflit: true, revision: revisionActuelle }
      await mkdir(dossier, { recursive: true })
      if (actuel) {
        await sauvegardeDuJour()
        await copyFile(fichier, fichier + '.bak')
      }
      const doc = { format: 1, revision: revisionActuelle + 1, modifieLe: Date.now(), donnees }
      const temporaire = fichier + '.tmp'
      await writeFile(temporaire, JSON.stringify(doc, null, 1), 'utf8')
      await rename(temporaire, fichier)
      return { conflit: false, revision: doc.revision }
    })
    file = tache.catch(() => {})
    return tache
  }

  return { lire, ecrire, dossier, fichier, listerSauvegardes, lireSauvegarde, externe: externe ?? null, etatExterne: () => etatExterne }
}
