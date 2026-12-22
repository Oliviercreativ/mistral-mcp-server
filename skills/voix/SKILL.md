---
name: voix
description: Choisir la voix utilisée par défaut pour lire un texte à voix haute avec Mistral
argument-hint: "[nom de la voix]"
disable-model-invocation: true
---

Voix demandée : $ARGUMENTS

1. Si une voix est indiquée ci-dessus, appelle l'outil `reglages` du serveur mistral avec `voix` égal à ce nom, puis va à l'étape 4.
2. Sinon, appelle `reglages` sans argument pour obtenir les voix de la langue actuelle.
3. Fais choisir l'utilisateur avec AskUserQuestion, en une seule question :
   - les voix personnelles d'abord, puis les autres ;
   - au plus 3 voix par question, et « Voir d'autres voix » en dernière option s'il en reste ;
   - le nom comme libellé, le genre et le style comme description.
   Sans AskUserQuestion, affiche une liste numérotée et attends la réponse.
   Appelle ensuite `reglages` avec `voix` égal à l'identifiant choisi.
4. Confirme en une phrase la voix enregistrée. Ne génère aucun audio : c'est payant.
