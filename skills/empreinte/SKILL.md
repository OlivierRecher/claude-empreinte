---
name: empreinte
description: Estime l'impact écologique (énergie, CO₂e, eau) des sessions Claude Code de l'utilisateur à partir de ses transcripts locaux, avec des comparaisons parlantes (km en voiture thermique, puis une équivalence énergie, une équivalence eau et une équivalence de la vie courante comme un steak de bœuf, un t-shirt ou des km en TGV, qui varient d'une période à l'autre) et des conseils pour réduire. À utiliser quand l'utilisateur demande l'empreinte carbone, la consommation d'énergie ou d'eau, ou l'impact écologique ou environnemental de ses requêtes Claude, de cette session, de sa journée, de sa semaine ou de son mois, ou tape /empreinte.
argument-hint: "[session|aujourdhui|semaine|mois|tout] [--projet X] [--html]"
allowed-tools: Bash(node *), Bash(npx --allow-git=all -y github:OlivierRecher/claude-empreinte *)
---

# Empreinte écologique des sessions Claude

L'outil lit les transcripts locaux (`~/.claude/projects`) et calcule énergie, CO₂e et eau avec des coefficients sourcés. Tout le calcul est fait par le script : ne recalcule rien et ne modifie aucun chiffre.

## Lancer le calcul

```bash
node "${CLAUDE_SKILL_DIR}/../../bin/empreinte.mjs" <arguments> --sans-couleur
```

Si ce chemin n'existe pas (variable non remplacée), utilise `node "${CLAUDE_PLUGIN_ROOT}/bin/empreinte.mjs"`, et en dernier recours `npx --allow-git=all -y github:OlivierRecher/claude-empreinte`.

Choix des arguments d'après la demande (`$ARGUMENTS` s'il y en a) :

| Demande | Arguments |
| --- | --- |
| rien de précis, « cette session », « ce fil » | `session` |
| « aujourd'hui » | `aujourdhui` |
| « cette semaine » | `semaine` |
| « ce mois », « en général » | `mois` |
| « depuis le début », « au total » | `tout` |
| une date | `--depuis AAAA-MM-JJ` |
| un projet | ajoute `--projet <nom>` |
| « comment c'est calculé », « sources » | `methode` |

La session en cours est détectée automatiquement (variable `CLAUDE_CODE_SESSION_ID`).

## Restituer

1. Recopie la sortie telle quelle dans un bloc ```text, sans la reformuler. Les équivalences du bloc « C'est comme… » changent d'une période à l'autre : ne les remplace pas par d'autres et n'en ajoute pas.
2. Ajoute au plus deux phrases : ce qui pèse le plus et le conseil le plus utile parmi ceux affichés. Pas de chiffres qui ne sont pas dans la sortie.
3. Rappelle une seule fois, en une ligne, que ce sont des estimations (valeur centrale et intervalle 5–95 %) et que `empreinte methode` détaille les sources.

Pour un rapport visuel (demande de graphique, de « visuel », ou `--html`) : ajoute `--html <fichier temporaire>`. Dans T3 Code, affiche ce fichier avec les outils `html_preview` puis `html_render` (charge-les avec ToolSearch s'ils sont différés). Ailleurs, donne le chemin du fichier.

Pour les consultations régulières, rappelle que la commande `empreinte` lancée dans un terminal ne consomme aucun token (installation : voir le README du dépôt OlivierRecher/claude-empreinte).
