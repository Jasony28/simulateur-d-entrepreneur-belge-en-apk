import { describe, expect, it } from "vitest";
import { belgianLaw as law } from "../data/laws";
import {
  computeDirectorPayslip,
  computePayslip,
  dimonaExposure,
  dimonaSanction,
  dismissalIndemnity,
  indexEmployee,
  isDimonaCompliant,
  noticeWeeks,
  pivotIndexation,
  scheduledIndexationRate,
  sickPayRate,
} from "./belgianPayroll";
import { blueCollar, blueCollarCommittee, whiteCollar, whiteCollarCommittee } from "./testFixtures";

const blueSlip = (changes = {}, monthEnd = "2027-02-28") =>
  computePayslip({ ...blueCollar, ...changes }, monthEnd, blueCollarCommittee, law);
const whiteSlip = (changes = {}, monthEnd = "2027-02-28") =>
  computePayslip({ ...whiteCollar, ...changes }, monthEnd, whiteCollarCommittee, law);

describe("fiche de paie", () => {
  it("calcule l'ONSS d'un ouvrier sur 108 % du brut", () => {
    expect(blueSlip()).toMatchObject({
      gross: 260_000,
      employeeSocialSecurity: 36_701, // 2 808 × 13,07 %
      employerSocialSecurity: 86_599, // 2 808 × 25 % + 2 808 × 5,84 %
      annualHolidayContribution: 28_838, // 2 808 × 10,27 %
      doubleHolidayPay: 0,
    });
  });

  it("calcule la fiche complète d'un employé à 3 500 EUR", () => {
    expect(whiteSlip()).toMatchObject({
      gross: 350_000,
      employeeSocialSecurity: 45_745,
      withholdingTax: 60_876,
      net: 243_379,
      employerSocialSecurity: 87_500,
      annualHolidayContribution: 0,
      employerCost: 437_500,
    });
  });

  it("garde brut = net + retenues", () => {
    for (const slip of [blueSlip(), whiteSlip({}, "2028-05-31"), whiteSlip({}, "2027-12-31")]) {
      const paid = slip.gross + slip.doubleHolidayPay + slip.yearEndBonus + slip.weatherSupplement;
      expect(slip.net + slip.employeeSocialSecurity + slip.withholdingTax).toBe(paid);
    }
  });

  it("verse le double pécule en mai, selon le travail de l'année précédente", () => {
    const full = whiteSlip({}, "2028-05-31");
    expect(full.doubleHolidayPay).toBe(322_000);
    expect(full.employeeSocialSecurity - whiteSlip().employeeSocialSecurity).toBe(38_883); // 85 % × 3 500 × 13,07 %
    expect(full.employerSocialSecurity).toBe(87_500);
    expect(whiteSlip({ startsOn: "2027-07-01" }, "2028-05-31").doubleHolidayPay).toBe(161_000);
    expect(whiteSlip({}, "2027-05-31").doubleHolidayPay).toBe(0);
    expect(blueSlip({}, "2028-05-31").doubleHolidayPay).toBe(0);
  });

  it("applique le premier engagement au prorata, puis l'arrête au 13e trimestre", () => {
    expect(blueSlip({ firstHireRank: 1 }).firstHireReduction).toBe(66_667);
    expect(blueSlip({ firstHireRank: 1, workShare: 0.5 }).firstHireReduction).toBe(33_333);
    expect(blueSlip({ firstHireRank: 2 }, "2029-12-31").firstHireReduction).toBe(33_333);
    expect(blueSlip({ firstHireRank: 2 }, "2030-01-31").firstHireReduction).toBe(0);
    expect(blueSlip({ firstHireRank: 6 }).firstHireReduction).toBe(0);
  });

  it("paie au prorata un mois incomplet", () => {
    // Février 2027 : 20 jours de semaine, dont 10 à partir du 15.
    expect(blueSlip({ startsOn: "2027-02-15" }).gross).toBe(130_000);
  });
});

describe("absences", () => {
  const february = { from: "2027-02-01", until: "2027-02-28" };

  it("distingue le salaire garanti ouvrier et employé", () => {
    const absence = { kind: "sickness", ...february };
    // Ouvrier : 5 jours à 100 %, 5 à 85,88 %, 10 à 25,88 %.
    expect(blueSlip({ absence }).gross).toBe(154_466);
    expect(whiteSlip({ absence }).gross).toBe(350_000);
    expect(sickPayRate("white_collar", 31, 12, law)).toBe(0);
    expect(sickPayRate("blue_collar", 1, 0, law)).toBe(0);
  });

  it("n'accorde le chômage intempéries qu'aux ouvriers des CP concernées", () => {
    const absence = { kind: "weather_unemployment", from: "2027-02-01", until: "2027-02-05" };
    expect(blueSlip({ absence })).toMatchObject({ gross: 195_000, weatherSupplement: 5 * 541 });
    expect(whiteSlip({ absence })).toMatchObject({ gross: 350_000, weatherSupplement: 0 });
  });

  it("laisse la caisse de vacances payer les congés de l'ouvrier", () => {
    const absence = { kind: "holiday", from: "2027-02-01", until: "2027-02-14" };
    expect(blueSlip({ absence }).gross).toBe(130_000);
    expect(whiteSlip({ absence }).gross).toBe(350_000);
  });
});

describe("indexation et préavis", () => {
  it("indexe la CP 200 en janvier seulement et répartit une indexation semestrielle", () => {
    expect(scheduledIndexationRate(1, whiteCollarCommittee, law)).toBe(0.04);
    expect(scheduledIndexationRate(7, whiteCollarCommittee, law)).toBe(0);
    expect(scheduledIndexationRate(7, blueCollarCommittee, law)).toBe(0.01);
  });

  it("plafonne une seule fois par cycle la part au-delà de 4 000 EUR", () => {
    const manager = { ...whiteCollar, grossRate: 500_000 };
    const first = indexEmployee(manager, 0.02, "2027-01-01", whiteCollarCommittee, law);
    expect(first.grossRate).toBe(508_000);
    expect(indexEmployee(first, 0.02, "2027-07-01", whiteCollarCommittee, law).grossRate).toBe(518_160);
    expect(indexEmployee(first, 0.02, "2028-01-01", whiteCollarCommittee, law).grossRate).toBe(516_000);
    expect(indexEmployee(whiteCollar, 0.02, "2027-01-01", whiteCollarCommittee, law).grossRate).toBe(357_000);
  });

  it("déclenche l'indice pivot par paliers de 2 %", () => {
    expect(pivotIndexation(101, 102, law)).toEqual({ rate: 0, nextPivot: 102 });
    expect(pivotIndexation(102.5, 102, law).rate).toBeCloseTo(0.02, 10);
    expect(pivotIndexation(105, 102, law).rate).toBeCloseTo(0.0404, 10);
  });

  it("calcule le préavis et l'indemnité, plafonnés à 52 semaines", () => {
    expect([0, 5, 6, 24, 60, 400].map((months) => noticeWeeks(months, law))).toEqual([1, 1, 6, 12, 18, 52]);
    expect(dismissalIndemnity(whiteCollar, "2029-01-01", whiteCollarCommittee, law)).toMatchObject({
      weeks: 12,
      gross: 969_231, // 42 000 × 12 / 52
      employerSocialSecurity: 242_308,
    });
  });
});

describe("Dimona", () => {
  const missing = { ...blueCollar, id: "oubli", dimonaFiledOn: null };

  it("repère un oubli ou une déclaration tardive", () => {
    expect(isDimonaCompliant(blueCollar)).toBe(true);
    expect(isDimonaCompliant({ ...blueCollar, dimonaFiledOn: blueCollar.startsOn })).toBe(true);
    expect(isDimonaCompliant({ ...blueCollar, dimonaFiledOn: "2027-01-02" })).toBe(false);
    expect(isDimonaCompliant(missing)).toBe(false);
  });

  it("chiffre le risque et la sanction par travailleur non déclaré", () => {
    expect(dimonaExposure([blueCollar, missing], "2027-02-01", law)).toEqual({
      undeclaredEmployeeIds: ["oubli"],
      minimumCost: 667_409,
      maximumCost: 3_867_409,
      expectedMonthlyCost: 22_674,
    });
    expect(dimonaSanction([missing, { ...missing, id: "b" }], "2027-02-01", 0, law).total).toBe(1_334_818);
    expect(dimonaSanction([blueCollar], "2027-02-01", 1, law).total).toBe(0);
    expect(dimonaSanction([missing], "2026-12-31", 1, law).total).toBe(0);
  });
});

it("retient le précompte mais pas l'ONSS sur la rémunération du dirigeant", () => {
  const slip = computeDirectorPayslip(400_000, law);
  expect(slip.withholdingTax).toBe(Math.round((447_260 + 547_412 + (4_656_000 - 2_951_000) * 0.4815 - 308_963) / 12));
  expect(slip.net).toBe(400_000 - slip.withholdingTax);
});
