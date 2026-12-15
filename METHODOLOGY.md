# Méthodologie : empreinte de l'inférence Claude Code

Date : 15 décembre 2026. Coefficients utilisés par le calcul : [data/coefficients.json](data/coefficients.json). Valeurs, notes et sources détaillées : [research/coefficients.json](research/coefficients.json).

## Périmètre

On estime l'énergie, le CO2e et l'eau des **appels d'inférence** enregistrés dans `~/.claude/projects/**/*.jsonl`. L'entraînement du modèle est exclu ; il ajouterait de l'ordre de 50 % (5 à 130 %) au CO2e, d'après le seul ordre de grandeur publié (voir le tableau). Le terminal de l'utilisateur et le réseau sont exclus. Anthropic ne publie ni énergie par token, ni PUE, ni localisation de ses serveurs, ni émissions (vérifié à cette date). Les coefficients liés aux modèles sont donc des **estimations raisonnées**, recoupées entre plusieurs sources publiques.

## Formule par appel

```
L        = input + cache_write + cache_read             (contexte de l'appel)
f(L)     = 1 + L / L_ref                                (terme de contexte)
E_accel  = e_out × [ (output + w_in × (input + cache_write)) × f(L) + w_cr × cache_read ] × speed_factor
E_serveur = E_accel × overhead
E_site   = E_serveur × PUE
CO2e     = E_site × (intensité réseau + part fabrication)
Eau      = E_serveur × WUE_site + E_site × eau_électricité
```

Différences avec la structure initiale :

1. **Terme de contexte.** Avec un long contexte, chaque token généré relit tout le cache KV. Le coût par token croît donc à peu près linéairement avec L. DeepSeek a publié son coût de service mesuré sur H800 ([graphique V3.2-Exp](https://huggingface.co/deepseek-ai/DeepSeek-V3.2-Exp)). En attention dense, le décodage passe d'environ 0,07 $ à 2,15 $ par million de tokens entre la position 0 et 128K (L_ref ≈ 4k). En attention creuse, il passe d'environ 0,14 $ à 0,25 $ (L_ref ≈ 150k). Les tarifs d'Anthropic vont dans le même sens : en 2025, Sonnet 4 facturait la sortie ×1,5 au-delà de 200K ([source](https://claude.com/blog/1m-context)), et Haiku 5.5 multiplie tous ses prix par 5 au-delà de 100K. On ne connaît pas l'architecture d'attention de Claude. Comme Anthropic facture 1M de contexte au tarif standard, on suppose un service long contexte efficace : **L_ref = 50k** (bornes 150k et 10k), et 20k pour Haiku.
2. **« Overhead » distinct du PUE.** Le facteur 2,4 de Google compare 0,24 Wh à une estimation « étroite » de 0,10 Wh, calculée sur les accélérateurs seuls dans les 10 % de centres les plus efficaces. Ce facteur mélange PUE, serveur hôte, machines inactives et écart d'efficacité du parc. Le ratio interne est 0,22/0,14 = **1,57**, auquel s'ajoute le PUE.

## Coefficients (valeurs centrales)

| Paramètre | Central (bas–haut) | Fondement |
|---|---|---|
| e_out Opus | 3,0e-4 Wh/token (1e-4–1,5e-3) | [Google](https://arxiv.org/abs/2508.15734) : 0,14 Wh accélérateurs par prompt médian ; [Oviedo et al., Joule 2026](https://arxiv.org/abs/2509.20241) : 0,31 Wh (IQR 0,16–0,60) par requête frontière ; [Epoch](https://epoch.ai/gradient-updates/how-much-energy-does-chatgpt-use) : 0,3 Wh / 500 tokens ; [débit de production DeepSeek](https://github.com/deepseek-ai/open-infra-index/blob/main/202502OpenSourceWeek/day_6_one_more_thing_deepseekV3R1_inference_system_overview.md) : 0,23–0,32 mWh par token de sortie au niveau serveur pour 37B actifs |
| e_out Sonnet / Haiku / Fable | ×0,45 / ×0,15 / ×1,67 | Paramètres actifs estimés par [EcoLogits](https://raw.githubusercontent.com/genai-impact/ecologits/main/ecologits/data/models.json) (Opus 5.5 : 70–200B ; Sonnet 5.5 : 29–88B ; Haiku : dense 10–35B ; Fable 5.2 : 107–320B), recoupés avec les prix de sortie (40 / 20 / 10 / 0,50 $ par MTok, [tarifs](https://platform.claude.com/docs/en/about-claude/pricing)) |
| w_in (entrée non cachée, écriture cache) | 0,25 (0,1–0,5) | Ratio de prix 0,2 ; [Watershed](https://cdn.sanity.io/files/3ogo9b9g/production/2623a182a6099bf3ddb05cd17f4d23b653111a31.pdf) 0,33 ; DeepSeek 0,45–0,8 avec un décodage lent à très gros batch |
| w_cr (lecture cache, avec f(L)) | 0,005 (0,001–0,02) | Pas de recalcul du préremplissage. Proxy prix : 0,02 (0,1× l'entrée), 0,01 (Opus/Sonnet 5.5), 0,005 (Fable) |
| speed_factor (mode rapide) | 2,0 (1,3–4) | Prix ×2, débit jusqu'à ×2,5 ([doc](https://platform.claude.com/docs/en/build-with-claude/fast-mode)). Opus 4.6 rapide coûtait ×6 en fév. 2026 : 3 (1,5–6) |
| overhead | 1,57 (1,3–2,0) | Google : 0,14 + 0,06 + 0,02 Wh |
| PUE | 1,12 (1,09–1,20) | [AWS 2025 : 1,14](https://aws.amazon.com/sustainability/) ; [Google 2025 : 1,09](https://www.datacenterdynamics.com/en/news/googles-electricity-use-grew-37-percent-in-2025-largest-annual-rise-to-date/) |
| Intensité réseau | 340 gCO2e/kWh (270–420) | [LBNL 2024](https://eta-publications.lbl.gov/sites/default/files/2024-12/us_data_center_energy_usage_report_lbnl-2001637.pdf) : 0,34 kg/kWh pour l'électricité des data centers US en 2023 ; [eGRID2023](https://www.epa.gov/egrid/summary-data) : Virginie 271, Ohio/Indiana 416, Oregon 288, Iowa 420, Oklahoma 397, Texas 334 |
| Fabrication | 40 gCO2e/kWh (20–80) | Google : 0,010 g de Scope 1+3 pour 0,24 Wh, soit 42 ; EcoLogits (H100, 3 ans) : 37–53 |
| WUE sur site | 0,5 L/kWh (0,12–1,15) | AWS 0,12 ; Google 1,15 |
| Eau de l'électricité | 4,5 L/kWh (1,5–5,1) | LBNL : 4,52 (évaporation des barrages incluse) |
| Recherche web | 0,3 Wh/requête (0,1–1) | [Google 2009](https://green.googleblog.com/2009/05/energy-and-internet_11.html), seul chiffre public |
| Entraînement (optionnel) | ×0,5 de l'inférence (0,05–1,3) | [Watershed/Bistline 2026](https://watershed.com/blog/research-ai-emissions) : 32–56 % du total dans une étude de cas |

Les écritures de cache 5 min et 1 h demandent le même calcul : on leur applique le même poids. Les tokens de réflexion sont comptés dans `output_tokens` et reçoivent donc e_out.

## Ce que fait l'outil

- **Données lues** : pour chaque réponse du modèle, le transcript local contient le modèle, les tokens d'entrée, d'écriture et de lecture de cache, de sortie (réflexion comprise), la vitesse (standard ou rapide) et le nombre de recherches web. Une réponse occupe plusieurs lignes (une par bloc de contenu) : l'outil les dédoublonne par `message.id` + `requestId`. Les sous-agents (`<session>/subagents/*.jsonl`) sont rattachés à leur session. Les messages `<synthetic>`, générés localement, sont ignorés.
- **Classes de modèles** : l'identifiant donne la classe (`haiku`, `sonnet`, `opus`, `fable` ; `mythos` → `fable`). Un modèle inconnu est compté comme Opus (choix prudent).
- **Valeur centrale** : le calcul ci-dessus avec les coefficients centraux.
- **Intervalle** : 4 000 tirages Monte-Carlo. Chaque coefficient suit une loi log-normale asymétrique dont `low`, `central` et `high` sont les quantiles 5 %, 50 % et 95 %. Les e_out des quatre classes partagent un même tirage, de même que leurs L_ref (une erreur sur Opus se retrouve probablement sur Sonnet). On affiche les quantiles 5 % et 95 % du résultat. La graine est fixe : un même historique donne toujours le même résultat.

## Comparaisons

Elles portent sur la valeur centrale.

| Équivalence | Valeur | Source |
|---|---|---|
| Voiture thermique moyenne | 142 gCO2e/km (fabrication incluse) | [impactCO2, ADEME 2025](https://impactco2.fr/outils/transport/voiturethermique) |
| Bouilloire, micro-ondes, four | 2 000, 1 000, 2 500 W | puissance nominale (ADEME pour le four, EDF pour la bouilloire) |
| Télé, ordinateur portable, ampoule LED | 100, 30, 8 W | estimations d'usage |
| Cycle de lave-linge | 0,7 kWh | étiquette énergie UE, programmes éco (estimation) |
| Recharge complète de smartphone | 18 Wh | batterie 13 à 19 Wh + pertes de charge (estimation) |
| Verre d'eau, bouteille, douche de 5 min | 0,25 L, 1,5 L, 60 L | 12 L/min avec un pommeau standard (ADEME : 35 L avec un pommeau économe) |

L'énergie est comparée à la durée de fonctionnement d'un appareil. On ne la convertit pas en CO2e avec le mix électrique français, bien moins carboné que celui des data centers américains : la comparaison serait trompeuse.

## Incertitudes principales

- **e_out** : facteur 3 à 5 de chaque côté. Les méthodes fondées sur la latence ([Jegham et al. v6](https://arxiv.org/abs/2505.09598) : 0,95 Wh pour 300 tokens de Claude 3.7 Sonnet) ou sur des hypothèses H100 FP16 avec un batch de 64 (EcoLogits : 2,6–5,0 mWh/token pour Opus) dépassent notre borne haute. Oviedo et al. estiment que ces approches surestiment l'énergie d'un facteur 4 à 20.
- **L_ref** : c'est la principale source d'écart en usage agentique. À 100k tokens de contexte, f vaut 1,7 avec L_ref = 150k, 3 avec 50k et 11 avec 10k.
- **Localisation** : en mode « global », l'inférence peut tourner hors des États-Unis ([doc](https://platform.claude.com/docs/en/manage-claude/data-residency)), dans des lieux non publiés.
- **Eau** : le chiffre de Google (0,26 mL par prompt) ne compte que l'eau consommée sur site. Ici, l'eau liée à la production d'électricité domine.

## Vérifications (coefficients centraux)

**(a) Prompt type Gemini** : Opus, 400 tokens d'entrée et 400 de sortie, L = 800.
f = 1 + 800/50 000 = 1,016
E_accel = 3,0e-4 × (400 + 0,25 × 400) × 1,016 = 3,0e-4 × 500 × 1,016 = **0,152 Wh** (Google : 0,14 Wh pour les accélérateurs)
E_site = 0,152 × 1,57 × 1,12 = **0,266 Wh**, contre **0,24 Wh** pour Google.
Avec les autres classes : Sonnet 0,12 Wh, Haiku 0,04 Wh, Fable 0,44 Wh. Google ne publie pas le nombre de tokens de son prompt médian ; on retrouve le bon ordre de grandeur.

**(b) Un appel Opus** : 100 000 tokens lus en cache, 2 000 écrits, 500 générés. L = 102 000.
f = 1 + 102 000/50 000 = 3,04
E_accel = 3,0e-4 × [(500 + 0,25 × 2 000) × 3,04 + 0,005 × 100 000] = 3,0e-4 × (3 040 + 500) = **1,06 Wh**
E_serveur = 1,06 × 1,57 = 1,67 Wh ; E_site = 1,67 × 1,12 = **1,87 Wh**
CO2e = 1,87e-3 × (340 + 40) = **0,71 g** ; eau = 1,67e-3 × 0,5 + 1,87e-3 × 4,5 = **9 mL**
Sans cache, Epoch estime environ 40 Wh pour 100k tokens d'entrée : le cache divise le coût par plus de 20.

**(c) Session Opus** : 11,1 M tokens lus en cache, 0,51 M écrits, 0,20 M générés. On suppose environ 110 appels avec un contexte moyen de 100k, d'où f = 3.
E_accel = 3,0e-4 × [(200 000 + 0,25 × 510 000) × 3 + 0,005 × 11 100 000]
       = 3,0e-4 × (982 500 + 55 500) = 3,0e-4 × 1 038 000 = **311 Wh**
E_serveur = 311 × 1,57 = 489 Wh ; E_site = 489 × 1,12 = **548 Wh**
CO2e = 0,548 × 340 + 0,548 × 40 = 186 + 22 = **208 g**, soit environ 1,5 km en voiture thermique (142 g/km, [impactCO2](https://impactco2.fr/outils/transport/voiturethermique)).
Eau = 0,489 × 0,5 + 0,548 × 4,5 = 0,24 + 2,47 = **2,7 L**

Comparaison avec d'autres méthodes : les coefficients de [Couch](https://www.simonpcouch.com/blog/2026-01-20-cc-impact/) donnent 1,07 kWh. Le facteur « entrée » mélangé de Watershed, qui ne distingue pas les lectures de cache, donne 3,9 kWh ; Watershed reconnaît d'ailleurs qu'il surestime les boucles agentiques. [Hausfather](https://skepticalscience.com/print.php?n=6600) obtient environ 0,6 kWh pour une session médiane d'environ 10 M de tokens.

**Garde-fou économique** : au tarif API, cette session coûte 8,77 $, soit 62 Wh par dollar (Couch : 75,5). DeepSeek loue ses GPU 2 $ l'heure et un GPU consomme environ 1 kW en service : 1 kWh correspond donc à environ 2 $ de calcul. Au-delà de quelques centaines de Wh par dollar, le calcul coûterait plus que le prix de vente. En faisant varier seulement e_out et L_ref, la fourchette va de 106 Wh à 9,6 kWh. Le haut de cette fourchette (environ 1 100 Wh/$) n'est donc pas réaliste : la borne haute crédible se situe vers 2 à 3 kWh.

## Non sourcé (estimations signalées)

- Données propres à Anthropic (énergie, matériel, sites, PUE).
- Architecture d'attention de Claude (L_ref calé sur DeepSeek).
- Énergie réelle du mode rapide.
- Part de l'inférence hors des États-Unis.
- Borne basse de l'eau liée à l'électricité.
- Puissance d'une ampoule LED, d'un portable, d'un lave-linge, d'un smartphone ; taille d'un verre d'eau.
- Différences entre générations d'une même classe : Opus 4.0 / 4.1 et Claude 3 Opus, facturés 3 à 4 fois plus cher qu'Opus 5.5, sont comptés comme Opus et probablement sous-estimés (la valeur haute d'Opus sert alors de cas de sensibilité).
- Les appels de compaction du contexte ne figurent pas dans les transcripts avec leurs tokens et ne sont pas comptés.
