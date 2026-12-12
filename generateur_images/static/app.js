// Interface du générateur d'images. Ne parle qu'au serveur local.

const $ = (id) => document.getElementById(id);

const CHAMPS = ["prompt", "negatif", "largeur", "hauteur", "pas", "cfg", "echantillonneur",
  "graine", "nombre", "clip_skip", "tuilage_vae", "vrai_cfg", "force",
  "modele", "vae", "precision", "memoire"];

let inventaire = { modeles: [], loras: [], vaes: [] };
let etatPrecedent = null;
let imageChoisie = null;
let derniereGraine = null;
let imageSource = null;

// ------------------------------------------------------------
// Utilitaires
// ------------------------------------------------------------

async function api(chemin, options = {}) {
  const reponse = await fetch(chemin, {
    headers: { "Content-Type": "application/json" },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const donnees = await reponse.json().catch(() => ({}));
  if (!reponse.ok) {
    const detail = Array.isArray(donnees.detail)
      ? donnees.detail.map((d) => `${d.loc?.slice(-1)[0]} : ${d.msg}`).join("\n")
      : donnees.detail;
    throw new Error(detail || `Erreur ${reponse.status}`);
  }
  return donnees;
}

function valeur(id) {
  const el = $(id);
  return el.type === "checkbox" ? el.checked : el.value;
}

function poser(id, v) {
  const el = $(id);
  if (!el || v === undefined || v === null) return;
  if (el.type === "checkbox") el.checked = !!v;
  else el.value = v;
  el.dispatchEvent(new Event("input"));
}

function montrerErreur(e) {
  $("erreur").textContent = e ? String(e.message || e) : "";
}

function sauverReglages() {
  const r = {};
  for (const c of CHAMPS) r[c] = valeur(c);
  r.loras = lireLoras();
  localStorage.setItem("reglages", JSON.stringify(r));
}

function restaurerReglages() {
  try {
    const r = JSON.parse(localStorage.getItem("reglages") || "{}");
    for (const c of CHAMPS) if (c in r) poser(c, r[c]);
    for (const l of r.loras || []) ajouterLora(l.nom, l.poids);
  } catch { /* réglages illisibles : on garde les valeurs par défaut */ }
}

// ------------------------------------------------------------
// Inventaire des modèles
// ------------------------------------------------------------

async function chargerInventaire() {
  inventaire = await api("/api/modeles");
  const choix = valeur("modele");
  const sel = $("modele");
  sel.innerHTML = "";
  if (!inventaire.modeles.length) {
    sel.innerHTML = `<option value="">Aucun modèle dans ${inventaire.dossiers.modeles}</option>`;
  }
  for (const m of inventaire.modeles) {
    const o = document.createElement("option");
    o.value = m.id;
    o.textContent = `${m.nom}  [${m.architecture}${m.v_prediction ? ", v-pred" : ""}, ${m.taille_go} Go]`
      + (m.utilisable ? "" : "  (indisponible)");
    sel.appendChild(o);
  }
  if (choix) sel.value = choix;

  const vae = $("vae");
  const choixVae = vae.value;
  vae.innerHTML = '<option value="">Celui du modèle</option>';
  for (const v of inventaire.vaes) vae.innerHTML += `<option value="${v.id}">${v.nom}</option>`;
  vae.value = choixVae;

  document.querySelectorAll(".lora select").forEach(remplirSelectLora);
  majRemarqueModele();
}

function majRemarqueModele() {
  const m = inventaire.modeles.find((x) => x.id === valeur("modele"));
  const pretes = inventaire.configs_pretes || {};
  let texte = m && !m.utilisable ? m.remarque : "";
  if (!texte && !inventaire.modeles.length) {
    texte = "Dépose un .safetensors (SD 1.5, SDXL, Pony, Illustrious…) ou un dossier diffusers "
      + "dans le dossier modeles/, puis clique sur Actualiser.";
  }
  if (!pretes.sdxl || !pretes.sd15) {
    texte += (texte ? "\n" : "") + "Configurations des fichiers uniques absentes : lance « python telecharger.py preparer » une fois.";
  }
  $("remarque-modele").textContent = texte;
}

// ------------------------------------------------------------
// LoRA
// ------------------------------------------------------------

function remplirSelectLora(sel) {
  const choix = sel.value || sel.dataset.voulu;
  sel.innerHTML = '<option value="">(aucun)</option>';
  for (const l of inventaire.loras) sel.innerHTML += `<option value="${l.id}">${l.nom}</option>`;
  if (choix) sel.value = choix;
}

function ajouterLora(nom = "", poids = 1) {
  const div = document.createElement("div");
  div.className = "lora";
  div.innerHTML = `<select></select>
    <input type="number" step="0.05" min="-3" max="3" value="${poids}" title="Poids">
    <button class="petit" title="Retirer">✕</button>`;
  const sel = div.querySelector("select");
  sel.dataset.voulu = nom;
  remplirSelectLora(sel);
  div.querySelector("button").onclick = () => { div.remove(); sauverReglages(); };
  div.addEventListener("change", sauverReglages);
  $("liste-loras").appendChild(div);
}

function lireLoras() {
  return [...document.querySelectorAll(".lora")]
    .map((d) => ({ nom: d.querySelector("select").value || d.querySelector("select").dataset.voulu,
      poids: parseFloat(d.querySelector("input").value) || 0 }))
    .filter((l) => l.nom);
}

// ------------------------------------------------------------
// Actions
// ------------------------------------------------------------

// Désactive tout de suite les boutons, sans attendre le prochain relevé
// de l'état (évite un double clic qui serait refusé).
function occuperBoutons() {
  for (const id of ["btn-generer", "btn-charger", "btn-decharger"]) $(id).disabled = true;
}

async function charger() {
  montrerErreur();
  try {
    await api("/api/charger", { method: "POST", body: {
      modele: valeur("modele"), vae: valeur("vae") || null,
      precision: valeur("precision"), memoire: valeur("memoire") } });
    occuperBoutons();
  } catch (e) { montrerErreur(e); }
}

async function generer() {
  montrerErreur();
  sauverReglages();
  const corps = {
    prompt: valeur("prompt"), negatif: valeur("negatif"),
    largeur: +valeur("largeur"), hauteur: +valeur("hauteur"),
    pas: +valeur("pas"), cfg: +valeur("cfg"),
    echantillonneur: valeur("echantillonneur"),
    graine: parseInt(valeur("graine"), 10), nombre: +valeur("nombre"),
    clip_skip: +valeur("clip_skip"), tuilage_vae: valeur("tuilage_vae"),
    vrai_cfg: +valeur("vrai_cfg") > 1 ? +valeur("vrai_cfg") : null,
    loras: lireLoras(),
  };
  if (Number.isNaN(corps.graine)) corps.graine = -1;
  if (valeur("img2img")) {
    if (!imageSource) return montrerErreur("Choisis une image de départ.");
    corps.image_source = imageSource;
    corps.force = +valeur("force");
  }
  try {
    await api("/api/generer", { method: "POST", body: corps });
    occuperBoutons();
  } catch (e) { montrerErreur(e); }
}

// ------------------------------------------------------------
// Suivi de l'état
// ------------------------------------------------------------

async function suivre() {
  let e;
  try {
    e = await api("/api/etat");
  } catch {
    $("message").textContent = "Serveur injoignable.";
    return setTimeout(suivre, 2000);
  }

  const occupe = !!e.tache;
  $("btn-generer").disabled = occupe || !e.modele_charge;
  $("btn-annuler").disabled = e.tache !== "generation";
  $("btn-charger").disabled = occupe;
  $("btn-decharger").disabled = occupe || !e.modele_charge;

  let msg = e.message || "";
  if (e.tache === "generation" && e.pas_total) {
    msg = `Image ${e.image}/${e.images_total} : pas ${e.pas}/${e.pas_total}`;
    const fait = ((e.image - 1) + e.pas / e.pas_total) / e.images_total;
    $("barre").style.width = `${Math.min(100, fait * 100)}%`;
  } else if (!occupe) {
    $("barre").style.width = "0";
  }
  if (e.duree) msg += `  (${e.duree} s)`;
  $("message").textContent = msg;
  if (e.erreur) $("erreur").textContent = e.erreur;

  $("modele-charge").textContent = e.modele_charge
    ? `Chargé : ${e.modele_charge.nom} (${e.modele_charge.classe}, ${e.modele_charge.precision}, ${e.modele_charge.memoire})`
    : "";

  // Échantillonneurs proposés par le modèle chargé.
  const sel = $("echantillonneur");
  const liste = e.echantillonneurs.join("|");
  if (sel.dataset.liste !== liste) {
    const choix = sel.value || JSON.parse(localStorage.getItem("reglages") || "{}").echantillonneur;
    sel.innerHTML = e.echantillonneurs.map((n) => `<option>${n}</option>`).join("");
    sel.dataset.liste = liste;
    if (e.echantillonneurs.includes(choix)) sel.value = choix;
  }
  $("bloc-vrai-cfg").classList.toggle("cache", !e.parametres.includes("true_cfg_scale"));

  // Verrou et carte graphique.
  const v = $("verrou");
  v.textContent = e.verrou_reseau
    ? `Verrou réseau actif${e.tentatives_bloquees.length ? ` (${e.tentatives_bloquees.length} tentative(s) bloquée(s))` : ""}`
    : "Verrou réseau DÉSACTIVÉ";
  v.className = "pastille " + (e.verrou_reseau ? "ok" : "alerte");
  v.title = e.tentatives_bloquees.join("\n");
  $("gpu").textContent = e.gpu
    ? `${e.gpu.nom} : ${e.gpu.vram_utilisee_go} / ${e.gpu.vram_totale_go} Go`
    : "Pas de carte graphique CUDA (processeur seul, très lent)";

  // Nouvelles images : on les affiche à la fin de la tâche ou au fil de l'eau.
  const nouvelles = e.dernieres_images.join("|");
  if (etatPrecedent && nouvelles && nouvelles !== etatPrecedent.dernieres_images.join("|")) {
    await chargerGalerie();
    choisirImage(e.dernieres_images[e.dernieres_images.length - 1]);
  }
  if (etatPrecedent && etatPrecedent.tache === "chargement" && !e.tache) await chargerInventaire();
  etatPrecedent = e;
  setTimeout(suivre, occupe ? 400 : 1500);
}

// ------------------------------------------------------------
// Galerie
// ------------------------------------------------------------

async function chargerGalerie() {
  const images = await api("/api/galerie");
  const g = $("galerie");
  g.innerHTML = "";
  for (const im of images) {
    const img = document.createElement("img");
    img.src = `/sorties/${encodeURI(im.chemin)}`;
    img.loading = "lazy";
    img.dataset.chemin = im.chemin;
    img.onclick = () => choisirImage(im.chemin);
    if (im.chemin === imageChoisie?.chemin) img.classList.add("choisie");
    g.appendChild(img);
  }
  $("compte-galerie").textContent = `(${images.length})`;
}

async function choisirImage(chemin) {
  const reglages = await api(`/api/reglages/${encodeURI(chemin)}`).catch(() => ({}));
  imageChoisie = { chemin, reglages };
  if (reglages.graine !== undefined) derniereGraine = reglages.graine;
  const url = `/sorties/${encodeURI(chemin)}`;
  $("image-principale").src = url;
  $("lien-ouvrir").href = url;
  $("infos-image").classList.remove("cache");
  const r = reglages;
  $("texte-reglages").textContent = r.prompt !== undefined
    ? `${r.prompt}\n\nNégatif : ${r.negatif || "-"}\n\n`
      + `${r.largeur}×${r.hauteur} · ${r.pas} pas · CFG ${r.cfg} · ${r.echantillonneur}\n`
      + `Graine ${r.graine} · Clip skip ${r.clip_skip || 0} · ${r.duree_s} s\n`
      + `Modèle : ${r.modele}${r.vae ? ` · VAE : ${r.vae}` : ""}\n`
      + (r.loras?.length ? `LoRA : ${r.loras.map((l) => `${l.nom} (${l.poids})`).join(", ")}\n` : "")
      + (r.image_vers_image ? `Image vers image, force ${r.force}\n` : "")
    : chemin;
  document.querySelectorAll("#galerie img").forEach((i) =>
    i.classList.toggle("choisie", i.dataset.chemin === chemin));
}

function reutiliser() {
  const r = imageChoisie?.reglages;
  if (!r || r.prompt === undefined) return;
  for (const c of ["prompt", "negatif", "largeur", "hauteur", "pas", "cfg", "graine", "clip_skip"]) poser(c, r[c]);
  poser("echantillonneur", r.echantillonneur);
  $("liste-loras").innerHTML = "";
  for (const l of r.loras || []) ajouterLora(l.nom, l.poids);
  if (r.modele && r.modele !== valeur("modele")) {
    poser("modele", r.modele);
    poser("vae", r.vae || "");
    majRemarqueModele();
  }
  sauverReglages();
}

async function utiliserCommeSource() {
  if (!imageChoisie) return;
  const blob = await (await fetch(`/sorties/${encodeURI(imageChoisie.chemin)}`)).blob();
  lireSource(blob);
  poser("img2img", true);
  $("bloc-img2img").classList.remove("cache");
}

function lireSource(fichier) {
  const lecteur = new FileReader();
  lecteur.onload = () => { imageSource = lecteur.result; $("apercu-source").src = imageSource; };
  lecteur.readAsDataURL(fichier);
}

async function supprimer() {
  if (!imageChoisie || !confirm("Supprimer cette image du disque ?")) return;
  await api(`/api/galerie/${encodeURI(imageChoisie.chemin)}`, { method: "DELETE" }).catch(montrerErreur);
  imageChoisie = null;
  $("image-principale").removeAttribute("src");
  $("infos-image").classList.add("cache");
  chargerGalerie();
}

// ------------------------------------------------------------
// Branchements
// ------------------------------------------------------------

for (const [id, sortie] of [["pas", "v-pas"], ["cfg", "v-cfg"], ["force", "v-force"]]) {
  $(id).addEventListener("input", () => { $(sortie).textContent = $(id).value; });
}
$("format").onchange = () => {
  const f = valeur("format");
  if (!f) return;
  const [l, h] = f.split("x");
  poser("largeur", l); poser("hauteur", h);
  sauverReglages();
};
$("btn-inverser").onclick = () => {
  const l = valeur("largeur");
  poser("largeur", valeur("hauteur")); poser("hauteur", l);
};
$("btn-hasard").onclick = () => poser("graine", -1);
$("btn-reprendre-graine").onclick = () => { if (derniereGraine !== null) poser("graine", derniereGraine); };
$("btn-charger").onclick = charger;
$("btn-decharger").onclick = () => api("/api/decharger", { method: "POST" }).catch(montrerErreur);
$("btn-actualiser").onclick = () => chargerInventaire().then(chargerGalerie).catch(montrerErreur);
$("btn-generer").onclick = generer;
$("btn-annuler").onclick = () => api("/api/annuler", { method: "POST" });
$("btn-ajouter-lora").onclick = () => ajouterLora();
$("btn-reutiliser").onclick = reutiliser;
$("btn-source").onclick = utiliserCommeSource;
$("btn-supprimer").onclick = supprimer;
$("modele").onchange = () => { majRemarqueModele(); sauverReglages(); };
$("img2img").onchange = () => $("bloc-img2img").classList.toggle("cache", !valeur("img2img"));
$("fichier-source").onchange = (ev) => { if (ev.target.files[0]) lireSource(ev.target.files[0]); };
$("reglages").addEventListener("change", sauverReglages);
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey) && !$("btn-generer").disabled) generer();
});

(async () => {
  try {
    await chargerInventaire();
    restaurerReglages();
    majRemarqueModele();
    await chargerGalerie();
  } catch (e) { montrerErreur(e); }
  suivre();
})();
