# mistral-mcp-server

Plugin Claude Code et serveur MCP local qui donnent à Claude trois outils Mistral.

Projet indépendant, sans lien avec Mistral AI ni Anthropic.

| Outil | Entrée | Sortie | Prix relevé le 22/12/2026 |
|---|---|---|---|
| `transcrire` | audio | `.txt` par intervenant et `.srt`, à côté de l'audio | 0,0035 $/min |
| `parler` | texte | `.mp3`, `.wav`, `.flac` ou `.opus` | 13 $/M caractères |
| `ocr` | PDF, DOCX, PPTX, XLSX, image | `.md`, à côté du document | 4 $/1 000 pages |

[Tarifs à jour](https://docs.mistral.ai/inference/pricing)

## Installation dans Claude Code (plugin)

Il faut Node.js 22 ou plus et une clé API Mistral (console.mistral.ai).

```bash
claude plugin marketplace add Oliviercreativ/mistral-mcp-server
```

```bash
claude plugin install mistral@oliviercreativ
```

Dans Claude Code, renseigner ensuite la clé : `/plugin`, onglet Installed, `mistral`, Configure.
Claude Code la range dans son coffre à identifiants, pas dans ses réglages. Ouvrir enfin une nouvelle session.

Mise à jour : `claude plugin update mistral@oliviercreativ`.

## Installation du serveur MCP seul

Pour les autres clients MCP, ou pour garder la clé dans un fichier `.env`. Il faut Node.js 22.9 ou plus.

1. Récupérer le projet (le code compilé est inclus, rien à installer) :

   ```bash
   git clone https://github.com/Oliviercreativ/mistral-mcp-server.git && cd mistral-mcp-server
   ```

2. Copier `.env.example` en `.env` et y coller sa clé. Git ignore ce fichier : la clé reste sur la machine.
3. Déclarer dans le client la commande `node --env-file-if-exists=/chemin/.env /chemin/dist/index.js`.
   Dans Claude Code, depuis ce dossier :

   ```bash
   claude mcp add mistral --scope user -- node "--env-file-if-exists=$PWD/.env" "$PWD/dist/index.js"
   ```

Ne pas activer le plugin et le serveur seul en même temps : les outils seraient en double.

## Bon à savoir

- Les fichiers traités sont envoyés à Mistral.
- Aucun fichier existant n'est remplacé sans `ecraser=true`. Le contrôle a lieu avant l'appel payant.
- Voix françaises : marie, manon, lea, camille, julien, baptiste. Tout autre `voice_id` Mistral marche aussi,
  y compris une voix clonée enregistrée dans l'espace Mistral (avec l'accord de la personne).
- Mistral n'horodate que les segments. Dans le `.srt`, les longs segments sont découpés et leurs temps estimés.
- MP3, WAV, FLAC, OGG et WEBM sont documentés par Mistral pour la transcription. M4A a été testé avec succès ; MP4, AAC et OPUS sont tentés sans garantie.
- Un appel échoue si Mistral met plus de 5 minutes à répondre : découper alors l'audio.

## Développement

`npm install`, puis `npm test` : compile, puis lance un vrai client MCP face à une fausse API Mistral (ni clé ni coût).
Il faut Node.js 22.18 ou plus. `dist/index.js` est versionné, car Claude Code n'exécute pas de compilation :
lancer `npm test` avant chaque commit, et augmenter `version` dans `.claude-plugin/plugin.json` à chaque publication.

## Licence

[MIT](LICENSE)
