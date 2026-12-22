# mistral-mcp-server

Serveur MCP local qui donne à Claude trois outils Mistral.

Projet indépendant, sans lien avec Mistral AI ni Anthropic.

| Outil | Entrée | Sortie | Prix relevé le 22/12/2026 |
|---|---|---|---|
| `transcrire` | audio | `.txt` par intervenant et `.srt`, à côté de l'audio | 0,0035 $/min |
| `parler` | texte | `.mp3`, `.wav`, `.flac` ou `.opus` | 13 $/M caractères |
| `ocr` | PDF, DOCX, PPTX, XLSX, image | `.md`, à côté du document | 4 $/1 000 pages |

[Tarifs à jour](https://docs.mistral.ai/inference/pricing)

## Installation

Il faut Node.js 22.9 ou plus.

1. Récupérer et compiler le projet :

   ```bash
   git clone https://github.com/Oliviercreativ/mistral-mcp-server.git
   cd mistral-mcp-server
   npm install && npm run build
   ```

2. Copier `.env.example` en `.env` et y coller sa propre clé API Mistral (console.mistral.ai).
   Le fichier `.env` est ignoré par Git : la clé reste sur la machine.
3. Depuis ce dossier, déclarer le serveur dans Claude Code :

   ```bash
   claude mcp add mistral --scope user -- node "--env-file-if-exists=$PWD/.env" "$PWD/dist/index.js"
   ```

4. Ouvrir une nouvelle session Claude.

La commande enregistre le chemin du dossier : si le dossier bouge, faire
`claude mcp remove mistral --scope user`, puis relancer l'étape 3.

## Bon à savoir

- Les fichiers traités sont envoyés à Mistral.
- Aucun fichier existant n'est remplacé sans `ecraser=true`. Le contrôle a lieu avant l'appel payant.
- Voix françaises : marie, manon, lea, camille, julien, baptiste. Tout autre `voice_id` Mistral marche aussi,
  y compris une voix clonée enregistrée dans l'espace Mistral (avec l'accord de la personne).
- Mistral n'horodate que les segments. Dans le `.srt`, les longs segments sont découpés et leurs temps estimés.
- MP3, WAV, FLAC, OGG et WEBM sont documentés par Mistral pour la transcription. M4A a été testé avec succès ; MP4, AAC et OPUS sont tentés sans garantie.
- Un appel échoue si Mistral met plus de 5 minutes à répondre : découper alors l'audio.

## Tests

`npm test` lance un vrai client MCP face à une fausse API Mistral : ni clé ni coût.

## Licence

[MIT](LICENSE)
