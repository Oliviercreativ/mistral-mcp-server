#!/usr/bin/env node
import { constants, existsSync, lstatSync, openAsBlob, realpathSync, statSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { indexPages, versSrt, versTexte, type Segment } from "./format.js";
import { chercherVoix, ecrireReglages, lireReglages, nomLangue, VOIX_FR, type Voix } from "./reglages.js";

const URL_API = process.env.MISTRAL_BASE_URL ?? "https://api.mistral.ai";
const LIMITE_REPONSE = 25_000;
const TAILLE_MAX_OCR = 50 * 1024 * 1024;

const EXTENSIONS_AUDIO = [".mp3", ".wav", ".flac", ".ogg", ".opus", ".webm", ".m4a", ".mp4", ".aac"];
const FORMATS_VOIX = [".mp3", ".wav", ".flac", ".opus"];
const TYPES_OCR: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".heic": "image/heic"
};

// ---- Appels à l'API Mistral ----

const CONSEILS: Record<number, string> = {
  401: "Clé API refusée. Vérifie MISTRAL_API_KEY.",
  402: "Paiement requis. Vérifie la facturation du compte Mistral.",
  403: "Accès refusé : cette clé n'a pas accès à ce service.",
  413: "Fichier trop volumineux pour Mistral. Découpe-le ou compresse-le.",
  429: "Quota ou limite de débit atteint. Attends une minute ou vérifie le plan du compte Mistral."
};

/** Sans corps, la requête est un GET. */
async function appeler<T>(chemin: string, corps: FormData | object | undefined, signal: AbortSignal): Promise<T> {
  const cle = process.env.MISTRAL_API_KEY;
  if (!cle) throw new Error("MISTRAL_API_KEY est absente. Plugin : renseigne la clé dans la configuration du plugin mistral. Serveur seul : ajoute-la dans le fichier .env. Puis ouvre une nouvelle session.");

  const formulaire = corps instanceof FormData;
  let reponse: Response;
  try {
    reponse = await fetch(`${URL_API}${chemin}`, {
      method: corps ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${cle}`,
        ...(corps && !formulaire ? { "Content-Type": "application/json" } : {})
      },
      body: formulaire ? corps : corps && JSON.stringify(corps),
      signal
    });
  } catch (erreur) {
    if (signal.aborted) throw erreur;
    const cause = (erreur as { cause?: { code?: string } }).cause?.code;
    throw new Error(
      cause === "UND_ERR_HEADERS_TIMEOUT"
        ? "Mistral n'a pas répondu en 5 minutes. Découpe le fichier et réessaie."
        : `Impossible de joindre Mistral (${cause ?? (erreur as Error).message}). Vérifie la connexion.`
    );
  }
  if (!reponse.ok) {
    const detail = (await reponse.text()).slice(0, 500);
    throw new Error(`${CONSEILS[reponse.status] ?? "Mistral a refusé la requête."} (HTTP ${reponse.status}) ${detail}`);
  }
  return (await reponse.json()) as T;
}

// ---- Voix ----

async function listerVoix(signal: AbortSignal): Promise<Voix[]> {
  const voix = new Map(VOIX_FR.map((v) => [v.id, v]));
  let suite: string | null | undefined;
  do {
    const requete = new URLSearchParams({ page_size: "50", ...(suite ? { page_token: suite } : {}) });
    const page = await appeler<{
      data: { id: string; slug?: string | null; name: string; languages?: string[] | null; gender?: string | null; type?: string }[];
      next_page_token?: string | null;
    }>(`/v2/audio/voices?${requete}`, undefined, signal);
    for (const v of page.data) {
      const id = v.slug ?? v.id;
      voix.set(id, {
        id,
        nom: v.name,
        langues: [...new Set((v.languages ?? []).map((l) => l.split(/[_-]/)[0].toLowerCase()))],
        genre: v.gender ?? "",
        perso: v.type === "custom"
      });
    }
    suite = page.next_page_token;
  } while (suite);
  return [...voix.values()].sort((a, b) => Number(b.perso) - Number(a.perso) || a.nom.localeCompare(b.nom, "fr"));
}

async function trouverVoix(demande: string, signal: AbortSignal): Promise<Voix> {
  const connue = chercherVoix(demande, VOIX_FR) ?? chercherVoix(demande, await listerVoix(signal));
  if (!connue) throw new Error(`Voix « ${demande} » introuvable. L'outil reglages liste les voix de chaque langue.`);
  return connue;
}

function verifierLangue(code: string): string {
  const nom = nomLangue(code);
  if (!nom) throw new Error(`Langue « ${code} » inconnue. Code attendu, ex. 'fr', 'en' ou 'es'.`);
  return nom;
}

const GENRES: Record<string, string> = { female: "femme", male: "homme", neutral: "neutre" };
const decrire = (v: Voix) =>
  `- ${v.nom} (${v.id})${GENRES[v.genre] ? `, ${GENRES[v.genre]}` : ""}${v.perso ? ", voix personnelle" : ""}`;

// ---- Fichiers ----

function cheminAbsolu(chemin: string): string {
  const complet = chemin.startsWith("~/") ? join(homedir(), chemin.slice(2)) : chemin;
  if (!isAbsolute(complet)) throw new Error(`Chemin absolu attendu, reçu : ${chemin}`);
  return complet;
}

function verifierExtension(chemin: string, acceptees: string[]): string {
  const extension = extname(chemin).toLowerCase();
  if (!acceptees.includes(extension)) {
    throw new Error(`Extension « ${extension} » non prise en charge. Acceptées : ${acceptees.join(", ")}`);
  }
  return extension;
}

/** Le contrôle d'extension évite aussi d'envoyer par erreur un fichier quelconque à Mistral. */
function entree(chemin: string, acceptees: string[]): string {
  const complet = cheminAbsolu(chemin);
  verifierExtension(complet, acceptees);
  if (!statSync(complet, { throwIfNoEntry: false })?.isFile()) throw new Error(`Fichier introuvable : ${complet}`);
  // Un lien « x.pdf » peut viser n'importe quel fichier : c'est la cible réelle qui compte.
  const reel = realpathSync(complet);
  verifierExtension(reel, acceptees);
  return reel;
}

/** À appeler avant l'API : une erreur d'écriture après coup ferait payer pour rien. */
function verifierSortie(chemin: string, ecraser: boolean): void {
  if (!existsSync(dirname(chemin))) throw new Error(`Dossier introuvable : ${dirname(chemin)}`);
  const existant = lstatSync(chemin, { throwIfNoEntry: false });
  if (existant && !existant.isFile()) {
    throw new Error(`${chemin} est un lien symbolique ou un dossier : écriture refusée. Choisis un autre nom.`);
  }
  if (!ecraser && existant) {
    throw new Error(`${chemin} existe déjà. Demande à l'utilisateur avant de relancer avec ecraser=true.`);
  }
}

/** O_NOFOLLOW : refuse aussi un lien créé entre la vérification et l'écriture. */
const ecrire = (chemin: string, contenu: string | Buffer, ecraser: boolean) =>
  writeFile(chemin, contenu, {
    flag:
      constants.O_WRONLY | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (ecraser ? constants.O_TRUNC : constants.O_EXCL)
  });

const sansExtension = (chemin: string) => join(dirname(chemin), basename(chemin, extname(chemin)));

function reponse(entete: string, contenu = "") {
  const coupe = contenu.length > LIMITE_REPONSE;
  const texte = coupe
    ? `${contenu.slice(0, LIMITE_REPONSE)}\n\n[Extrait : ${LIMITE_REPONSE} caractères sur ${contenu.length}. Lis le fichier pour la suite.]`
    : contenu;
  return { content: [{ type: "text" as const, text: texte ? `${entete}\n\n${texte}` : entete }] };
}

// ---- Outils ----

const ecraser = z.boolean().default(false).describe("Remplacer les fichiers de sortie existants. Seulement si l'utilisateur l'a demandé.");
const annotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

function creerServeur(): McpServer {
  const serveur = new McpServer({ name: "mistral-mcp-server", version: "1.2.0" });

  serveur.registerTool(
    "transcrire",
    {
      title: "Transcrire un audio",
      description: `Transcrit un fichier audio local avec Mistral Voxtral (payant, facturé à la minute ; le fichier est envoyé à Mistral).

Écrit à côté de l'audio un .txt (horodaté, par intervenant) et un .srt (sous-titres), et renvoie le texte.
Les intervenants s'appellent speaker_1, speaker_2... : déduis leurs noms du contenu si c'est possible.
Exemple : « fais les sous-titres de cet épisode » -> fichier="/Users/moi/episode.mp3", langue="fr"`,
      inputSchema: z.strictObject({
        fichier: z.string().describe("Chemin absolu de l'audio. MP3, WAV, FLAC, OGG, WEBM ou M4A ; MP4, AAC et OPUS sont tentés."),
        langue: z.string().regex(/^[a-z]{2,3}$/).optional().describe("Code de langue, ex. 'fr'. Omettre pour la détection automatique."),
        intervenants: z.boolean().default(true).describe("Distinguer qui parle"),
        vocabulaire: z.array(z.string().min(1)).max(100).optional().describe("Noms propres et termes à bien orthographier, ex. ['Conflans-Sainte-Honorine']"),
        ecraser
      }),
      annotations
    },
    async ({ fichier, langue, intervenants, vocabulaire, ecraser }, ctx) => {
      const audio = entree(fichier, EXTENSIONS_AUDIO);
      const txt = `${sansExtension(audio)}.txt`;
      const srt = `${sansExtension(audio)}.srt`;
      verifierSortie(txt, ecraser);
      verifierSortie(srt, ecraser);

      const corps = new FormData();
      corps.set("model", "voxtral-mini-transcribe-3");
      corps.set("file", await openAsBlob(audio), basename(audio));
      corps.set("timestamp_granularities", "segment");
      corps.set("diarize", String(intervenants));
      if (langue) corps.set("language", langue);
      for (const terme of vocabulaire ?? []) corps.append("context_bias", terme);

      const resultat = await appeler<{ text: string; segments?: Segment[]; usage?: { prompt_audio_seconds?: number | null } }>(
        "/v1/audio/transcriptions", corps, ctx.mcpReq.signal
      );
      const segments = resultat.segments ?? [];
      const texte = segments.length ? versTexte(segments) : resultat.text;
      if (!texte.trim()) throw new Error("Mistral n'a détecté aucune parole dans ce fichier.");
      const sousTitres = versSrt(segments);

      await ecrire(txt, `${texte}\n`, ecraser);
      if (sousTitres) await ecrire(srt, sousTitres, ecraser);

      const secondes = resultat.usage?.prompt_audio_seconds;
      return reponse(
        [
          `Transcription : ${txt}`,
          sousTitres ? `Sous-titres : ${srt}` : "Pas de sous-titres : Mistral n'a renvoyé aucun horodatage.",
          ...(secondes ? [`Durée : ${(secondes / 60).toFixed(1)} min`] : [])
        ].join("\n"),
        texte
      );
    }
  );

  serveur.registerTool(
    "parler",
    {
      title: "Lire un texte à voix haute",
      description: `Génère un fichier audio à partir d'un texte avec Mistral Voxtral TTS (payant, facturé au caractère).

Envoie du texte prêt à être lu : sans Markdown, URL ni emoji.
Exemple : « fais une version audio de cet article » -> texte="...", sortie="/Users/moi/article.mp3"`,
      inputSchema: z.strictObject({
        texte: z.string().trim().min(1).describe("Texte à lire"),
        sortie: z.string().describe("Chemin absolu du fichier à créer. L'extension choisit le format : .mp3, .wav, .flac ou .opus"),
        voix: z.string().trim().min(1).optional().describe("Nom ou identifiant, ex. 'camille'. Omettre pour la voix choisie dans reglages (Marie au départ)."),
        langue: z.string().regex(/^[a-z]{2,3}$/).optional().describe("Langue du texte, ex. 'en'. À préciser si elle diffère de celle choisie dans reglages (français au départ)."),
        ecraser
      }),
      annotations
    },
    async ({ texte, sortie, voix, langue, ecraser }, ctx) => {
      const fichier = cheminAbsolu(sortie);
      const format = verifierExtension(fichier, FORMATS_VOIX).slice(1);
      verifierSortie(fichier, ecraser);
      const reglages = await lireReglages();
      const voixChoisie = voix ? await trouverVoix(voix, ctx.mcpReq.signal) : reglages.voix;
      const langueChoisie = langue ?? reglages.langue;
      const nom = verifierLangue(langueChoisie);

      const { audio_data } = await appeler<{ audio_data: string }>(
        "/v1/audio/speech",
        {
          // La 3.0 refuse `language` et ne connaît pas les voix de Julien et Baptiste.
          model: "voxtral-mini-tts-3-1",
          input: texte,
          voice_id: voixChoisie.id,
          language: langueChoisie,
          response_format: format
        },
        ctx.mcpReq.signal
      );
      const audio = Buffer.from(audio_data ?? "", "base64");
      if (!audio.length) throw new Error("Mistral a renvoyé un audio vide.");
      await ecrire(fichier, audio, ecraser);
      return reponse(`Audio : ${fichier}\nVoix : ${voixChoisie.nom} (${nom})\nTexte lu : ${texte.length} caractères`);
    }
  );

  serveur.registerTool(
    "reglages",
    {
      title: "Choisir la voix et la langue",
      description: `Montre ou change la voix et la langue que l'outil parler utilise par défaut (gratuit).

Renvoie les réglages actuels et les voix natives de la langue choisie, voix personnelles comprises. Sans argument, ne change rien.
Pour une seule lecture dans une autre voix, passe plutôt voix ou langue à parler.
Exemples : « quelles voix en espagnol ? » -> voix_de="es" ; « utilise toujours Camille » -> voix="camille"`,
      inputSchema: z.strictObject({
        voix: z.string().trim().min(1).optional().describe("Voix à enregistrer : nom ou identifiant"),
        langue: z.string().regex(/^[a-z]{2,3}$/).optional().describe("Langue à enregistrer, ex. 'en'"),
        voix_de: z.string().regex(/^[a-z]{2,3}$/).optional().describe("Lister les voix d'une autre langue, sans rien changer")
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    },
    async ({ voix, langue, voix_de }, ctx) => {
      const reglages = { ...(await lireReglages()) };
      if (langue) {
        verifierLangue(langue);
        reglages.langue = langue;
      }
      const listee = voix_de ?? reglages.langue;
      const nomListee = verifierLangue(listee);
      if (voix) reglages.voix = await trouverVoix(voix, ctx.mcpReq.signal);
      const disponibles = (await listerVoix(ctx.mcpReq.signal)).filter((v) => v.langues.includes(listee));
      if (voix || langue) await ecrireReglages(reglages);

      const native = reglages.voix.langues.includes(reglages.langue);
      return reponse(
        [
          `Voix : ${reglages.voix.nom}`,
          `Langue : ${nomLangue(reglages.langue) ?? reglages.langue}`,
          ...(native ? [] : [`${reglages.voix.nom} n'est pas une voix native de cette langue : elle peut avoir un accent.`]),
          ...(voix || langue ? ["Réglages enregistrés."] : [])
        ].join("\n"),
        disponibles.length
          ? `Voix natives (${nomListee}) :\n${disponibles.map(decrire).join("\n")}`
          : `Aucune voix native (${nomListee}). Les autres voix peuvent quand même essayer cette langue.`
      );
    }
  );

  serveur.registerTool(
    "ocr",
    {
      title: "Extraire le texte d'un document",
      description: `Convertit un document local en Markdown, tableaux compris, avec Mistral OCR (payant, facturé à la page ; le fichier est envoyé à Mistral).

Écrit un .md à côté du document et renvoie son contenu. Utile pour les scans, les tableaux et les longs documents ; pour un PDF court et lisible, le lire directement est gratuit.
Les images du document ne sont pas extraites : elles apparaissent comme ![img-0.jpeg](img-0.jpeg).
Exemple : « récupère les tableaux des pages 2 à 4 » -> fichier="/Users/moi/scan.pdf", pages="2-4"`,
      inputSchema: z.strictObject({
        fichier: z.string().describe("Chemin absolu : PDF, DOCX, PPTX, XLSX ou image. 50 Mo maximum."),
        pages: z.string().optional().describe("Pages à traiter, comptées à partir de 1, ex. '1-3,5'. Omettre pour tout le document."),
        ecraser
      }),
      annotations
    },
    async ({ fichier, pages, ecraser }, ctx) => {
      const document = entree(fichier, Object.keys(TYPES_OCR));
      const md = `${sansExtension(document)}.md`;
      verifierSortie(md, ecraser);
      if (statSync(document).size > TAILLE_MAX_OCR) throw new Error("Document trop volumineux : 50 Mo maximum.");
      const selection = pages === undefined ? undefined : indexPages(pages);

      const type = TYPES_OCR[extname(document).toLowerCase()];
      const url = `data:${type};base64,${(await readFile(document)).toString("base64")}`;
      const resultat = await appeler<{ pages: { index: number; markdown: string }[]; usage_info?: { pages_processed?: number } }>(
        "/v1/ocr",
        {
          model: "mistral-ocr-latest",
          document: type.startsWith("image/")
            ? { type: "image_url", image_url: url }
            : { type: "document_url", document_url: url },
          ...(selection ? { pages: selection } : {})
        },
        ctx.mcpReq.signal
      );
      const markdown = resultat.pages.map((p) => `<!-- page ${p.index + 1} -->\n\n${p.markdown.trim()}`).join("\n\n");
      if (!resultat.pages.some((p) => p.markdown.trim())) throw new Error("Mistral n'a trouvé aucun texte dans ce document.");
      await ecrire(md, `${markdown}\n`, ecraser);
      return reponse(`Markdown : ${md}\nPages traitées : ${resultat.usage_info?.pages_processed ?? resultat.pages.length}`, markdown);
    }
  );

  return serveur;
}

serveStdio(creerServeur);
// stdout est réservé au protocole MCP.
console.error("mistral-mcp-server prêt (stdio)");
