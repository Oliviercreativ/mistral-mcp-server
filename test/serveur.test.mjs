// Vrai client MCP + vrai serveur en stdio, face à une fausse API Mistral locale.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { indexPages, versSrt, versTexte } from "../src/format.ts";

const SEGMENTS = [
  { start: 0, end: 3.2, text: " Bonjour et bienvenue.", speaker_id: "speaker_1" },
  { start: 3.2, end: 5, text: " On commence.", speaker_id: "speaker_1" },
  { start: 3661.5, end: 3663, text: " Merci !", speaker_id: "speaker_2" }
];
const VOIX = [
  { id: "u1", slug: "voice_592", name: "Marie", languages: ["fr"], gender: "female", type: "preset" },
  { id: "u2", slug: "fr_marie_sad", name: "Marie - Sad", languages: ["fr_fr"], gender: "female", type: "preset" },
  { id: "u3", slug: "voice_483", name: "Elena", languages: ["es"], gender: "female", type: "preset" },
  { id: "u4", slug: null, name: "Ma voix", languages: ["fr"], gender: "neutral", type: "custom" }
];
let api, client, dossier, requetes, prochaine, base;

async function connecter(env) {
  const c = new Client({ name: "test", version: "1.0.0" });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: ["dist/index.js"], env, stderr: "ignore" }));
  return c;
}
const appel = async (name, args, c = client) => {
  const r = await c.callTool({ name, arguments: args });
  return { erreur: r.isError === true, texte: r.content[0].text };
};
const fichier = (nom, contenu = "x") => {
  const chemin = join(dossier, nom);
  writeFileSync(chemin, contenu);
  return chemin;
};

before(async () => {
  api = createServer((req, res) => {
    if (req.method === "GET") {
      // Deux voix par page, pour vérifier la pagination.
      const debut = Number(new URL(req.url, "http://x").searchParams.get("page_token") ?? 0);
      const suite = debut + 2 < VOIX.length ? String(debut + 2) : null;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: VOIX.slice(debut, debut + 2), next_page_token: suite }));
      return;
    }
    const morceaux = [];
    req.on("data", (m) => morceaux.push(m)).on("end", async () => {
      const brut = Buffer.concat(morceaux);
      const type = req.headers["content-type"];
      const corps = type.startsWith("multipart/")
        ? await new Response(brut, { headers: { "content-type": type } }).formData()
        : JSON.parse(brut);
      requetes.push({ url: req.url, auth: req.headers.authorization, corps });
      res.writeHead(prochaine.statut ?? 200, { "content-type": "application/json" });
      res.end(JSON.stringify(prochaine.json));
    });
  });
  await new Promise((ok) => api.listen(0, "127.0.0.1", ok));
  base = {
    MISTRAL_API_KEY: "cle-test",
    MISTRAL_BASE_URL: `http://127.0.0.1:${api.address().port}`,
    CLAUDE_PLUGIN_DATA: mkdtempSync(join(tmpdir(), "mistral-mcp-data-"))
  };
  client = await connecter(base);
});
after(async () => {
  await client?.close();
  api?.close();
});
beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "mistral-mcp-"));
  requetes = [];
});

test("expose exactement les 4 outils", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["ocr", "parler", "reglages", "transcrire"]);
});

test("transcrire : envoie l'audio, écrit .txt et .srt", async () => {
  prochaine = { json: { text: "…", segments: SEGMENTS, usage: { prompt_audio_seconds: 3663 } } };
  const audio = fichier("épisode 1.mp3", "octets-audio");
  const r = await appel("transcrire", { fichier: audio, langue: "fr", vocabulaire: ["Conflans", "Alder, Creek"] });
  assert.equal(r.erreur, false, r.texte);

  const [{ url, auth, corps }] = requetes;
  assert.equal(url, "/v1/audio/transcriptions");
  assert.equal(auth, "Bearer cle-test");
  assert.equal(await corps.get("file").text(), "octets-audio");
  assert.equal(corps.get("diarize"), "true");
  assert.equal(corps.get("timestamp_granularities"), "segment");
  assert.equal(corps.get("language"), "fr");
  assert.deepEqual(corps.getAll("context_bias"), ["Conflans", "Alder, Creek"]);

  assert.equal(
    readFileSync(join(dossier, "épisode 1.txt"), "utf8"),
    "[00:00:00] speaker_1 : Bonjour et bienvenue. On commence.\n\n[01:01:01] speaker_2 : Merci !\n"
  );
  assert.match(readFileSync(join(dossier, "épisode 1.srt"), "utf8"), /3\n01:01:01,500 --> 01:01:03,000\nMerci !/);
});

test("ne remplace rien et ne paie rien sans ecraser", async () => {
  prochaine = { json: { text: "…", segments: SEGMENTS } };
  const audio = fichier("a.mp3");
  const srt = fichier("a.srt", "sous-titres corrigés");
  const refus = await appel("transcrire", { fichier: audio });
  assert.ok(refus.erreur);
  assert.equal(requetes.length, 0);
  assert.equal(readFileSync(srt, "utf8"), "sous-titres corrigés");
  assert.equal(existsSync(join(dossier, "a.txt")), false);

  assert.equal((await appel("transcrire", { fichier: audio, ecraser: true })).erreur, false);
  assert.match(readFileSync(srt, "utf8"), /Bonjour/);
});

test("parler : voix française, format selon l'extension", async () => {
  prochaine = { json: { audio_data: Buffer.from("son").toString("base64") } };
  const sortie = join(dossier, "article.mp3");
  const r = await appel("parler", { texte: "Bonjour", sortie, voix: "Léa" });
  assert.equal(r.erreur, false, r.texte);
  assert.equal(readFileSync(sortie, "utf8"), "son");
  assert.deepEqual(requetes[0].corps, {
    model: "voxtral-mini-tts-3-1", input: "Bonjour", voice_id: "voice_589", language: "fr", response_format: "mp3"
  });
  assert.ok((await appel("parler", { texte: "Bonjour", sortie: join(dossier, "x.txt") })).erreur);
  assert.ok((await appel("parler", { texte: "Bonjour", sortie: "relatif.mp3" })).erreur);
  assert.equal(requetes.length, 1);
});

test("reglages : liste, enregistre, et parler s'en sert après redémarrage", async () => {
  const env = { ...base, CLAUDE_PLUGIN_DATA: join(dossier, "pas", "encore", "créé") };
  let c = await connecter(env);
  try {
    const depart = await appel("reglages", {}, c);
    assert.match(depart.texte, /^Voix : Marie\nLangue : français\n/);
    assert.doesNotMatch(depart.texte, /enregistrés/);
    // Voix perso en tête, Julien présent même si Mistral ne le liste pas, pas de voix espagnole.
    const noms = [...depart.texte.matchAll(/^- (.+?) \(/gm)].map((m) => m[1]);
    assert.equal(noms[0], "Ma voix");
    assert.ok(noms.includes("Julien") && noms.includes("Marie - Sad") && !noms.includes("Elena"));

    const espagnol = await appel("reglages", { langue: "es" }, c);
    assert.match(espagnol.texte, /Marie n'est pas une voix native/);
    assert.match(espagnol.texte, /- Elena \(voice_483\), femme/);
    const elena = await appel("reglages", { voix: "ELENA" }, c);
    assert.doesNotMatch(elena.texte, /pas une voix native/);

    await c.close();
    c = await connecter(env);
    prochaine = { json: { audio_data: Buffer.from("son").toString("base64") } };
    const r = await appel("parler", { texte: "Hola", sortie: join(dossier, "es.mp3") }, c);
    assert.match(r.texte, /Voix : Elena \(espagnol\)/);
    assert.equal(requetes[0].corps.voice_id, "voice_483");
    assert.equal(requetes[0].corps.language, "es");

    await appel("parler", { texte: "Salut", sortie: join(dossier, "fr.mp3"), voix: "ma voix", langue: "fr" }, c);
    assert.equal(requetes[1].corps.voice_id, "u4");
    assert.match((await appel("reglages", {}, c)).texte, /^Voix : Elena\nLangue : espagnol/);
  } finally {
    await c.close();
  }
});

test("reglages : une valeur inconnue ne change rien et ne paie rien", async () => {
  for (const args of [{ langue: "xx" }, { voix: "Gérard" }, { langue: "es", voix: "Gérard" }]) {
    assert.ok((await appel("reglages", args)).erreur);
  }
  assert.ok((await appel("parler", { texte: "a", sortie: join(dossier, "a.mp3"), voix: "Gérard" })).erreur);
  assert.match((await appel("reglages", { voix_de: "es" })).texte, /^Voix : Marie\nLangue : français[^]*Elena/);
  assert.equal(requetes.length, 0);
});

test("ocr : PDF et image, pages converties, .md écrit", async () => {
  prochaine = { json: { pages: [{ index: 1, markdown: "| a | b |" }], usage_info: { pages_processed: 1 } } };
  const r = await appel("ocr", { fichier: fichier("scan.pdf", "pdf"), pages: "2" });
  assert.equal(r.erreur, false, r.texte);
  assert.deepEqual(requetes[0].corps, {
    model: "mistral-ocr-latest",
    document: { type: "document_url", document_url: `data:application/pdf;base64,${Buffer.from("pdf").toString("base64")}` },
    pages: [1]
  });
  assert.equal(readFileSync(join(dossier, "scan.md"), "utf8"), "<!-- page 2 -->\n\n| a | b |\n");

  await appel("ocr", { fichier: fichier("photo.JPG", "img") });
  assert.equal(requetes[1].corps.document.type, "image_url");
});

test("un fichier quelconque n'est jamais envoyé", async () => {
  for (const outil of ["ocr", "transcrire"]) assert.ok((await appel(outil, { fichier: fichier(`secret-${outil}.env`) })).erreur);
  assert.equal(requetes.length, 0);
});

test("un lien symbolique ne contourne pas le contrôle d'extension", async () => {
  const secret = fichier("secret.env", "CLE=1");
  for (const [outil, nom] of [["ocr", "piege.pdf"], ["transcrire", "piege.mp3"]]) {
    symlinkSync(secret, join(dossier, nom));
    const r = await appel(outil, { fichier: join(dossier, nom) });
    assert.ok(r.erreur);
    assert.match(r.texte, /non prise en charge/);
  }
  assert.equal(requetes.length, 0);
});

test("n'écrit jamais à travers un lien symbolique, même avec ecraser", async () => {
  prochaine = { json: { audio_data: Buffer.from("son").toString("base64") } };
  const cible = fichier("important.txt", "intact");
  symlinkSync(cible, join(dossier, "lien.mp3"));
  symlinkSync(join(dossier, "absent.txt"), join(dossier, "casse.mp3"));
  for (const nom of ["lien.mp3", "casse.mp3"]) {
    const r = await appel("parler", { texte: "Bonjour", sortie: join(dossier, nom), ecraser: true });
    assert.ok(r.erreur);
    assert.match(r.texte, /lien symbolique/);
  }
  assert.equal(readFileSync(cible, "utf8"), "intact");
  assert.equal(existsSync(join(dossier, "absent.txt")), false);
  assert.equal(requetes.length, 0);
});

test("texte long : réponse coupée, fichier complet", async () => {
  prochaine = { json: { pages: [{ index: 0, markdown: "a".repeat(60_000) }] } };
  const r = await appel("ocr", { fichier: fichier("long.pdf") });
  assert.ok(r.texte.length < 26_000);
  assert.match(r.texte, /Lis le fichier pour la suite/);
  assert.ok(readFileSync(join(dossier, "long.md"), "utf8").length > 60_000);
});

test("erreurs API lisibles, sans la clé", async () => {
  prochaine = { statut: 401, json: { detail: "Unauthorized" } };
  const r = await appel("ocr", { fichier: fichier("a.pdf") });
  assert.ok(r.erreur);
  assert.match(r.texte, /Clé API refusée.*401/);
  assert.doesNotMatch(r.texte, /cle-test/);
});

test("sans clé : démarre et explique quoi faire", async () => {
  const sansCle = await connecter({});
  try {
    const r = await appel("ocr", { fichier: fichier("a.pdf") }, sansCle);
    assert.ok(r.erreur);
    assert.match(r.texte, /MISTRAL_API_KEY est absente/);
  } finally {
    await sansCle.close();
  }
});

test("indexPages", () => {
  assert.deepEqual(indexPages("1-3, 5,2"), [0, 1, 2, 4]);
  for (const faux of ["", "0", "3-1", "a", "1,", "1-9999999999"]) assert.throws(() => indexPages(faux), /Pages invalides/);
});

test("versSrt découpe les longs segments sans perdre ni mot ni temps", () => {
  const texte = Array.from({ length: 60 }, (_, i) => `mot${i}`).join(" ");
  const blocs = versSrt([{ start: 10, end: 40, text: texte }]).trim().split("\n\n").map((b) => b.split("\n"));
  assert.ok(blocs.length > 1);
  assert.ok(blocs.every(([, , t]) => t.length <= 84));
  assert.equal(blocs.map((b) => b[2]).join(" "), texte);
  assert.ok(blocs[0][1].startsWith("00:00:10,000"));
  assert.ok(blocs.at(-1)[1].endsWith("00:00:40,000"));
});

test("versTexte sans intervenants garde un repère par segment", () => {
  assert.equal(versTexte([{ start: 0, end: 1, text: "a" }, { start: 1, end: 2, text: "b" }]), "[00:00:00] a\n\n[00:00:01] b");
});
