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

Elles portent sur la valeur centrale et viennent du catalogue `comparisons.catalog` de [data/coefficients.json](data/coefficients.json). Chaque rapport en affiche quatre :

1. la voiture thermique, toujours en première ligne (c'est aussi la seule équivalence de la barre d'état) ;
2. une équivalence **énergie** (durée d'un appareil, cycle, recharge, km électrique) ;
3. une équivalence **eau** ;
4. une équivalence **CO2e** libre, tirée de la vie courante (alimentation, habillement, numérique, transport).

Hors voiture, les trois lignes viennent de thèmes différents. Une équivalence n'est retenue que si sa quantité est lisible : un nombre entre 0,5 et 100, ou une durée entre 3 min et 12 h (bornes réglables dans le catalogue, au besoin par entrée). Quand aucune candidate d'une ligne n'est lisible, on prend la plus proche de la plage, l'écart étant mesuré en rapport (en log) à la borne la plus proche : 150 l'emporte sur 0,1, car 1,5× au-dessus de 100 est plus près que 5× sous 0,5.

Parmi les candidates retenues, le choix est pseudo-aléatoire : le thème de la ligne libre est tiré d'abord, puis chaque équivalence. La graine est un hachage du périmètre du rapport (libellé de la période, jours de début et de fin, identifiants des sessions) : la même commande sur les mêmes données redonne le même rapport, une autre période ou d'autres sessions donnent une autre combinaison.

**Climat (CO2e)**

| Équivalence | `id` | Thème | Valeur | Source |
|---|---|---|---|---|
| 🚗 Km en voiture thermique moyenne (fil rouge, toujours en tête) | `car` | transport | 142 g CO2e/km | [impactCO2](https://impactco2.fr/outils/transport/voiturethermique) (ADEME 2025 : 111 g carburant + 31,7 g fabrication) |
| 🥩 Steak de bœuf (100 g) | `steak-boeuf` | alimentation | 2 700 g CO2e | Agribalyse 3.1 (ADEME) : steak haché de bœuf cru ≈ 27 kg CO2e/kg, portion de 100 g (estimation) |
| 🍽️ Repas avec du bœuf | `repas-boeuf` | alimentation | 7 260 g CO2e | [impactCO2](https://impactco2.fr/outils/alimentation) (ADEME, repas avec du bœuf : 7,26 kg CO2e) |
| 🍗 Repas avec du poulet | `repas-poulet` | alimentation | 1 580 g CO2e | [impactCO2](https://impactco2.fr/outils/alimentation) (ADEME, repas avec du poulet : 1,58 kg CO2e) |
| 🥗 Repas végétarien | `repas-vegetarien` | alimentation | 510 g CO2e | [impactCO2](https://impactco2.fr/outils/alimentation) (ADEME, repas végétarien : 0,51 kg CO2e) |
| 👕 T-shirt en coton (fabrication) | `tshirt-coton` | habillement | 5 400 g CO2e | [impactCO2](https://impactco2.fr/outils/habillement) : ordre de grandeur à recouper (estimation) |
| 👖 Jean (fabrication) | `jean` | habillement | 23 000 g CO2e | [impactCO2](https://impactco2.fr/outils/habillement) : ordre de grandeur à recouper (estimation) |
| 👟 Paire de baskets (fabrication) | `baskets` | habillement | 14 000 g CO2e | [impactCO2](https://impactco2.fr/outils/habillement) : ordre de grandeur à recouper (estimation) |
| 🎬 Heure de streaming vidéo | `streaming-video` | numerique | 32 g CO2e | [impactCO2](https://impactco2.fr/outils/usagenumerique) (11,5 kg pour 364 h par an ; 26 à 116 g/h selon l'écran, étude ADEME-Arcep-Arcom 2024) |
| 📱 Smartphone (fabrication) | `fabrication-smartphone` | numerique | 40 000 g CO2e | [impactCO2](https://impactco2.fr/outils/numerique) : 30 à 85 kg CO2e selon le modèle, 40 kg retenus (estimation) |
| 🚄 Km en TGV, par passager | `tgv` | transport | 2,93 g CO2e/km | [impactCO2](https://impactco2.fr/outils/transport/tgv) (Base Empreinte ADEME : 0,63 g construction + 2,3 g traction par passager-km) |
| 🚌 Km en bus thermique, par passager | `bus` | transport | 113 g CO2e/km | [impactCO2](https://impactco2.fr/outils/transport/busthermique) : par passager-km, ordre de grandeur à recouper (estimation) |
| ✈️ Km en avion court-courrier, par passager | `avion-court-courrier` | transport | 259 g CO2e/km | [impactCO2](https://impactco2.fr/outils/transport/avion-courtcourrier) : par passager-km, traînées incluses, ordre de grandeur à recouper (estimation) |

**Énergie**

| Équivalence | `id` | Thème | Valeur | Source |
|---|---|---|---|---|
| 🫖 Bouilloire (durée) | `bouilloire` | maison | 2 000 W | puissance nominale 2 000 W (EDF, fournisseurs-electricite.com) |
| 🍲 Micro-ondes (durée) | `micro-ondes` | maison | 1 000 W | puissance nominale 1 000 W (fournisseurs-electricite.com) |
| 🔥 Four électrique (durée) | `four` | maison | 2 500 W | puissance nominale 2 500 W (ADEME, Engie) |
| 💨 Sèche-cheveux (durée) | `seche-cheveux` | maison | 1 800 W | puissance nominale 800 à 2 000 W (kelwatt.fr, fournisseurs-electricite.com) |
| 🌡️ Radiateur électrique (durée) | `radiateur` | maison | 1 500 W | 1 500 W, radiateur d'une pièce de 15 m² environ (estimation) |
| 📺 Télé (durée) | `television` | maison | 100 W | ADEME, guide Électricité (152 kWh/an pour la télé principale) ; 100 W en marche (estimation) |
| 💻 Ordinateur portable (durée) | `ordinateur-portable` | maison | 30 W | 30 W en usage courant (estimation) |
| 💡 Ampoule LED (durée) | `ampoule-led` | maison | 8 W | LED de 806 lm, équivalent 60 W à incandescence (estimation) |
| 🧺 Cycle de lave-linge | `lave-linge` | maison | 700 Wh | étiquette énergie UE, programmes éco 40-60 (estimation) |
| 🫧 Cycle de lave-vaisselle | `lave-vaisselle` | maison | 900 Wh | étiquette énergie UE, programme éco, 0,7 à 1 kWh (estimation) |
| 🔋 Recharge complète de smartphone | `recharge-smartphone` | maison | 18 Wh | batterie 13 à 19 Wh + ~15 % de pertes de charge (estimation) |
| 🚲 Km en vélo électrique | `velo-electrique` | transport | 10 Wh/km | batterie de 400 à 500 Wh pour 40 à 60 km d'assistance, pertes de charge incluses (estimation) |
| 🔌 Recharge complète de voiture électrique | `recharge-voiture-electrique` | transport | 60 000 Wh | batterie de 50 à 60 kWh + ~10 % de pertes de recharge (estimation) |
| 🚙 Km en voiture électrique | `voiture-electrique` | transport | 170 Wh/km | 15 à 17 kWh/100 km au compteur + pertes de recharge (estimation) |

**Eau**

| Équivalence | `id` | Thème | Valeur | Source |
|---|---|---|---|---|
| 🥄 Cuillère à soupe d'eau | `cuillere-eau` | eau | 0,015 L | cuillère à soupe de 15 mL (convention) |
| 🥛 Verre d'eau | `verre-eau` | eau | 0,25 L | verre courant de 20 à 25 cL (convention) |
| 🧴 Bouteille d'eau | `bouteille-eau` | eau | 1,5 L | contenance de la bouteille (définition) |
| 🪣 Seau d'eau | `seau-eau` | eau | 10 L | contenance du seau (définition) |
| 🚽 Chasse d'eau | `chasse-eau` | eau | 6 L | chasse d'eau standard de 6 L, 3 L en petit volume (estimation) |
| 🚿 Douche de 5 min | `douche` | eau | 60 L | pommeau standard 12 L/min × 5 min (ADEME : 35 L avec pommeau économe) |
| 🛁 Bain | `bain` | eau | 150 L | [ADEME](https://agirpourlatransition.ademe.fr/particuliers/maison/astuces-reduire-facture-deau-denergie) : 150 à 200 L par bain, valeur basse retenue (estimation) |


On compare l'énergie à une énergie et le CO2e à un CO2e. L'énergie n'est jamais convertie en CO2e avec le mix électrique français, bien moins carboné que celui des data centers américains : la comparaison serait trompeuse. Les aliments et les vêtements servent d'équivalence CO2e uniquement : leur « eau virtuelle » (pluie et irrigation comprises) ne se compare pas à l'eau consommée pour refroidir les serveurs et produire leur électricité.

Les valeurs marquées « estimation » n'ont pas pu être recoupées avec une source primaire ; elles sont signalées comme telles dans le catalogue (`"estimate": true`).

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
- Équivalences marquées « estimation » dans le tableau Comparaisons (puissance ou consommation de certains appareils, recharges, vêtements, steak, bus, avion) ; taille d'un verre d'eau.
- Différences entre générations d'une même classe : Opus 4.0 / 4.1 et Claude 3 Opus, facturés 3 à 4 fois plus cher qu'Opus 5.5, sont comptés comme Opus et probablement sous-estimés (la valeur haute d'Opus sert alors de cas de sensibilité).
- Les appels de compaction du contexte ne figurent pas dans les transcripts avec leurs tokens et ne sont pas comptés.
