export interface Segment {
  start: number | null;
  end: number | null;
  text: string;
  speaker_id?: string | null;
}

/** Longueur maximale d'un sous-titre : deux lignes de 42 caractères. */
const LONGUEUR_SOUS_TITRE = 84;

function horodatage(secondes: number, separateur: "," | null): string {
  const ms = Math.round(secondes * 1000);
  const deux = (n: number) => String(Math.floor(n)).padStart(2, "0");
  const hms = `${deux(ms / 3_600_000)}:${deux((ms / 60_000) % 60)}:${deux((ms / 1000) % 60)}`;
  return separateur ? `${hms}${separateur}${String(ms % 1000).padStart(3, "0")}` : hms;
}

function decouper(texte: string): string[] {
  const morceaux: string[] = [];
  let courant = "";
  for (const mot of texte.trim().split(/\s+/)) {
    if (courant && courant.length + 1 + mot.length > LONGUEUR_SOUS_TITRE) {
      morceaux.push(courant);
      courant = mot;
    } else {
      courant = courant ? `${courant} ${mot}` : mot;
    }
  }
  if (courant) morceaux.push(courant);
  return morceaux;
}

/**
 * Mistral n'horodate que les segments, pas les mots. Un segment long est donc
 * découpé, et sa durée répartie selon la longueur de chaque morceau.
 */
export function versSrt(segments: Segment[]): string {
  const blocs: string[] = [];
  for (const { start, end, text } of segments) {
    if (start === null || end === null) continue;
    const morceaux = decouper(text);
    const total = morceaux.reduce((somme, m) => somme + m.length, 0);
    let debut = start;
    for (const morceau of morceaux) {
      const fin = debut + ((end - start) * morceau.length) / total;
      blocs.push(`${blocs.length + 1}\n${horodatage(debut, ",")} --> ${horodatage(fin, ",")}\n${morceau}\n`);
      debut = fin;
    }
  }
  return blocs.join("\n");
}

/** Un paragraphe par prise de parole : `[00:01:05] speaker_1 : ...` */
export function versTexte(segments: Segment[]): string {
  const tours: { debut: number; qui: string | null; textes: string[] }[] = [];
  for (const { start, text, speaker_id } of segments) {
    const qui = speaker_id ?? null;
    const dernier = tours.at(-1);
    // Sans intervenants, un paragraphe par segment garde des repères de temps.
    if (dernier && qui !== null && dernier.qui === qui) dernier.textes.push(text.trim());
    else tours.push({ debut: start ?? 0, qui, textes: [text.trim()] });
  }
  return tours
    .map((t) => `[${horodatage(t.debut, null)}] ${t.qui ? `${t.qui} : ` : ""}${t.textes.join(" ")}`)
    .join("\n\n");
}

/** « 1-3,5 » (pages comptées à partir de 1) → [0, 1, 2, 4] (index attendus par l'API). */
export function indexPages(pages: string): number[] {
  const index = new Set<number>();
  for (const partie of pages.split(",")) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(partie);
    const debut = Number(m?.[1]);
    const fin = Number(m?.[2] ?? m?.[1]);
    // 1000 pages : maximum accepté par Mistral pour un PDF.
    if (!m || debut < 1 || fin < debut || fin > 1000) {
      throw new Error(`Pages invalides : « ${pages} ». Format attendu : « 1-3,5 », de 1 à 1000.`);
    }
    for (let p = debut; p <= fin; p++) index.add(p - 1);
  }
  return [...index].sort((a, b) => a - b);
}
