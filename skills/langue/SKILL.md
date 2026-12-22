---
name: langue
description: Choisir la langue utilisée par défaut pour lire un texte à voix haute avec Mistral
argument-hint: "[français, anglais, es...]"
disable-model-invocation: true
---

Langue demandée : $ARGUMENTS

1. Si une langue est indiquée ci-dessus, convertis-la en code (français → fr, anglais → en) et va à l'étape 3.
2. Sinon, fais choisir l'utilisateur avec AskUserQuestion : Français, Anglais, Espagnol, Allemand. Il peut saisir une autre langue.
   Sans AskUserQuestion, pose la question en texte et attends la réponse.
3. Appelle l'outil `reglages` du serveur mistral avec `langue` égal au code.
4. Confirme la langue. Si la réponse signale que la voix actuelle n'est pas native de cette langue, propose d'en choisir une
   parmi celles listées, de la même façon, puis appelle `reglages` avec `voix`.

Cette langue ne concerne que la lecture à voix haute. La transcription détecte la langue toute seule.
