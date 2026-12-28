# Taux à vérifier

Tous les paramètres légaux sont dans `src/data/laws/belgium.json`, et nulle part ailleurs. Cette page liste ceux qui
ne sont pas confirmés par une source officielle. Un test échoue si la liste ne correspond plus au fichier.

Pour corriger une valeur : changer `value`, passer `status` à `confirmed`, noter la source dans `note`, puis retirer la
ligne ici.

## À contrôler en premier

| Paramètre | Valeur | Unité | Note |
|---|---|---|---|
| `lateCharges.vatInterestRate` | 0.08 | rate | Intérêt annuel sur la TVA payée en retard. 8 % depuis 2023, révisable chaque année ; taux 2027 non trouvé. |
| `lateCharges.taxInterestRate` | 0.04 | rate | Intérêt annuel sur les impôts et le précompte en retard, selon le SPF Finances ; taux 2027 non trouvé. |
| `lateCharges.onssInterestRate` | 0.07 | rate | Intérêt annuel sur les cotisations ONSS en retard (source : UCM). |
| `dismissal.resignationNoticeWeeks` | voir le fichier | weeks | Préavis donné par le travailleur. Extrêmes confirmés : 1 semaine les 6 premiers mois (contrats dès le 01/08/2026) et 13 semaines au plus. Paliers intermédiaires non recoupés. |
| `insolvency.reorganisationCost` | 2500 | EUR | Avocat, comptable et frais de greffe pour ouvrir une PRJ. |
| `insolvency.founderLiabilityShare` | 0.5 | rate | Part des dettes mise à charge des fondateurs. En droit : proportion fixée par le juge. |

## Autres valeurs à vérifier (`to_verify`)

| Paramètre | Valeur | Unité | Note |
|---|---|---|---|
| `vat.franchiseThreshold` | 25000 | EUR/year | Régime de franchise des petites entreprises : pas de TVA facturée ni déduite. |
| `vat.monthlyDueDay` | 20 | dayOfMonth | Dépôt et paiement mensuels : le 20 du mois suivant la période. |
| `vat.ossThreshold` | 10000 | EUR/year | Ventes B2C vers d'autres pays UE : au-delà, TVA du pays du client via OSS. |
| `vat.underchargedVatPenaltyRate` | 0.1 | rate | Amende proportionnelle de base quand trop peu de TVA a été facturée. Barème réel progressif selon la récidive. |
| `invoicing.lateInterestRate` | 0.105 | rate/year | Taux BCE + 8 points, revu chaque semestre au Moniteur belge. 10,5 % pour 2026 ; premier semestre 2027 non publié à la date de contrôle. |
| `invoicing.peppolFineTiers` | [1500, 3000, 5000] | EUR | 1re, 2e et 3e infraction ou suivantes. Palier intermédiaire non retrouvé dans les sources consultées. |
| `corporateTax.minDirectorRemuneration` | 50000 | EUR/year | 45 000 avant la réforme de 2026. Sources divergentes pour l'EI 2027 : 50 000 ou 51 000 après indexation. À défaut, rémunération au moins égale au bénéfice imposable. |
| `corporateTax.prepaymentCredits` | voir le fichier | MM-DD + rate | VA1 à VA4 : réduction de majoration. Échéance reportée au jour ouvrable suivant. Taux d'une seule source. |
| `personalIncomeTax.selfEmployedPrepaymentSurcharge` | false | boolean | Majoration supprimée pour les bénéfices et profits des indépendants dès les revenus 2026 ; maintenue pour les rémunérations de dirigeants. |
| `withholdingTax.rates` | [0.2675, 0.428, 0.4815, 0.535] | rate | Taux par tranche, dans l'ordre de personalIncomeTax.brackets. Approximation de la formule-clé. |
| `withholdingTax.professionalExpenseRate` | 0.3 | rate | Frais professionnels forfaitaires des salariés. |
| `withholdingTax.professionalExpenseCeiling` | 6070 | EUR/year | Plafond annuel des frais forfaitaires. Sources divergentes : 5 930 ou 6 070. |
| `withholdingTax.monthlyDueDay` | 15 | dayOfMonth | Versement au plus tard le 15 du mois suivant. Régime trimestriel possible pour petits redevables. |
| `withholdingTax.directorExpenseRate` | 0.03 | rate | Frais forfaitaires des dirigeants d'entreprise. Plafond non modélisé. |
| `selfEmployedContributions.latePenaltyRate` | 0.03 | rate/quarter | Majoration par trimestre de retard. Une majoration annuelle de 7 % peut s'ajouter. |
| `employerContributions.quarterlyWageCeiling` | 86700 | EUR/quarter | Plafond de salaire trimestriel soumis aux cotisations patronales. |
| `employerContributions.dueDayAfterQuarter` | 31 | dayOfMonth | Solde trimestriel : dernier jour du mois suivant le trimestre (31 ramené à la fin des mois courts). Provisions mensuelles non modélisées. |
| `employerContributions.blueCollarHolidayAnnualDue` | "04-30" | MM-DD | Échéance de l'avis de débit annuel des vacances ouvriers, l'année suivante. |
| `holidays.whiteCollarDoublePayContributionShare` | 0.85 | rate | Part du brut mensuel soumise à 13,07 % dans le double pécule (85 points sur 92). Lecture à confirmer : une source parle de 85 % du pécule. |
| `sickPay.longSicknessContributionRate` | 0.3 | rate | Cotisation de solidarité sur l'indemnité après le premier mois, grandes entreprises seulement. |
| `sickPay.longSicknessMinHeadcount` | 50 | employees | Effectif à partir duquel cette cotisation s'applique. |
| `dismissal.noticeWeeks` | voir le fichier | weeks | Préavis donné par l'employeur, contrats débutant après le 01/08/2026 : 1 semaine pendant les 6 premiers mois. Barème intermédiaire non recoupé. |
| `compliance.dimonaSolidarityContribution` | 3674.09 | EUR/employee | Cotisation ONSS minimale pour travailleur non déclaré, 2026. |
| `compliance.presenceFineMin` | 800 | EUR | Présences de chantier non enregistrées : sanction de niveau 3, amende administrative minimale. |
| `compliance.presenceFineMax` | 8000 | EUR | Même infraction, amende administrative maximale. Check-in et check-out obligatoires dès le 01/04/2027. |
| `dividends.vvprBisFromFiscalYear` | 3 | fiscalYear | Le jeu applique le taux réduit dès que l'exercice clôturé distribué est au moins le 3e. À confirmer selon la date des apports. |
| `kilometreCharge.euro6RatesPerKm` | voir le fichier | EUR/km | Tarifs mi-2026, une seule source. Bruxelles au-dessus de 12 t : valeur flamande reprise faute de donnée. |
| `kilometreCharge.regionsWithVat` | ["wallonia"] | region | En Wallonie, la redevance est soumise à la TVA ; à Bruxelles et en Flandre, c'est une taxe sans TVA. |
| `incorporation.vatActivationCost` | 77.5 | EUR | Activation TVA par un guichet ; gratuit si vous le faites vous-même. |
| `insolvency.reorganisationInitialMonths` | 4 | months | PRJ : durée initiale maximale du sursis. |
| `insolvency.reorganisationMaxMonths` | 12 | months | PRJ : durée totale maximale avec prolongations. |
| `insolvency.paymentDefaultDaysBeforeWarning` | 30 | days | L'aveu de faillite doit être fait dans le mois de la cessation de paiements : le jeu demande une décision à ce moment. |
| `temporaryUnemployment.weatherEmployerDailySupplement` | 5.41 | EUR/day | Supplément employeur par jour de chômage temporaire (5,41 depuis le 01/09/2026 selon une source, 5,31 avant). Règles propres à la CP 124 : une partie des heures perdues reste à charge de l'employeur, non modélisé. |
| `transport.extraVehicleCapacity` | 5000 | EUR/vehicle | Capacité à prouver pour chaque véhicule supplémentaire. |
| `cleaning.nightPremiumPerHour` | 3.049 | EUR/hour | CP 121, travail entre 22 h et 6 h. 2,983 en 2025 ; montant 2026 lu dans un barème dont les libellés étaient peu lisibles. |
| `cleaning.saturdayPremiumRate` | 0.25 | rate | CP 121 : sursalaire du samedi selon les barèmes ACCG 2026. Conditions exactes non relues. |
| `cleaning.sundayPremiumRate` | 1 | rate | CP 121 : 100 % les dimanches et jours fériés selon les barèmes ACCG 2026. Conditions exactes non relues. |
| `cleaning.ecoVoucherYearlyMaximum` | 250 | EUR/year | Maximum exonéré par an, à temps plein. Avenir des éco-chèques en discussion. |
| `cleaning.workwearWeeklyAllowance` | 2.466 | EUR/week | CP 121, catégorie 1A, entretien des vêtements de travail au 01/01/2026. Due si l'employeur ne les lave pas. |
| `cleaning.carAllowancePerKm` | 0.1929 | EUR/km | CP 121 : indemnité de mobilité avec sa propre voiture (brochure ACCG 2025-2026). |
| `cleaning.bicycleAllowancePerKm` | 0.36 | EUR/km | CP 121 : indemnité vélo, aussi entre chantiers (brochure ACCG 2025-2026). |
| `cleaning.minimumShiftHours` | 3 | hours | Loi du 16/03/1971, art. 21 : 3 h par prestation. L'arrêté royal du 18/06/1990 permet des dérogations dans le nettoyage de locaux professionnels ; le jeu garde 3 h. |
| `cleaning.takeoverMinimumSeniorityMonths` | 6 | months | CCT de reprise du 12/05/2003, modifiée en 2023 : ancienneté exigée sur le chantier, texte exact non relu. |
| `partTime.scheduleNoticeBusinessDays` | 7 | businessDays | Délai pour annoncer un horaire variable. Une CCT peut le réduire ; réforme en cours. |
| `partTime.extraHoursMonthlyCredit` | 12 | hours/month | Heures complémentaires par mois civil sans sursalaire, horaire fixe (Securex). |
| `partTime.extraHoursPremiumRate` | 0.5 | rate | Sursalaire au-delà du crédit, en semaine. |
| `publicProcurement.paymentTermDays` | 30 | days | Délai de traitement d'une facture par un pouvoir adjudicateur. |
| `publicProcurement.longPaymentTermDays` | 60 | days | Vérification et paiement cumulés, cas le plus long du jeu. |

## Estimations de jeu (`game_estimate`)

La loi ne fixe pas ces montants : ils servent à la simulation.

| Paramètre | Valeur | Unité | Note |
|---|---|---|---|
| `vat.ossAverageRate` | 0.21 | rate | Taux unique de jeu pour les ventes OSS. En droit : taux du pays du client. |
| `invoicing.peppolMonthlyCost` | 15 | EUR/month | Abonnement logiciel. Des offres gratuites existent. |
| `corporateTax.assessmentDue` | "12-31" | MM-DD | Paiement du solde de l'impôt (ISoc ou IPP) l'année suivante. En droit : 2 mois après l'avertissement-extrait de rôle, de date variable. |
| `personalIncomeTax.averageMunicipalSurcharge` | 0.07 | rate | Additionnels communaux : moyenne de jeu, chaque commune fixe son taux. |
| `selfEmployedContributions.managementFeeRate` | 0.0405 | rate | Frais de gestion : environ 3 à 4 % selon la caisse. |
| `holidays.whiteCollarDoublePayMonth` | 5 | month | Versement habituel en mai ou juin. |
| `wageIndexation.defaultAnnualRate` | 0.02 | rate/year | Inflation de jeu par défaut. CP 200 : environ 4,3 à 4,4 % prévus en janvier 2027 selon les secrétariats sociaux. |
| `compliance.onssInspectionMonthlyProbability` | 0.01 | rate/month | Probabilité mensuelle d'un contrôle ONSS. |
| `compliance.taxInspectionMonthlyProbability` | 0.012 | rate | Probabilité mensuelle d'un contrôle TVA. |
| `compliance.environmentFineMin` | 500 | EUR | Déchets, produits interdits ou amiante. Les amendes réelles varient selon la région et la gravité. Minimum du jeu. |
| `compliance.environmentFineMax` | 5000 | EUR | Déchets, produits interdits ou amiante. Les amendes réelles varient selon la région et la gravité. Maximum du jeu. |
| `compliance.overloadFineMin` | 300 | EUR | Véhicule surchargé. Le montant réel dépend du dépassement constaté. Minimum du jeu. |
| `compliance.overloadFineMax` | 3000 | EUR | Véhicule surchargé. Le montant réel dépend du dépassement constaté. Maximum du jeu. |
| `compliance.privacyFineMin` | 1000 | EUR | RGPD, petite entreprise. Les plafonds légaux sont bien plus élevés ; l'autorité fixe le montant. Minimum du jeu. |
| `compliance.privacyFineMax` | 10000 | EUR | RGPD, petite entreprise. Les plafonds légaux sont bien plus élevés ; l'autorité fixe le montant. Maximum du jeu. |
| `incorporation.srlTotalCost` | 2600 | EUR | Notaire, publication, plan financier. Sources : environ 1 600 à 3 700 EUR hors apports. |
| `insolvency.paymentDefaultDaysBeforeBankruptcy` | 60 | days | Durée de défaut de paiement avant citation en faillite dans le jeu. En droit : cessation persistante des paiements et crédit ébranlé. |
| `transport.tachographFineMin` | 300 | EUR | Le barème réel dépend des heures dépassées (AR du 08/12/2024, annexe non consultée). |
| `transport.tachographFineMax` | 3000 | EUR | Plusieurs infractions constatées lors du même contrôle. |
| `lateCharges.onssPlanMaxMonths` | 24 | months | Plan amiable ONSS : durée maximale non trouvée dans les sources consultées. |
| `cleaning.extremePremiumRate` | 0.1 | rate | Supplément pour travaux pénibles ou insalubres. La CCT prévoit des primes par type de travail, non recoupées. |
| `cleaning.scheduleFineMin` | 200 | EUR | Horaires ou pointages irréguliers constatés lors d'un contrôle. Minimum du jeu. |
| `cleaning.scheduleFineMax` | 2000 | EUR | Même infraction, maximum du jeu. Les amendes réelles se multiplient par travailleur. |
