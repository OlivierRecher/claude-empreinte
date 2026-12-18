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
   🪣  4,9 seaux d'eau de 10 L
   🥩  l'empreinte de 1,4 steak de bœuf

   D'où vient l'énergie
   Contexte relu (cache)   ████████████████░░░░  78 %
   Contexte écrit en cache ██░░░░░░░░░░░░░░░░░░   9 %
   Texte généré            ███░░░░░░░░░░░░░░░░░  13 %

   ➜ Le contexte relu à chaque appel pèse 78 % de l'énergie (contexte moyen 166 k tokens).
     Une session par tâche (/clear ou nouveau fil) réduit ce poste d'autant plus que les
     sessions sont longues.
```

- **Local** : lit `~/.claude/projects`, rien n'est envoyé nulle part.
- **Varié, mais reproductible** : la voiture thermique ouvre toujours le bloc « C'est comme… ». Les trois autres lignes (une énergie, une eau, une équivalence CO₂e de la vie courante : alimentation, habillement, numérique, transport) changent d'une période à l'autre, parmi un catalogue sourcé. La même commande sur les mêmes données redonne le même rapport.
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

### Sortie `--json`

Le champ `comparisons` est une liste de quatre équivalences, la voiture thermique en premier (`id` : `car`). Chaque entrée garde ces champs stables :

| Champ | Contenu |
| --- | --- |
| `id` | identifiant de l'équivalence dans `data/coefficients.json` (`car`, `steak-boeuf`, `bouilloire`, `douche`…) |
| `dimension` | `co2e`, `energy` ou `water` : la dimension du total comparé |
| `theme` | `alimentation`, `habillement`, `numerique`, `transport`, `maison` ou `eau` |
| `quantity` | nombre d'unités : total de la dimension divisé par `value` (heures pour une durée, km pour une distance) |
| `unit` | unité de `quantity` (`km`, `h`, `verre`, `cycle`…) |
| `icon`, `form`, `one`, `many` | icône, forme (`count`, `duration`, `distance`) et libellés français, où `{n}` reçoit la quantité mise en forme |

Les champs `value`, `source` et `estimate` reprennent l'entrée du catalogue. Les anciens champs propres à chaque type (`kind`, `km`, `hours`, `charges`, `count`…) n'existent plus. Pour la voiture, utilise `comparisons.find((c) => c.id === 'car').quantity` (en km).

### Dans la barre d'état de Claude Code

Après l'installation durable, ajoute ceci à `~/.claude/settings.json` :

```json
{ "statusLine": { "type": "command", "command": "empreinte statusline" } }
```

La barre affiche en direct `🌍 143 g CO₂e ≈ 🚗 1 km` pour la session en cours.

### Dans T3 Code

- T3 Code fait tourner Claude Code : la skill `/empreinte` y fonctionne telle quelle, et `/empreinte --html` affiche le rapport visuel directement dans le fil.
- La page **Usage** de T3 Code peut afficher le CO₂e, l'énergie et l'eau à côté du coût (total, par modèle, dans le détail d'un modèle) avec une branche de fork chargée comme frontend personnalisé (voir [Intégration T3 Code](#intégration-t3-code)).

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

T3 Code est open source (MIT), mais son [CONTRIBUTING](https://github.com/pingdotgg/t3code/blob/main/CONTRIBUTING.md) n'accepte pas de nouvelles fonctionnalités venant de l'extérieur de l'équipe. L'intégration à la page Usage est donc proposée sur la branche [`empreinte-ecologique`](https://github.com/OlivierRecher/t3code/tree/empreinte-ecologique) d'un fork, à charger comme frontend personnalisé, une méthode documentée par T3 Code dans [custom-frontends](https://github.com/pingdotgg/t3code/blob/main/docs/user/custom-frontends.md). Ce fork n'est pas officiel et n'est pas affilié à T3 Tools.

Ce qu'elle ajoute :

- sous le total en dollars : `Claude ≈ 4.1 kg CO₂e · 11 kWh · 54 L water`, avec une infobulle qui donne l'intervalle 5–95 %, l'équivalent en km de voiture et un lien vers cette méthode ;
- une colonne CO₂e dans le tableau par modèle, et le CO₂e dans la fenêtre de détail d'un modèle.

Le calcul est le même que celui de la commande, porté en TypeScript (`packages/shared/src/usageFootprint.ts`). La page Usage ne connaît pas la taille de contexte de chaque appel : elle utilise la moyenne par modèle, ce qui donne +3 à +8 % par rapport à la commande.

Installation (T3 Code 0.1.16 ou plus récent ; la branche part du tag `v0.1.16`) :

```bash
git clone -b empreinte-ecologique https://github.com/OlivierRecher/t3code.git t3code-empreinte
cd t3code-empreinte && vp i && cd apps/web && vp build    # Vite+ : voir docs/operations/00_development.md
```

Puis, dans T3 Code : *View → Use Custom Frontend…* → choisir `apps/web/dist` → *Trust and Use*. Si ta version de T3 Code est différente, rebase la branche sur le tag correspondant (procédure dans custom-frontends.md).

## Développement

```bash
npm test         # node --test, aucune dépendance
```

Licence MIT.
