import { describe, expect, it } from "vitest";
import { belgianLaw as law } from "../data/laws";
import {
  computeCorporateTax,
  computePersonalIncomeTax,
  computeVatReturn,
  determineVatTreatment,
  dividendWithholdingTax,
  peppolMonthlyCharge,
  prepaymentPeriod,
  quarterlySelfEmployedContribution,
  selfEmployedRegularisation,
  subcontractorPayment,
  testDividend,
  vatOn,
  vatRegimeAfter,
  type VatContext,
} from "./belgianTax";
import { sumCents } from "./money";

const eur = (euros: number): number => Math.round(euros * 100);

describe("TVA", () => {
  const renovation: VatContext = {
    vatRegime: "quarterly",
    customerKind: "private",
    isCustomerVatRegistered: false,
    customerCountryCode: "BE",
    isImmovableWork: true,
    isRenovationWork: true,
    dwellingAgeYears: 15,
    annualEuConsumerSales: 0,
  };
  const treatment = (changes: Partial<VatContext>) => determineVatTreatment({ ...renovation, ...changes }, law);

  it("choisit le bon régime", () => {
    expect(treatment({})).toBe("renovation_6");
    expect(treatment({ dwellingAgeYears: 9 })).toBe("standard_21");
    expect(treatment({ dwellingAgeYears: null })).toBe("standard_21");
    expect(treatment({ isRenovationWork: false })).toBe("standard_21"); // nettoyage d'un logement ancien
    expect(treatment({ customerKind: "business", isCustomerVatRegistered: true })).toBe("reverse_charge");
    expect(treatment({ vatRegime: "franchise" })).toBe("franchise");
  });

  it("gère les services numériques dans l'UE", () => {
    const saas = { isImmovableWork: false, isRenovationWork: false, customerCountryCode: "FR" };
    expect(treatment({ ...saas, isCustomerVatRegistered: true })).toBe("intra_eu_reverse_charge");
    expect(treatment({ ...saas, annualEuConsumerSales: eur(10_000) })).toBe("standard_21");
    expect(treatment({ ...saas, annualEuConsumerSales: eur(10_001) })).toBe("oss");
  });

  it("établit une déclaration trimestrielle avec autoliquidation", () => {
    const outputVat = sumCents([
      vatOn(eur(10_000), "standard_21", law),
      vatOn(eur(5_000), "renovation_6", law),
      vatOn(eur(20_000), "reverse_charge", law),
    ]);
    expect(outputVat).toBe(eur(2_400));
    expect(computeVatReturn(outputVat, eur(900), "quarterly", "2027-03-31", law)).toEqual({
      amountDue: eur(1_500),
      creditCarriedForward: 0,
      dueOn: "2027-04-25",
    });
    expect(computeVatReturn(eur(100), eur(900), "monthly", "2027-03-31", law)).toEqual({
      amountDue: 0,
      creditCarriedForward: eur(800),
      dueOn: "2027-04-20",
    });
  });

  it("change de régime quand les seuils sont dépassés", () => {
    expect(vatRegimeAfter("franchise", eur(25_000), law)).toBe("franchise");
    expect(vatRegimeAfter("franchise", eur(25_001), law)).toBe("quarterly");
    expect(vatRegimeAfter("quarterly", eur(2_500_001), law)).toBe("monthly");
  });

  it("facture Peppol depuis 2026, sans TVA récupérable en franchise", () => {
    expect(peppolMonthlyCharge("2025-12-31", "quarterly", law).net).toBe(0);
    expect(peppolMonthlyCharge("2027-01-31", "quarterly", law)).toEqual({ net: 1_500, vat: 315, deductibleVat: 315 });
    expect(peppolMonthlyCharge("2027-01-31", "franchise", law).deductibleVat).toBe(0);
  });
});

describe("impôt des sociétés", () => {
  const base = {
    taxableProfit: eur(150_000),
    directorRemuneration: eur(50_000),
    fiscalYearNumber: 5,
    prepayments: [0, 0, 0, 0],
  };

  it("applique 20 % sur 100 000 EUR si le dirigeant est assez rémunéré, 25 % sinon", () => {
    expect(computeCorporateTax(base, law)).toMatchObject({ isReducedRateApplied: true, tax: eur(32_500) });
    expect(computeCorporateTax({ ...base, directorRemuneration: eur(49_999) }, law)).toMatchObject({
      isReducedRateApplied: false,
      tax: eur(37_500),
    });
  });

  it("accepte une rémunération égale au petit bénéfice et exempte les 4 premiers exercices", () => {
    const small = { ...base, taxableProfit: eur(20_000), directorRemuneration: eur(20_000) };
    expect(computeCorporateTax(small, law).tax).toBe(eur(4_000));
    expect(computeCorporateTax({ ...base, directorRemuneration: 0, fiscalYearNumber: 4 }, law).tax).toBe(eur(32_500));
  });

  it("majore l'impôt sans versements anticipés et récompense les versements précoces", () => {
    expect(computeCorporateTax(base, law).surcharge).toBe(eur(2_193.75)); // 32 500 × 6,75 %
    const late = computeCorporateTax({ ...base, prepayments: [0, 0, 0, eur(32_500)] }, law);
    expect(late).toMatchObject({ surcharge: eur(731.25), balanceDue: eur(731.25) });
    const early = computeCorporateTax({ ...base, prepayments: [eur(32_500), 0, 0, 0] }, law);
    expect(early).toMatchObject({ surcharge: 0, balanceDue: 0 });
    expect(computeCorporateTax({ ...base, fiscalYearNumber: 3 }, law).surcharge).toBe(0);
  });

  it("ne taxe pas une perte", () => {
    expect(computeCorporateTax({ ...base, taxableProfit: -1 }, law).total).toBe(0);
  });

  it("rattache un versement à sa période", () => {
    expect(["2027-04-10", "2027-04-11", "2027-12-20", "2027-12-21"].map((d) => prepaymentPeriod(d, law))).toEqual([
      0, 1, 3, null,
    ]);
  });
});

describe("indépendant en personne physique", () => {
  it("calcule l'IPP par tranches avec quotité exemptée et additionnels", () => {
    // 4 180 + 5 116 + 4 720,50 − 2 887,50 = 11 129 ; × 1,07.
    expect(computePersonalIncomeTax(eur(40_000), law)).toBe(eur(11_908.03));
    expect(computePersonalIncomeTax(eur(11_550), law)).toBe(0);
    expect(computePersonalIncomeTax(-1, law)).toBe(0);
  });

  it("applique le minimum, le régime starter et le plafond", () => {
    const fee = 1 + law.selfEmployedContributions.managementFeeRate.value;
    const quarterly = (income: number | null, quarter: number): number =>
      quarterlySelfEmployedContribution(income, quarter, law) / 100 / fee;
    expect(quarterly(null, 1)).toBeCloseTo(459.82, 1);
    expect(quarterly(null, 5)).toBeCloseTo(890.42, 1);
    expect(quarterly(eur(40_000), 5)).toBeCloseTo(2_050, 1);
    expect(quarterly(eur(500_000), 5)).toBeCloseTo(5_103.05, 1);
  });

  it("réclame la différence une fois le revenu réel connu", () => {
    const quarters = [5, 6, 7, 8];
    const paid = 4 * quarterlySelfEmployedContribution(null, 5, law);
    const definitive = 4 * quarterlySelfEmployedContribution(eur(40_000), 5, law);
    expect(selfEmployedRegularisation(eur(40_000), paid, quarters, law)).toBe(definitive - paid);
    expect(selfEmployedRegularisation(0, paid, quarters, law)).toBe(0);
    expect(selfEmployedRegularisation(0, definitive, quarters, law)).toBe(paid - definitive);
  });
});

describe("double test avant dividende", () => {
  const healthy = {
    amount: eur(20_000),
    netAssets: eur(60_000),
    unavailableEquity: eur(10_000),
    liquidAssets: eur(40_000),
    expectedInflows: eur(100_000),
    debtsFallingDue: eur(90_000),
  };

  it("exige les deux tests", () => {
    expect(testDividend(healthy, law)).toEqual({
      isNetAssetTestPassed: true,
      isLiquidityTestPassed: true,
      isAllowed: true,
      maximumDistribution: eur(50_000),
    });
    expect(testDividend({ ...healthy, netAssets: eur(25_000) }, law)).toMatchObject({
      isNetAssetTestPassed: false,
      isLiquidityTestPassed: true,
      isAllowed: false,
      maximumDistribution: eur(15_000),
    });
    expect(testDividend({ ...healthy, debtsFallingDue: eur(130_000) }, law)).toMatchObject({
      isNetAssetTestPassed: true,
      isLiquidityTestPassed: false,
      isAllowed: false,
      maximumDistribution: eur(10_000),
    });
  });

  it("retient 30 % ou le taux VVPRbis", () => {
    expect(dividendWithholdingTax(eur(10_000), false, law)).toBe(eur(3_000));
    expect(dividendWithholdingTax(eur(10_000), true, law)).toBe(eur(1_800));
  });
});

describe("retenue article 30bis", () => {
  const none = { onss: 0, tax: 0, selfEmployed: 0 };
  const huge = eur(1_000_000);
  const pay = (debts: typeof none) => subcontractorPayment(eur(10_000), eur(2_100), debts, law);

  it("retient 35 % ONSS et 15 % fisc sur le montant hors TVA", () => {
    expect(pay({ ...none, onss: huge, tax: huge })).toMatchObject({
      onssWithheld: eur(3_500),
      taxWithheld: eur(1_500),
      totalWithheld: eur(5_000),
      paidToSubcontractor: eur(7_100),
    });
  });

  it("ne retient rien sans dette, ni plus que la dette, ni plus de 50 %", () => {
    expect(pay(none)).toMatchObject({ totalWithheld: 0, paidToSubcontractor: eur(12_100) });
    expect(pay({ ...none, onss: eur(1_000) }).totalWithheld).toBe(eur(1_000));
    expect(pay({ onss: huge, tax: huge, selfEmployed: huge })).toMatchObject({
      selfEmployedWithheld: 0,
      totalWithheld: eur(5_000),
    });
  });
});
