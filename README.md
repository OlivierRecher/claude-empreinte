# claude-empreinte 🌍

L'impact écologique de tes sessions Claude Code (énergie, CO₂e, eau), comme le coût en dollars, avec des équivalences qu'on comprend tout de suite.

```text
🌍 Empreinte de tes sessions Claude · 7 derniers jours
   9 déc. → 15 déc. · 21 sessions · 1 331 appels

   Climat    3,8 kg CO₂e   (1 – 33 kg CO₂e)
   Énergie   9,9 kWh       (2,7 – 84 kWh)
   Eau       49 L          (9,5 – 377 L)

   C'est comme…
   🚗  27 km en voiture thermique
   🫖  une bouilloire allumée 4 h 58
   📱  551 recharges de smartphone
   🧴  33 bouteilles d'eau de 1,5 L

   D'où vient l'énergie
   Contexte relu (cache)   ████████████████░░░░  78 %
   Contexte écrit en cache ██░░░░░░░░░░░░░░░░░░   9 %
   Texte généré            ███░░░░░░░░░░░░░░░░░  13 %

   ➜ Le contexte relu à chaque appel pèse 78 % de l'énergie (contexte moyen 166 k tokens).
     Une session par tâche (/clear ou nouveau fil) réduit ce poste d'autant plus que les
     sessions sont longues.
```

- **Local** : lit `~/.claude/projects`, rien n'est envoyé nulle part.
- **Sourcé** : chaque coefficient a ses sources (Google, Mistral/ADEME, EcoLogits, LBNL, eGRID, impactCO2…), voir [METHODOLOGY.md](METHODOLOGY.md).
- **Honnête** : une valeur centrale et un intervalle 5–95 %. Anthropic ne publie pas ses chiffres, il s'agit donc d'une estimation.
- **Précis** sur ce qu'on peut mesurer : tokens par catégorie (entrée, écriture et lecture de cache, sortie), modèle, mode rapide, sous-agents, recherches web, et surcoût des longs contextes.

## Installation

### Dans Claude Code : `/empreinte`

```text
/plugin marketplace add OlivierRecher/claude-empreinte
/plugin install empreinte@claude-empreinte
```

Ensuite, `/empreinte` (session en cours), `/empreinte semaine`, `/empreinte mois --html`, ou simplement : « quelle est l'empreinte carbone de cette session ? »

### Dans le terminal (sans dépenser de tokens)

Il faut Node.js 18 ou plus récent.

```bash
# Essai immédiat (npm 12 n'installe depuis GitHub qu'avec --allow-git=all)
npx --allow-git=all -y github:OlivierRecher/claude-empreinte

# Installation durable : commande `empreinte`
git clone https://github.com/OlivierRecher/claude-empreinte ~/.claude-empreinte
npm i -g ~/.claude-empreinte          # mise à jour : git -C ~/.claude-empreinte pull
```

| Commande | Période |
| --- | --- |
| `empreinte` | 30 derniers jours |
| `empreinte aujourdhui` / `semaine` / `tout` | aujourd'hui, 7 jours, tout l'historique |
| `empreinte session [id]` | session en cours, sinon la plus récente du dossier courant |
| `empreinte --depuis 2026-12-01` / `--jours 90` | période libre |
| `empreinte --projet billetterie` | un seul projet |
| `empreinte --html rapport.html` | rapport visuel autonome |
| `empreinte --json` | données brutes pour d'autres outils |
| `empreinte --ligne` | résumé sur une ligne |
| `empreinte methode` | méthode de calcul et sources |

### Dans la barre d'état de Claude Code

Après l'installation durable, ajoute ceci à `~/.claude/settings.json` :

```json
{ "statusLine": { "type": "command", "command": "empreinte statusline" } }
```

La barre affiche en direct `🌍 143 g CO₂e ≈ 🚗 1 km` pour la session en cours.

### Dans T3 Code

- T3 Code fait tourner Claude Code : la skill `/empreinte` y fonctionne telle quelle, et `/empreinte --html` affiche le rapport visuel directement dans le fil.
- Une variante de la page **Usage** de T3 Code, qui affiche le CO₂e à côté du coût, existe sur une branche de fork. Elle se charge avec *View → Use Custom Frontend…* (voir [Intégration T3 Code](#intégration-t3-code)).

## Comment c'est calculé

Pour chaque appel au modèle :

```text
L        = entrée + écriture cache + lecture cache            (taille du contexte)
E_accel  = e_out(modèle) × [ (sortie + 0,25 × (entrée + écriture cache)) × (1 + L / 50 000)
                             + 0,005 × lecture cache ] × (2 si mode rapide)
E_site   = E_accel × 1,57 (CPU, mémoire, machines en réserve) × 1,12 (PUE)
CO₂e     = E_site × (340 g/kWh réseau américain + 40 g/kWh fabrication du matériel)
Eau      = E_serveur × 0,5 L/kWh (refroidissement) + E_site × 4,5 L/kWh (production d'électricité)
```

`e_out` vaut 0,3 mWh par token de sortie pour Opus, 0,135 pour Sonnet, 0,045 pour Haiku et 0,5 pour Fable. Avec ces valeurs, un prompt court donne 0,27 Wh, contre 0,24 Wh mesurés par Google pour Gemini. Le détail, les bornes et toutes les sources sont dans [METHODOLOGY.md](METHODOLOGY.md) et [research/coefficients.json](research/coefficients.json).

**Ce qui n'est pas compté** : l'entraînement du modèle (de l'ordre de +50 %), ton ordinateur et le réseau.

## Intégration T3 Code

T3 Code est open source (MIT), mais son [CONTRIBUTING](https://github.com/pingdotgg/t3code/blob/main/CONTRIBUTING.md) n'accepte pas de nouvelles fonctionnalités venant de l'extérieur de l'équipe. L'intégration à la page Usage est donc proposée sous forme de fork, à charger comme frontend personnalisé, une méthode documentée par T3 Code dans [custom-frontends](https://github.com/pingdotgg/t3code/blob/main/docs/user/custom-frontends.md). Ce fork n'est pas officiel et n'est pas affilié à T3 Tools.

## Développement

```bash
npm test         # node --test, aucune dépendance
```

Licence MIT.
