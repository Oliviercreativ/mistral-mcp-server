import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Voix {
  id: string;
  nom: string;
  /** Codes de base, ex. "fr". */
  langues: string[];
  genre: string;
  perso: boolean;
}

export interface Reglages {
  langue: string;
  voix: Voix;
}

const voixFr = (nom: string, id: string, genre: string): Voix => ({ id, nom, langues: ["fr"], genre, perso: false });

/** Connues d'avance : Julien et Baptiste marchent, mais Mistral ne les renvoie pas dans sa liste. */
export const VOIX_FR = [
  voixFr("Marie", "voice_592", "female"),
  voixFr("Manon", "voice_3137", "female"),
  voixFr("Lea", "voice_589", "female"),
  voixFr("Camille", "voice_3141", "female"),
  voixFr("Julien", "voice_3159", "male"),
  voixFr("Baptiste", "voice_3161", "male")
];

const PAR_DEFAUT: Reglages = { langue: "fr", voix: VOIX_FR[0] };

/** Le dossier de données du plugin survit à ses mises à jour. */
const DOSSIER = process.env.CLAUDE_PLUGIN_DATA ?? join(homedir(), ".config", "mistral-mcp-server");
const FICHIER = join(DOSSIER, "reglages.json");

export async function lireReglages(): Promise<Reglages> {
  try {
    const lu = JSON.parse(await readFile(FICHIER, "utf8")) as Partial<Reglages>;
    return {
      langue: typeof lu.langue === "string" ? lu.langue : PAR_DEFAUT.langue,
      voix: lu.voix?.id && lu.voix.nom && Array.isArray(lu.voix.langues) ? lu.voix : PAR_DEFAUT.voix
    };
  } catch {
    return PAR_DEFAUT; // Absent ou illisible : il sera réécrit au prochain choix.
  }
}

export async function ecrireReglages(reglages: Reglages): Promise<void> {
  await mkdir(DOSSIER, { recursive: true });
  await writeFile(FICHIER, `${JSON.stringify(reglages, null, 2)}\n`);
}

const normaliser = (texte: string) => texte.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

export const chercherVoix = (demande: string, voix: Voix[]) =>
  voix.find((v) => v.id === demande) ?? voix.find((v) => normaliser(v.nom) === normaliser(demande));

/** Nom français de la langue, ou undefined si le code n'existe pas. */
export const nomLangue = (code: string) => new Intl.DisplayNames("fr", { type: "language", fallback: "none" }).of(code);
