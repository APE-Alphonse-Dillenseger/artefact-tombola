/**
 * Tombola APE — préparation du tirage (Google Sheet)
 *
 * Le tirage lui-même se fait dans l'application de projection (tirage-tombola.html).
 * Ce script :
 *   1. contrôle la saisie (feuilles papier, commandes HelloAsso, lots) et calcule la recette attendue ;
 *   2. fige la liste (protection des onglets + empreinte SHA-256) ;
 *   3. exporte liste.json dans le dossier Drive du classeur, à copier à côté de l'application.
 *
 * Participations :
 *   - papier : une case cochée (X) = une participation, identifiant « P|feuille|case » ;
 *   - en ligne : une ligne HelloAsso = un lot de billets (5 pour « Lot de 5 tickets »), identifiants « W|uid|n ».
 * Empreinte = SHA-256 des identifiants, papier triés par feuille puis case, puis en ligne triés par UID puis n,
 * séparés par un saut de ligne. L'application recalcule exactement la même valeur.
 *
 * Avant de figer : fermer la vente en ligne et lancer une dernière synchronisation HelloAsso.
 */

const CONFIG = {
  ONGLET_PAPIER: 'Participations',
  ONGLET_WEB: 'Import',
  ONGLET_LOTS: 'Lots à gagner',
  ONGLET_JOURNAL: 'Journal',
  MOTIF_NUMERO: /^Num[ée]ro de feuille$/i,
  MOTIF_CASE: /^Case\s*(\d+)$/i,
  NUMERO_MAX: 9999,                  // 3 chiffres imprimés ; 1001, 1002… pour les feuilles reconstituées
  PRIX_CASE: 100,                    // XPF
  CASES_OFFERTES: [11, 12],          // jouées uniquement (et obligatoirement) sur une feuille complète
  BILLETS_PAR_DEFAUT: 5,             // si le nom de l'article HelloAsso ne précise pas « Lot de N tickets »
  ETATS_PAIEMENT_VALIDES: ['Authorized'],
  NOM_EXPORT: 'liste.json'
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Tombola')
    .addItem('1. Contrôler la liste', 'controlerListe')
    .addItem('2. Figer la liste et exporter liste.json', 'figerListe')
    .addSeparator()
    .addItem('Ré-exporter liste.json (liste déjà figée)', 'reexporter')
    .addItem('Annuler le gel de la liste (pour la corriger)', 'defigerListe')
    .addToUi();
}

/* ======================= Actions du menu ======================= */

function controlerListe() {
  const ui = SpreadsheetApp.getUi();
  const r = lireTout_();
  if (r.erreurs.length) { ui.alert('Liste non conforme', formaterListe_(r.erreurs), ui.ButtonSet.OK); return; }
  ui.alert('Contrôle de la liste', resume_(r), ui.ButtonSet.OK);
}

function figerListe() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getDocumentProperties();
  if (props.getProperty('empreinte')) {
    ui.alert('La liste est déjà figée. Utilisez « Ré-exporter liste.json » si vous avez besoin du fichier, ' +
      'ou « Annuler le gel de la liste » s\'il faut la corriger.');
    return;
  }
  const r = lireTout_();
  if (r.erreurs.length) { ui.alert('Liste non conforme', formaterListe_(r.erreurs), ui.ButtonSet.OK); return; }

  const rep = ui.alert('Figer la liste ?', resume_(r) +
    '\n\nLa vente en ligne doit être fermée et la dernière synchronisation HelloAsso faite.' +
    '\nAprès validation, les onglets ne seront plus modifiables.', ui.ButtonSet.YES_NO);
  if (rep !== ui.Button.YES) return;

  const ss = SpreadsheetApp.getActive();
  const moi = Session.getEffectiveUser();
  const quand = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'dd/MM/yyyy HH:mm');
  ongletsFiges_().forEach(nom => {
    const sh = ss.getSheetByName(nom);
    if (!sh) return;
    const protection = sh.protect().setDescription('Tombola - liste figée le ' + quand);
    // L'utilisateur courant doit rester éditeur avant de retirer les autres (sinon erreur si son droit vient d'un groupe).
    protection.addEditor(moi);
    protection.removeEditors(protection.getEditors());
    if (protection.canDomainEdit()) protection.setDomainEdit(false);
  });

  const figeeLe = new Date().toISOString();
  props.setProperties({ empreinte: r.empreinte, figeeLe: figeeLe });
  journal_('Liste figée', `${r.nbPapier} cases papier + ${r.nbWeb} billets en ligne = ${r.ids.length} participations ; ` +
    `${r.nbLots} lots en ${r.nbTirages} tirages ; recette papier attendue ${r.recettePapier} XPF`, r.empreinte);

  let fichier = null;
  try { fichier = exporterJson_(r, figeeLe); }
  catch (e) {
    journal_('Export en échec', String(e), r.empreinte);
    ui.alert('Liste figée, mais export en échec',
      `La liste est figée (empreinte ${r.empreinte}).\n\nLe fichier liste.json n'a pas pu être créé : ${e}\n` +
      'Relancez « Ré-exporter liste.json ».', ui.ButtonSet.OK);
    return;
  }
  afficherLien_('Liste figée',
    `Empreinte à noter et à faire constater par le bureau :<br><code>${r.empreinte}</code>`, fichier);
}

function reexporter() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getDocumentProperties();
  const figee = props.getProperty('empreinte');
  if (!figee) { ui.alert('La liste n\'est pas encore figée (menu Tombola > 2).'); return; }
  const r = lireTout_();
  if (r.erreurs.length || r.empreinte !== figee) {
    journal_('Export refusé', 'La liste a changé depuis qu\'elle a été figée', r.empreinte);
    ui.alert('Export bloqué',
      'La liste a été modifiée depuis qu\'elle a été figée (saisie corrigée, ou nouvelle synchronisation HelloAsso).\n\n' +
      'Si la modification est voulue : « Annuler le gel de la liste », puis figer à nouveau.', ui.ButtonSet.OK);
    return;
  }
  const fichier = exporterJson_(r, props.getProperty('figeeLe'));
  journal_('Ré-export liste.json', '', r.empreinte);
  afficherLien_('liste.json', `Empreinte inchangée :<br><code>${r.empreinte}</code>`, fichier);
}

/** Lève le gel pour corriger la liste (feuille rendue en retard, erreur de saisie). Tracé dans le journal. */
function defigerListe() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getDocumentProperties();
  const figee = props.getProperty('empreinte');
  if (!figee) { ui.alert('La liste n\'est pas figée.'); return; }
  const rep = ui.alert('Annuler le gel de la liste ?',
    'Les onglets redeviendront modifiables et l\'empreinte actuelle ne sera plus valable :\n' + figee +
    '\n\nLe fichier liste.json déjà exporté ne devra plus être utilisé. Il faudra figer à nouveau, ' +
    'faire constater la nouvelle empreinte et remplacer liste.json.\n\n' +
    'À ne jamais faire une fois le tirage officiel commencé.', ui.ButtonSet.YES_NO);
  if (rep !== ui.Button.YES) return;
  const ss = SpreadsheetApp.getActive();
  ongletsFiges_().forEach(nom => {
    const sh = ss.getSheetByName(nom);
    if (!sh) return;
    sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(p => { if (p.canEdit()) p.remove(); });
  });
  props.deleteProperty('empreinte');
  props.deleteProperty('figeeLe');
  journal_('Gel annulé', 'La liste est de nouveau modifiable ; l\'empreinte précédente n\'est plus valable', figee);
  ui.alert('Le gel est annulé. Corrigez la liste, puis figez-la à nouveau (menu Tombola > 2).');
}

function ongletsFiges_() { return [CONFIG.ONGLET_PAPIER, CONFIG.ONGLET_WEB, CONFIG.ONGLET_LOTS]; }

/* ======================= Lecture et contrôle ======================= */

function lireTout_() {
  const ss = SpreadsheetApp.getActive();
  const erreurs = [];
  const papier = lirePapier_(ss, erreurs);
  const web = lireWeb_(ss, erreurs);
  const lots = lireLots_(ss, erreurs);
  const ids = construireIds_(papier.cases, web.commandes);
  const nbLots = lots.lignes.reduce((s, l) => s + l.nombre, 0);
  if (!nbLots) erreurs.push(`Aucun lot dans l'onglet ${CONFIG.ONGLET_LOTS}`);
  if (nbLots > ids.length) erreurs.push(`Plus de lots (${nbLots}) que de participations (${ids.length})`);
  return {
    erreurs, ids, empreinte: sha256Hex_(ids.join('\n')),
    papier: papier.cases, nbFeuilles: papier.nbFeuilles, nbFeuillesVides: papier.nbFeuillesVides, nbPapier: papier.cases.length,
    nbPayantes: papier.nbPayantes, nbOffertes: papier.nbOffertes, recettePapier: papier.nbPayantes * CONFIG.PRIX_CASE,
    web: web.commandes, nbWeb: web.commandes.reduce((s, c) => s + c.billets, 0), webExclues: web.exclues,
    lots: lots.lignes, nbLots, nbTirages: lots.nbTirages
  };
}

/** Nombre contenu dans une cellule : la valeur si c'est déjà un nombre, sinon le texte débarrassé des espaces et de l'unité. */
function nombre_(valeur, affiche) {
  if (typeof valeur === 'number') return valeur;
  const s = String(affiche == null ? valeur : affiche).replace(/[\s  ]/g, '');
  const m = s.match(/-?\d+(?:[.,]\d+)?/);
  return m ? Number(m[0].replace(',', '.')) : NaN;
}

function lirePapier_(ss, erreurs) {
  const sh = ss.getSheetByName(CONFIG.ONGLET_PAPIER);
  if (!sh) throw new Error(`Onglet "${CONFIG.ONGLET_PAPIER}" introuvable.`);
  const data = sh.getDataRange().getDisplayValues();
  const entete = data[0].map(v => v.trim());
  const colNum = entete.findIndex(v => CONFIG.MOTIF_NUMERO.test(v));
  if (colNum === -1) throw new Error(`Colonne « Numéro de feuille » introuvable dans "${CONFIG.ONGLET_PAPIER}".`);
  const colsCases = [];
  entete.forEach((v, i) => { const m = v.match(CONFIG.MOTIF_CASE); if (m) colsCases.push({ col: i, num: Number(m[1]) }); });
  const manquantes = CONFIG.CASES_OFFERTES.filter(n => !colsCases.some(c => c.num === n));
  if (!colsCases.length || manquantes.length) throw new Error('Colonnes "Case N" incomplètes dans ' + CONFIG.ONGLET_PAPIER);
  const numsCases = colsCases.map(c => c.num);
  if (numsCases.some((n, i) => numsCases.indexOf(n) !== i)) throw new Error('Deux colonnes portent le même numéro de case dans ' + CONFIG.ONGLET_PAPIER);

  const estOfferte = c => CONFIG.CASES_OFFERTES.indexOf(c.num) !== -1;
  const nbPayantesParFeuille = colsCases.filter(c => !estOfferte(c)).length;
  const nbOffertesParFeuille = colsCases.length - nbPayantesParFeuille;
  const libOffertes = CONFIG.CASES_OFFERTES.join(' et ');
  const vus = {};
  const cases = [];
  let nbPayantes = 0, nbOffertes = 0, nbFeuilles = 0, nbFeuillesVides = 0;

  for (let r = 1; r < data.length; r++) {
    const ligne = data[r];
    const brut = ligne[colNum].trim();
    const cochees = colsCases.filter(c => ligne[c.col].trim() !== '');
    if (brut === '') { if (cochees.length) erreurs.push(`${CONFIG.ONGLET_PAPIER} ligne ${r + 1} : cases remplies sans numéro de feuille`); continue; }
    if (!/^\d+$/.test(brut)) { erreurs.push(`${CONFIG.ONGLET_PAPIER} ligne ${r + 1} : numéro de feuille invalide "${brut}"`); continue; }
    const num = Number(brut);
    if (num < 1 || num > CONFIG.NUMERO_MAX) { erreurs.push(`${CONFIG.ONGLET_PAPIER} ligne ${r + 1} : numéro de feuille ${num} hors limites (1 à ${CONFIG.NUMERO_MAX})`); continue; }
    if (vus[num]) { erreurs.push(`Feuille ${num} en double (lignes ${vus[num]} et ${r + 1})`); continue; }
    vus[num] = r + 1;

    const mauvaises = cochees.filter(c => ligne[c.col].trim().toUpperCase() !== 'X');
    if (mauvaises.length) { mauvaises.forEach(c => erreurs.push(`Ligne ${r + 1}, Case ${c.num} : "${ligne[c.col]}" (seul X est accepté)`)); continue; }

    const payantes = cochees.filter(c => !estOfferte(c)).length;
    const offertes = cochees.length - payantes;
    if (offertes > 0 && payantes < nbPayantesParFeuille) {
      erreurs.push(`Feuille ${num} (ligne ${r + 1}) : case(s) ${libOffertes} cochée(s) alors que la feuille n'est pas complète (${payantes}/${nbPayantesParFeuille})`);
      continue;
    }
    if (payantes === nbPayantesParFeuille && offertes < nbOffertesParFeuille) {
      erreurs.push(`Feuille ${num} (ligne ${r + 1}) : feuille complète, les cases ${libOffertes} doivent être cochées`);
      continue;
    }
    if (cochees.length) nbFeuilles++; else nbFeuillesVides++;
    nbPayantes += payantes; nbOffertes += offertes;
    cochees.forEach(c => cases.push([num, c.num]));
  }
  return { cases, nbFeuilles, nbFeuillesVides, nbPayantes, nbOffertes };
}

/** Commandes HelloAsso : colonnes repérées par leur en-tête. Paiements non autorisés ou remboursés exclus. */
function lireWeb_(ss, erreurs) {
  const sh = ss.getSheetByName(CONFIG.ONGLET_WEB);
  if (!sh) return { commandes: [], exclues: [] };
  const plage = sh.getDataRange();
  const data = plage.getDisplayValues(), brutes = plage.getValues();
  const entete = data[0].map(v => v.trim());
  const col = motif => entete.findIndex(v => motif.test(v));
  const c = {
    uid: col(/^UID$/i), date: col(/^Date commande/i), article: col(/item choisi/i),
    prenom: col(/^Pr[ée]nom/i), nom: col(/^Nom inscrit/i), tel: col(/phone/i),
    etat: col(/^[ÉE]tat paiement/i), rembourse: col(/remboursement/i)
  };
  ['uid', 'prenom', 'nom', 'etat'].forEach(k => { if (c[k] === -1) throw new Error(`Onglet ${CONFIG.ONGLET_WEB} : colonne « ${k} » introuvable`); });

  const commandes = [], exclues = [], vus = {};
  for (let r = 1; r < data.length; r++) {
    const l = data[r];
    // L'UID est un grand nombre : on prend la valeur de la cellule, pas son affichage (séparateurs, notation scientifique).
    const vUid = brutes[r][c.uid];
    const uid = typeof vUid === 'number' ? String(Math.round(vUid)) : String(l[c.uid]).replace(/[\s  ]/g, '');
    if (!uid) continue;
    if (!/^\d+$/.test(uid)) { erreurs.push(`${CONFIG.ONGLET_WEB} ligne ${r + 1} : UID invalide "${l[c.uid]}"`); continue; }
    if (vus[uid]) { erreurs.push(`UID HelloAsso ${uid} en double (lignes ${vus[uid]} et ${r + 1})`); continue; }
    vus[uid] = r + 1;
    const etat = l[c.etat].trim();
    const rembourse = c.rembourse === -1 ? 0 : (nombre_(brutes[r][c.rembourse], l[c.rembourse]) || 0);
    if (CONFIG.ETATS_PAIEMENT_VALIDES.indexOf(etat) === -1 || rembourse > 0) {
      exclues.push(`ligne ${r + 1} (${l[c.prenom]} ${l[c.nom]}) : ${rembourse > 0 ? 'remboursée' : 'paiement ' + (etat || 'vide')}`);
      continue;
    }
    const m = c.article === -1 ? null : String(l[c.article]).match(/(\d+)\s*tickets?/i);
    const billets = m ? Number(m[1]) : CONFIG.BILLETS_PAR_DEFAUT;
    if (!(billets >= 1 && billets <= 100)) { erreurs.push(`${CONFIG.ONGLET_WEB} ligne ${r + 1} : nombre de billets invalide (${billets})`); continue; }
    commandes.push({
      uid: Number(uid), prenom: l[c.prenom].trim(), nom: l[c.nom].trim(),
      tel: c.tel === -1 ? '' : String(l[c.tel]).trim(), date: c.date === -1 ? '' : String(l[c.date]).slice(0, 10),
      billets: billets
    });
  }
  return { commandes, exclues };
}

function lireLots_(ss, erreurs) {
  const sh = ss.getSheetByName(CONFIG.ONGLET_LOTS);
  if (!sh) throw new Error(`Onglet "${CONFIG.ONGLET_LOTS}" introuvable.`);
  const plage = sh.getDataRange();
  const data = plage.getDisplayValues(), brutes = plage.getValues();
  const entete = data[0].map(v => v.trim());
  const col = motif => entete.findIndex(v => motif.test(v));
  const c = { nombre: col(/^Nombre/i), libelle: col(/^Libell/i), valeur: col(/^Valeur/i), bloc: col(/tirage|bloc/i) };
  Object.keys(c).forEach(k => { if (c[k] === -1) throw new Error(`Onglet ${CONFIG.ONGLET_LOTS} : colonne « ${k} » introuvable`); });

  const lignes = [], tirages = {};
  for (let r = 1; r < data.length; r++) {
    const l = data[r];
    if (!l[c.libelle].trim()) continue;
    const nombre = nombre_(brutes[r][c.nombre], l[c.nombre]);
    const valeur = Math.round(nombre_(brutes[r][c.valeur], l[c.valeur]) || 0);
    const bloc = String(l[c.bloc]).trim();
    const blocs = bloc.split(/[^0-9]+/).filter(Boolean);
    if (!(nombre > 0) || nombre !== Math.floor(nombre)) { erreurs.push(`${CONFIG.ONGLET_LOTS} ligne ${r + 1} : nombre de lots invalide`); continue; }
    if (!blocs.length) { erreurs.push(`${CONFIG.ONGLET_LOTS} ligne ${r + 1} : n° de tirage manquant`); continue; }
    if (blocs.length > 1 && blocs.length !== nombre) {
      erreurs.push(`${CONFIG.ONGLET_LOTS} ligne ${r + 1} : ${nombre} lots pour ${blocs.length} tirages (${bloc})`); continue;
    }
    blocs.forEach(b => { tirages[Number(b)] = true; });
    lignes.push({ nombre, libelle: l[c.libelle].trim(), valeur, bloc });
  }
  return { lignes, nbTirages: Object.keys(tirages).length };
}

/* ======================= Empreinte et export ======================= */

function construireIds_(cases, commandes) {
  const p = cases.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => `P|${x[0]}|${x[1]}`);
  const w = [];
  commandes.slice().sort((a, b) => a.uid - b.uid).forEach(cmd => {
    for (let n = 1; n <= cmd.billets; n++) w.push(`W|${cmd.uid}|${n}`);
  });
  return p.concat(w);
}

function sha256Hex_(texte) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texte, Utilities.Charset.UTF_8)
    .map(b => ((b + 256) % 256).toString(16).padStart(2, '0'))
    .join('');
}

/** Crée liste.json dans le dossier du classeur, ou met à jour celui que ce script a déjà créé (aucun autre fichier n'est touché). */
function exporterJson_(r, figeeLe) {
  const contenu = JSON.stringify({
    format: 'tombola-ape/1',
    figeeLe: figeeLe,
    empreinte: r.empreinte,
    participations: { papier: r.papier, web: r.web },
    lots: r.lots
  });
  const props = PropertiesService.getDocumentProperties();
  const id = props.getProperty('fichierExport');
  if (id) {
    try {
      const existant = DriveApp.getFileById(id);
      if (!existant.isTrashed()) { existant.setContent(contenu); return existant; }
    } catch (e) { /* fichier supprimé ou inaccessible : on en crée un nouveau */ }
  }
  const ss = SpreadsheetApp.getActive();
  const parents = DriveApp.getFileById(ss.getId()).getParents();
  const dossier = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  const fichier = dossier.createFile(CONFIG.NOM_EXPORT, contenu, 'application/json');
  props.setProperty('fichierExport', fichier.getId());
  return fichier;
}

/* ======================= Affichage, journal ======================= */

function milliers_(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }

function resume_(r) {
  let txt =
    `Papier : ${r.nbFeuilles} feuilles, ${r.nbPayantes} cases payantes + ${r.nbOffertes} offertes = ${r.nbPapier} participations\n` +
    `Recette papier attendue : ${milliers_(r.recettePapier)} XPF (${r.nbPayantes} × ${CONFIG.PRIX_CASE} F)\n` +
    `En ligne : ${r.web.length} lots HelloAsso = ${r.nbWeb} billets\n` +
    `Total : ${r.ids.length} participations\n` +
    `Lots : ${r.nbLots} lots répartis en ${r.nbTirages} tirages\n\n` +
    `Empreinte :\n${r.empreinte}`;
  if (r.nbFeuillesVides) txt += `\n\n${r.nbFeuillesVides} feuille(s) saisie(s) sans aucune case cochée (elles ne participent pas).`;
  if (r.webExclues.length) txt += `\n\nCommandes en ligne exclues :\n${formaterListe_(r.webExclues)}`;
  return txt;
}

function afficherLien_(titre, html, fichier) {
  const page = HtmlService.createHtmlOutput(
    `<div style="font-family:sans-serif;font-size:14px;line-height:1.5">${html}` +
    `<p>Fichier dans le dossier Drive du classeur : <a href="${fichier.getUrl()}" target="_blank">${CONFIG.NOM_EXPORT}</a>.<br>` +
    `Téléchargez-le et placez-le dans le dossier du tirage, à côté du dossier <code>feuilles/</code>.</p></div>`
  ).setWidth(520).setHeight(240);
  SpreadsheetApp.getUi().showModalDialog(page, titre);
}

function journal_(action, detail, hash) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(CONFIG.ONGLET_JOURNAL) || ss.insertSheet(CONFIG.ONGLET_JOURNAL);
  if (sh.getLastRow() === 0) { sh.appendRow(['Horodatage', 'Utilisateur', 'Action', 'Détail', 'Empreinte']); sh.setFrozenRows(1); }
  sh.appendRow([new Date(), Session.getActiveUser().getEmail(), action, detail, hash || '']);
}

function formaterListe_(lignes) {
  const max = 30;
  return lignes.slice(0, max).join('\n') + (lignes.length > max ? `\n… et ${lignes.length - max} autres` : '');
}
