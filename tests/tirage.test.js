// Tests du moteur de tirage et de la compatibilité avec le script Google Sheet.
// Lancement : npm test (construit dist/ puis exécute ces tests dans un Chromium sans écran).
// Variable facultative CHROME_PATH : chemin d'un Chrome déjà installé (sinon, celui de Playwright).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = pathToFileURL(path.join(RACINE, 'dist', 'tirage-tombola.html')).href;

let navigateur, page;
const erreurs = [];

before(async () => {
  navigateur = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  page = await navigateur.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(APP);
  await page.waitForFunction(() => !!window.__tombola);
});
after(async () => { await navigateur?.close(); });

test("la page s'ouvre sans erreur JavaScript", () => {
  assert.deepEqual(erreurs, []);
});

test('SHA-256 identique à celui de Node (UTF-8, tailles limites)', async () => {
  const textes = ['', 'abc', 'é à ç ° €', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'P|1|1\nP|1|2\nW|214598000|1', 'y'.repeat(5000)];
  const obtenus = await page.evaluate(ts => ts.map(t => window.__tombola.sha256(t)), textes);
  textes.forEach((t, i) => assert.equal(obtenus[i], crypto.createHash('sha256').update(t, 'utf8').digest('hex'), `texte n° ${i}`));
});

/** Charge apps-script/tombola.gs avec un faux Utilities (Apps Script rend des octets signés). */
function scriptSheet() {
  const ctx = {
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (_alg, texte) => [...crypto.createHash('sha256').update(texte, 'utf8').digest()].map(b => (b > 127 ? b - 256 : b)),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(RACINE, 'apps-script', 'tombola.gs'), 'utf8'), ctx);
  return ctx;
}

test("même empreinte de liste dans le script Google Sheet et dans l'application", async () => {
  const demo = await page.evaluate(() => {
    const d = window.__tombola.genererDemo();
    const web = d.web.map((w, i) => ({ ...w, billets: 1 + (i % 5) }));
    const liste = window.__tombola.construireListe(d.papier, web);
    return { papier: d.papier, web, empreinte: liste.empreinte, total: liste.participations.length };
  });
  const gs = scriptSheet();
  const ids = gs.construireIds_(demo.papier, demo.web);
  assert.equal(ids.length, demo.total);
  assert.equal(gs.sha256Hex_(ids.join('\n')), demo.empreinte);
});

test('séance complète de démonstration : sans remise, rejouable, falsification détectée', async () => {
  const r = await page.evaluate(() => {
    const T = window.__tombola, d = T.genererDemo();
    const liste = T.construireListe(d.papier, d.web), tirages = T.construireTirages(d.lots);
    const m = new T.Moteur(liste); const ouverture = '13:58:02,117';
    m.ouvrir(ouverture);
    const journal = tirages.map((t, i) => {
      const depart = `14:${String(i).padStart(2, '0')}:10,${String(100 + i * 37).slice(-3)}`, arret = `14:${String(i).padStart(2, '0')}:14,${String(900 - i * 23).slice(-3)}`;
      return { tirage: t.bloc, depart, arret, gagnants: m.tirer(t.bloc, depart, arret, t.lots.length).map(p => ({ participation: p.id })) };
    });
    const ids = journal.flatMap(j => j.gagnants.map(g => g.participation));
    const nbLots = tirages.reduce((s, t) => s + t.lots.length, 0);
    let rejoue = true; try { T.rejouerJournal(liste, tirages, { ouverture, journal }); } catch { rejoue = false; }
    const faux = structuredClone(journal); faux[5].gagnants[0].participation = faux[6].gagnants[0].participation;
    let detecte = ''; try { T.rejouerJournal(liste, tirages, { ouverture, journal: faux }); } catch (e) { detecte = e.message; }
    const m2 = new T.Moteur(liste); m2.ouvrir('13:58:02,118');
    const autre = m2.tirer(tirages[0].bloc, journal[0].depart, journal[0].arret, tirages[0].lots.length).map(p => p.id);
    return { nb: ids.length, uniques: new Set(ids).size, nbLots, nbTirages: tirages.length, premier: tirages[0].bloc, rejoue, detecte, autre, vrai: journal[0].gagnants.map(g => g.participation) };
  });
  assert.equal(r.nbTirages, 16);
  assert.equal(r.premier, 16, 'les tirages passent du n° 16 au n° 1');
  assert.equal(r.nb, r.nbLots);
  assert.equal(r.uniques, r.nb, 'une case ne gagne qu\'une fois');
  assert.ok(r.rejoue, 'le journal se rejoue à l\'identique');
  assert.match(r.detecte, /gagnants différents/);
  assert.notDeepEqual(r.autre, r.vrai, 'une milliseconde d\'écart à l\'ouverture change le résultat');
});

test('égalité des chances : chi² sur 7 participations en ne faisant varier que les millisecondes', async () => {
  const comptes = await page.evaluate(() => {
    const T = window.__tombola;
    const liste = T.construireListe([[1, 1], [1, 2], [1, 3], [2, 1], [2, 2], [3, 5], [4, 12]], []);
    const c = {};
    for (let s = 0; s < 10; s++) for (let ms = 0; ms < 1000; ms++) {
      const m = new T.Moteur(liste); m.ouvrir('09:00:00,000');
      const [p] = m.tirer(16, '09:00:01,000', `09:00:0${s},${String(ms).padStart(3, '0')}`, 1);
      c[p.id] = (c[p.id] || 0) + 1;
    }
    return Object.values(c);
  });
  assert.equal(comptes.length, 7);
  const attendu = 10000 / 7, chi2 = comptes.reduce((s, n) => s + (n - attendu) ** 2 / attendu, 0);
  assert.ok(chi2 < 22.46, `chi² = ${chi2.toFixed(2)} (seuil 22,46 : 6 degrés de liberté, risque 0,1 %)`);
});
