/** Fiscalité belge : fonctions pures. Tous les taux et seuils viennent de `law`. */
import type { Cents, Company, CustomerKind, IsoDate, LawConfig, Rate, VatTreatment } from "../types/game";
import { addMonths, isMonthEnd, isQuarterEnd } from "./calendar";
import { applyRate, progressiveAmount, sumCents, toCents } from "./money";

const QUARTERS_PER_YEAR = 4;

// ---------------------------------------------------------------------------
// TVA
// ---------------------------------------------------------------------------

export interface VatContext {
  readonly vatRegime: Company["vatRegime"];
  readonly customerKind: CustomerKind;
  readonly isCustomerVatRegistered: boolean;
  /** Code ISO du pays du client, dans l'UE. */
  readonly customerCountryCode: string;
  readonly isImmovableWork: boolean;
  /** Vrai pour une rénovation. Le nettoyage est immobilier, mais n'a jamais droit au taux de 6 %. */
  readonly isRenovationWork: boolean;
  /** null si le bâtiment n'est pas un logement privé. */
  readonly dwellingAgeYears: number | null;
  /** Ventes B2C de l'année vers d'autres pays de l'UE. */
  readonly annualEuConsumerSales: Cents;
}

export function determineVatTreatment(context: VatContext, law: LawConfig): VatTreatment {
  if (context.vatRegime === "franchise") return "franchise";

  const isAbroad = context.customerCountryCode !== law.meta.country;
  if (isAbroad && !context.isImmovableWork) {
    if (context.isCustomerVatRegistered) return "intra_eu_reverse_charge";
    return context.annualEuConsumerSales > toCents(law.vat.ossThreshold.value) ? "oss" : "standard_21";
  }
  if (context.isImmovableWork && context.isCustomerVatRegistered) return "reverse_charge";

  const isOldDwelling =
    context.dwellingAgeYears !== null && context.dwellingAgeYears >= law.vat.renovationMinDwellingAgeYears.value;
  const isFinalConsumer = context.customerKind === "private" && !context.isCustomerVatRegistered;
  return context.isRenovationWork && isOldDwelling && isFinalConsumer ? "renovation_6" : "standard_21";
}

export function vatRate(treatment: VatTreatment, law: LawConfig): Rate {
  switch (treatment) {
    case "standard_21":
      return law.vat.standardRate.value;
    case "renovation_6":
      return law.vat.reducedRenovationRate.value;
    case "oss":
      return law.vat.ossAverageRate.value;
    case "reverse_charge":
    case "intra_eu_reverse_charge":
      return law.vat.reverseChargeRate.value;
    case "franchise":
      return 0;
  }
}

export const vatOn = (netAmount: Cents, treatment: VatTreatment, law: LawConfig): Cents =>
  applyRate(netAmount, vatRate(treatment, law));

export interface VatReturn {
  /** Positif : à payer au fisc. */
  readonly amountDue: Cents;
  /** Crédit reporté sur la période suivante. */
  readonly creditCarriedForward: Cents;
  readonly dueOn: IsoDate;
}

/** Déclaration de la période qui se termine à `periodEnd`. */
export function computeVatReturn(
  outputVat: Cents,
  deductibleVat: Cents,
  regime: "monthly" | "quarterly",
  periodEnd: IsoDate,
  law: LawConfig,
): VatReturn {
  const balance = outputVat - deductibleVat;
  const dueDay = regime === "monthly" ? law.vat.monthlyDueDay.value : law.vat.quarterlyDueDay.value;
  return {
    amountDue: Math.max(0, balance),
    creditCarriedForward: Math.max(0, -balance),
    dueOn: addMonths(periodEnd, 1, dueDay),
  };
}

export const isVatPeriodEnd = (regime: Company["vatRegime"], date: IsoDate): boolean =>
  (regime === "monthly" && isMonthEnd(date)) || (regime === "quarterly" && isQuarterEnd(date));

/** Régime imposé par le chiffre d'affaires annuel ; un dépassement ne se fait que vers le haut. */
export function vatRegimeAfter(current: Company["vatRegime"], turnover: Cents, law: LawConfig): Company["vatRegime"] {
  if (turnover > toCents(law.vat.quarterlyTurnoverCeiling.value)) return "monthly";
  if (current === "franchise" && turnover > toCents(law.vat.franchiseThreshold.value)) return "quarterly";
  return current;
}

// ---------------------------------------------------------------------------
// Peppol
// ---------------------------------------------------------------------------

export function peppolMonthlyCharge(
  on: IsoDate,
  regime: Company["vatRegime"],
  law: LawConfig,
): { readonly net: Cents; readonly vat: Cents; readonly deductibleVat: Cents } {
  if (on < law.invoicing.peppolMandatorySince.value) return { net: 0, vat: 0, deductibleVat: 0 };
  const net = toCents(law.invoicing.peppolMonthlyCost.value);
  const vat = vatOn(net, "standard_21", law);
  return { net, vat, deductibleVat: regime === "franchise" ? 0 : vat };
}

// ---------------------------------------------------------------------------
// Impôt des sociétés
// ---------------------------------------------------------------------------

export interface CorporateTaxInput {
  readonly taxableProfit: Cents;
  /** Rémunération annuelle brute du dirigeant le mieux payé. */
  readonly directorRemuneration: Cents;
  /** 1 = premier exercice. */
  readonly fiscalYearNumber: number;
  /** Versements anticipés, dans l'ordre VA1 à VA4. */
  readonly prepayments: readonly Cents[];
}

export interface CorporateTax {
  readonly isReducedRateApplied: boolean;
  readonly tax: Cents;
  readonly surcharge: Cents;
  readonly total: Cents;
  /** Total moins versements anticipés ; négatif = remboursement. */
  readonly balanceDue: Cents;
}

export function hasReducedCorporateRate(
  input: Pick<CorporateTaxInput, "taxableProfit" | "directorRemuneration" | "fiscalYearNumber">,
  law: LawConfig,
): boolean {
  const { minDirectorRemuneration, remunerationExemptYears } = law.corporateTax;
  if (input.fiscalYearNumber <= remunerationExemptYears.value) return true;
  return input.directorRemuneration >= Math.min(toCents(minDirectorRemuneration.value), input.taxableProfit);
}

export function computeCorporateTax(input: CorporateTaxInput, law: LawConfig): CorporateTax {
  const rules = law.corporateTax;
  const profit = Math.max(0, input.taxableProfit);
  const isReducedRateApplied = hasReducedCorporateRate(input, law);
  const reducedPart = isReducedRateApplied ? Math.min(profit, toCents(rules.smeReducedCeiling.value)) : 0;
  const tax =
    applyRate(reducedPart, rules.smeReducedRate.value) + applyRate(profit - reducedPart, rules.standardRate.value);
  const surcharge = prepaymentSurcharge(tax, input.prepayments, input.fiscalYearNumber, law);
  const total = tax + surcharge;
  return { isReducedRateApplied, tax, surcharge, total, balanceDue: total - sumCents(input.prepayments) };
}

/** Majoration pour versements anticipés insuffisants : payer tôt la réduit davantage. */
export function prepaymentSurcharge(
  tax: Cents,
  prepayments: readonly Cents[],
  fiscalYearNumber: number,
  law: LawConfig,
): Cents {
  const { prepaymentSurchargeRate, prepaymentCredits, prepaymentExemptYears } = law.corporateTax;
  if (fiscalYearNumber <= prepaymentExemptYears.value) return 0;
  const credits = sumCents(
    prepaymentCredits.value.map(({ rate }, index) => applyRate(prepayments[index] ?? 0, rate)),
  );
  return Math.max(0, applyRate(tax, prepaymentSurchargeRate.value) - credits);
}

/** Période (0 à 3) d'un versement anticipé fait à cette date ; null après la dernière échéance. */
export function prepaymentPeriod(on: IsoDate, law: LawConfig): number | null {
  const index = law.corporateTax.prepaymentCredits.value.findIndex(({ dueOn }) => on.slice(5) <= dueOn);
  return index === -1 ? null : index;
}

// ---------------------------------------------------------------------------
// Indépendant : IPP et cotisations sociales
// ---------------------------------------------------------------------------

/** IPP estimé sur un revenu professionnel net de frais et de cotisations sociales. */
export function computePersonalIncomeTax(taxableIncome: Cents, law: LawConfig): Cents {
  const { brackets, basicAllowance, averageMunicipalSurcharge } = law.personalIncomeTax;
  const allowance = progressiveAmount(toCents(basicAllowance.value), brackets.value);
  const federal = Math.max(0, progressiveAmount(Math.max(0, taxableIncome), brackets.value) - allowance);
  return applyRate(federal, 1 + averageMunicipalSurcharge.value);
}

/**
 * Cotisation d'un trimestre, frais de caisse compris. `annualIncome` est le revenu de référence ;
 * null au démarrage (minimum légal). `quarterNumber` vaut 1 pour le premier trimestre d'activité.
 */
export function quarterlySelfEmployedContribution(
  annualIncome: Cents | null,
  quarterNumber: number,
  law: LawConfig,
): Cents {
  const rules = law.selfEmployedContributions;
  const minimum =
    quarterNumber <= rules.starterQuarters.value ? rules.starterMinimumAnnualIncome : rules.minimumAnnualIncome;
  const base = Math.max(annualIncome ?? 0, toCents(minimum.value));
  const annual = progressiveAmount(base, rules.brackets.value);
  return Math.round((annual / QUARTERS_PER_YEAR) * (1 + rules.managementFeeRate.value));
}

/** Solde réclamé (positif) ou remboursé (négatif) quand le revenu réel de l'année est connu. */
export function selfEmployedRegularisation(
  actualAnnualIncome: Cents,
  provisionalPaid: Cents,
  quarterNumbers: readonly number[],
  law: LawConfig,
): Cents {
  const definitive = sumCents(
    quarterNumbers.map((quarter) => quarterlySelfEmployedContribution(actualAnnualIncome, quarter, law)),
  );
  return definitive - provisionalPaid;
}

// ---------------------------------------------------------------------------
// Dividendes (SRL)
// ---------------------------------------------------------------------------

export interface DividendTestInput {
  readonly amount: Cents;
  readonly netAssets: Cents;
  /** Capitaux propres rendus indisponibles par la loi ou les statuts. */
  readonly unavailableEquity: Cents;
  readonly liquidAssets: Cents;
  /** Sur la durée du test (law.dividends.liquidityTestMonths). */
  readonly expectedInflows: Cents;
  /** Dettes exigibles sur la même durée. */
  readonly debtsFallingDue: Cents;
}

export interface DividendTest {
  readonly isNetAssetTestPassed: boolean;
  readonly isLiquidityTestPassed: boolean;
  readonly isAllowed: boolean;
  readonly maximumDistribution: Cents;
}

export function testDividend(input: DividendTestInput, law: LawConfig): DividendTest {
  const netAssetRoom = Math.max(0, input.netAssets - Math.max(0, input.unavailableEquity));
  const liquidityRoom = Math.max(0, input.liquidAssets + input.expectedInflows - input.debtsFallingDue);
  const isNetAssetTestPassed = input.amount <= netAssetRoom;
  const isLiquidityTestPassed = input.amount <= liquidityRoom;
  const isRequired = law.dividends.requiresNetAssetAndLiquidityTests.value;
  return {
    isNetAssetTestPassed,
    isLiquidityTestPassed,
    isAllowed: !isRequired || (isNetAssetTestPassed && isLiquidityTestPassed),
    maximumDistribution: Math.min(netAssetRoom, liquidityRoom),
  };
}

export const dividendWithholdingTax = (gross: Cents, isVvprBisEligible: boolean, law: LawConfig): Cents =>
  applyRate(gross, isVvprBisEligible ? law.dividends.vvprBisRate.value : law.dividends.withholdingRate.value);

// ---------------------------------------------------------------------------
// Retenue article 30bis
// ---------------------------------------------------------------------------

/** Dettes connues du sous-traitant ; 0 = aucune. */
export interface SubcontractorDebts {
  readonly onss: Cents;
  readonly tax: Cents;
  readonly selfEmployed: Cents;
}

export interface SubcontractorPayment {
  readonly onssWithheld: Cents;
  readonly taxWithheld: Cents;
  readonly selfEmployedWithheld: Cents;
  readonly totalWithheld: Cents;
  readonly paidToSubcontractor: Cents;
}

/** Retenues calculées sur le montant HTVA, limitées à chaque dette et au plafond cumulé. */
export function subcontractorPayment(
  netAmount: Cents,
  vatAmount: Cents,
  debts: SubcontractorDebts,
  law: LawConfig,
): SubcontractorPayment {
  const rules = law.compliance;
  let room = applyRate(netAmount, rules.subcontractorMaxWithholding.value);
  const withhold = (debt: Cents, rate: Rate): Cents => {
    const amount = Math.min(debt, applyRate(netAmount, rate), room);
    room -= amount;
    return amount;
  };
  const onssWithheld = withhold(debts.onss, rules.subcontractorOnssWithholding.value);
  const taxWithheld = withhold(debts.tax, rules.subcontractorTaxWithholding.value);
  const selfEmployedWithheld = withhold(debts.selfEmployed, rules.subcontractorSelfEmployedWithholding.value);
  const totalWithheld = onssWithheld + taxWithheld + selfEmployedWithheld;
  return {
    onssWithheld,
    taxWithheld,
    selfEmployedWithheld,
    totalWithheld,
    paidToSubcontractor: netAmount + vatAmount - totalWithheld,
  };
}
