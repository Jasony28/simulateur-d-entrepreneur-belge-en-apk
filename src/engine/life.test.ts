/** Étape 7 : histoires, équipe, énergie, argent privé, rival, objectifs, avance rapide et migration. */
import { describe, expect, it } from "vitest";
import { badges, goals, lifestyle, news, stories, traits } from "../data/life";
import { belgianLaw as law } from "../data/laws";
import { sectors } from "../data/sectors";
import type { Employee, GameState, SaveFile, SectorId, StoryTemplate } from "../types/game";
import { addDays, daysBetween } from "./calendar";
import { goalProgress, metricValue, refillGoals, reviewCareer, trackCareer } from "./career";
import { raiseTemplateEvent } from "./eventTemplates";
import { hasTaxRecord, resolveEvent } from "./events";
import { advanceToNextEvent } from "./fastForward";
import { changeEnergy, dailyEnergyChange, isOwnerOff, moveRival, publishNews, updateLife } from "./life";
import { sumCents, toCents } from "./money";
import { buyLifestyle, dividendCapacity, injectSavings, payDividend, payPrivateLife, receiveOwnerIncome } from "./personal";
import { acceptanceProbability } from "./quotes";
import { previewChoice } from "./scaling";
import { advanceDay, isBlocked } from "./simulation";
import { hireEmployee } from "./staffing";
import { addLiability, postToBank } from "./state";
import { rollStories } from "./stories";
import { CURRENT_SCHEMA_VERSION, DEFAULT_SETTINGS, migrateSave } from "./storage";
import { departureRisk, errorFactor, NEUTRAL_MORALE, personalProductivity } from "./team";
import { accountingGap, answerEvents, configFor, playBot, startGame } from "./testBot";
import { dailyCapacityHours, invoiceExtraWork } from "./contracts";

const ALL_IDS: readonly SectorId[] = ["cleaning", "landscaping", "transport", "construction", "tech"];
const config = configFor("cleaning");
const start = startGame("cleaning", { seed: 1 });

const withStaff = (count: number, state = start, changes: Partial<Employee> = {}): GameState => {
  let next = state;
  for (let index = 0; index < count; index += 1) {
    next = hireEmployee(next, { wageCategoryCode: "1A", workShare: 1, fileDimona: true }, config);
  }
  return { ...next, employees: next.employees.map((employee) => ({ ...employee, startsOn: next.currentDate, ...changes })) };
};

/** Avance en répondant aux événements : une décision en attente bloque la journée. */
function runUntil(state: GameState, until: string): GameState {
  let next = state;
  for (let day = daysBetween(state.currentDate, until); day > 0; day -= 1) next = advanceDay(answerEvents(next, config), config);
  return next;
}

/** Fait survenir une histoire et choisit une réponse. */
function decide(state: GameState, storyId: string, choiceId: string, targetId: string | null = null, sector: SectorId = "cleaning"): GameState {
  const own = configFor(sector);
  const raised = raiseTemplateEvent(state, storyId, targetId, "Client", own);
  return resolveEvent(raised, raised.events.at(-1)?.id ?? "", choiceId, own);
}

const running = (): { readonly state: GameState; readonly contractId: string } => {
  const landscaping = configFor("landscaping");
  let found: string | undefined;
  const state = playBot(startGame("landscaping", { seed: 2 }), "2027-12-31", landscaping, {
    act: (current) => {
      found ??= current.contracts.find(({ status, billing }) => status === "active" && billing === "one_off")?.id;
      return current;
    },
  });
  // Rejoue jusqu'au premier jour où une mission est en cours.
  if (found === undefined) throw new Error("Aucune mission");
  let day = startGame("landscaping", { seed: 2 });
  while (day.currentDate < state.currentDate && !day.contracts.some(({ id, status }) => id === found && status === "active")) {
    day = playBot(day, addDays(day.currentDate, 1), landscaping);
  }
  return { state: day, contractId: found };
};

describe("données des histoires", () => {
  const main = stories.filter((item) => item.story !== null);
  const inGroup = (group: string): readonly StoryTemplate[] => main.filter(({ story }) => story?.group === group);

  it("propose assez de dilemmes, de vie d'équipe, de brèves et de badges", () => {
    expect(inGroup("dilemma").length).toBeGreaterThanOrEqual(15);
    expect(inGroup("dilemma").length).toBeLessThanOrEqual(18);
    expect(inGroup("drama").length).toBeGreaterThanOrEqual(6);
    expect(news.length).toBeGreaterThanOrEqual(25);
    expect(badges.length).toBeGreaterThanOrEqual(10);
    expect(traits.length).toBeGreaterThanOrEqual(6);
    for (const id of ALL_IDS) {
      expect(inGroup("dilemma").some(({ story }) => story?.sectors.includes(id))).toBe(true);
      expect(news.some(({ sectors: own }) => own.includes(id))).toBe(true);
    }
  });

  it("donne au moins deux réponses, et une suite à chaque tentation annoncée", () => {
    const known = new Set([...stories.map(({ id }) => id), "nothing"]);
    for (const story of [...inGroup("dilemma"), ...inGroup("drama")]) {
      expect(story.choices.length).toBeGreaterThanOrEqual(2);
      expect(story.choices.length).toBeLessThanOrEqual(4);
      for (const { effects } of story.choices) {
        for (const effect of effects) {
          if (effect.kind !== "schedule") continue;
          expect(sumCents(effect.outcomes.map(({ weight }) => weight * 100))).toBeCloseTo(100);
          for (const { templateId } of effect.outcomes) expect(known.has(templateId)).toBe(true);
        }
      }
    }
  });
});

describe("rythme des histoires", () => {
  it("n'en place jamais deux dans la même semaine, et respecte le repos de chacune", () => {
    const ids = new Set(stories.filter(({ story }) => story !== null && story.group !== "slip").map(({ id }) => id));
    const seen = new Map<string, { templateId: string; raisedOn: string }>();
    playBot(startGame("construction", { seed: 5 }), "2028-06-30", configFor("construction"), {
      onDay: ({ events }) => {
        for (const { id, templateId, raisedOn } of events) if (templateId !== null && ids.has(templateId)) seen.set(id, { templateId, raisedOn });
      },
    });
    const dates = [...seen.values()];
    expect(dates.length).toBeGreaterThan(12);
    dates.forEach(({ templateId, raisedOn }, index) => {
      const previous = dates[index - 1];
      if (previous !== undefined) expect(daysBetween(previous.raisedOn, raisedOn)).toBeGreaterThanOrEqual(7);
      const same = dates.slice(0, index).filter((item) => item.templateId === templateId).at(-1);
      const cooldown = stories.find(({ id }) => id === templateId)?.cooldownDays ?? 0;
      if (same !== undefined) expect(daysBetween(same.raisedOn, raisedOn)).toBeGreaterThanOrEqual(cooldown);
    });
  });

  it("ralentit en pleine crise", () => {
    let state: GameState = { ...start, company: { ...start.company, status: "judicial_reorganisation" } };
    const dates: string[] = [];
    for (let day = 0; day < 730; day += 1) {
      const next = rollStories(state, config);
      if (next.events.length > state.events.length) dates.push(next.currentDate);
      state = { ...next, currentDate: addDays(next.currentDate, 1) };
    }
    expect(dates.length).toBeGreaterThan(3);
    dates.slice(1).forEach((date, index) => expect(daysBetween(dates[index] ?? "", date)).toBeGreaterThanOrEqual(28));
  });
});

describe("conséquences des dilemmes", () => {
  it("prévoit la suite différée du choix risqué, pas celle du choix sage", () => {
    const dumped = decide(startGame("landscaping", { seed: 1 }), "green_waste", "dump", null, "landscaping");
    expect(dumped.operations.scheduledEvents).toHaveLength(1);
    const paid = decide(startGame("landscaping", { seed: 1 }), "green_waste", "pay", null, "landscaping");
    expect(paid.operations.scheduledEvents).toHaveLength(0);
    expect(paid.liabilities.at(-1)?.amount).toBeGreaterThan(0);
  });

  it("applique la sanction Dimona du fichier de loi au travail non déclaré", () => {
    const caught = raiseTemplateEvent(start, "undeclared_caught", null, "", config);
    const [fine, solidarity] = caught.liabilities.slice(-2);
    expect(fine?.kind).toBe("fine");
    expect(fine?.amount).toBeGreaterThanOrEqual(toCents(law.compliance.dimonaFineMin.value));
    expect(fine?.amount).toBeLessThanOrEqual(toCents(law.compliance.dimonaFineMax.value));
    expect(solidarity?.amount).toBe(toCents(law.compliance.dimonaSolidarityContribution.value));
  });

  it("sort l'argent caché des livres, puis réclame la TVA éludée et l'amende pour fraude", () => {
    const { state, contractId } = running();
    const landscaping = configFor("landscaping");
    const priceOf = (game: GameState): number => game.contracts.find(({ id }) => id === contractId)?.netPrice ?? 0;
    const cheated = decide(state, "off_book_discount", "accept", contractId, "landscaping");
    const hidden = priceOf(state) - priceOf(cheated);
    expect(hidden).toBeGreaterThan(0);
    expect(cheated.life.concealed).toBe(hidden);
    expect(cheated.life.personal.undeclaredCash).toBe(Math.round(hidden * 0.8));
    // Ni la banque ni l'épargne déclarée ne voient cet argent.
    expect(cheated.finances.bankBalance).toBe(state.finances.bankBalance);
    expect(cheated.life.personal.savings).toBe(state.life.personal.savings);
    expect(hasTaxRecord(cheated)).toBe(true);

    const caught = raiseTemplateEvent(cheated, "tax_fraud", null, "", landscaping);
    const vat = Math.round(hidden * law.vat.standardRate.value);
    const [evaded, fine] = caught.liabilities.slice(-2);
    expect(evaded).toMatchObject({ kind: "vat", amount: vat });
    expect(fine).toMatchObject({ kind: "fine", amount: Math.round(vat * law.vat.fraudPenaltyRate.value) });
    expect(caught.life.concealed).toBe(0);
  });

  it("date du lendemain une facture décidée après la clôture du mois", () => {
    const { state, contractId } = running();
    const landscaping = configFor("landscaping");
    let evening = state;
    while (evening.currentDate.slice(8) !== "31") evening = playBot(evening, addDays(evening.currentDate, 1), landscaping);
    const billed = invoiceExtraWork(evening, contractId, 50_000, landscaping);
    expect(billed.invoices.at(-1)?.issuedOn).toBe(addDays(evening.currentDate, 1));
  });

  it("montre coûts et effets avant le choix, et garde la suite incertaine", () => {
    const raised = raiseTemplateEvent(startGame("landscaping", { seed: 1 }), "green_waste", null, "", configFor("landscaping"));
    const previews = raised.events.at(-1)?.choices.map((choice) => previewChoice(raised, choice, null, configFor("landscaping")));
    expect(previews?.[0]?.cost).toBeGreaterThan(0);
    expect(previews?.[1]?.energy).toBe(-1);
    expect(previews?.[2]?.isUncertain).toBe(true);
  });

  it.each(ALL_IDS)("garde des comptes exacts au centime pour un joueur tenté par tout : %s", (sectorId) => {
    const act = (state: GameState): GameState => {
      const rested = state.life.energy < 60 ? buyLifestyle(state, "ardennes") : state;
      const injected = rested.currentDate === "2027-06-15" ? injectSavings(rested, 100_000) : rested;
      const capacity = injected.currentDate === "2028-04-10" ? dividendCapacity(injected, configFor(sectorId)) : null;
      return capacity === null ? injected : payDividend(injected, Math.min(capacity.maximum, 500_000), configFor(sectorId));
    };
    for (const legalForm of ["sole_proprietor", "srl"] as const) {
      const { gap, state } = accountingGap(startGame(sectorId, { seed: 3, legalForm }), "2028-12-31", configFor(sectorId), { isTempted: true, act });
      if (state.company.status !== "bankrupt") expect(gap).toBe(0);
    }
  });
});

describe("équipe", () => {
  const [base] = withStaff(1).employees;
  if (base === undefined) throw new Error("Embauche impossible");
  const person = (changes: Partial<Employee>): Employee => ({ ...base, traits: [], morale: 55, ...changes });

  it("donne un ou deux traits, aux effets discrets", () => {
    expect([1, 2]).toContain(base.traits.length);
    expect(personalProductivity(person({ morale: NEUTRAL_MORALE }))).toBe(1);
    expect(personalProductivity(person({ traits: ["hard_worker"], morale: NEUTRAL_MORALE }))).toBeGreaterThan(1);
    expect(personalProductivity(person({ traits: ["hard_worker"], morale: 100 }))).toBeLessThan(1.15);
    expect(personalProductivity(person({ morale: 0 }))).toBeGreaterThan(0.85);
  });

  it("rend le fidèle difficile à débaucher et l'étourdi plus sujet aux erreurs", () => {
    expect(departureRisk(person({ traits: ["loyal"] }))).toBeLessThan(departureRisk(person({})) / 2);
    expect(errorFactor(withStaff(1, start, { traits: ["absent_minded"] }))).toBeGreaterThan(1);
    expect(errorFactor(withStaff(1, start, { traits: ["resourceful"] }))).toBeLessThan(1);
  });

  it("règle l'offre d'un rival : augmentation, avantage ou départ avec préavis", () => {
    const state = withStaff(1);
    const id = state.employees[0]?.id ?? "";
    const raised = decide(state, "rival_offer", "raise", id).employees[0];
    expect(raised?.grossRate).toBe(Math.round((state.employees[0]?.grossRate ?? 0) * 1.05));
    expect(decide(state, "rival_offer", "car", id).employees[0]?.monthlyPerk).toBe(29_000);
    expect(decide(state, "rival_offer", "leave", id).employees[0]?.endsOn).not.toBeNull();
  });

  it("retient l'acompte sur la paie suivante", () => {
    const state = withStaff(1);
    const id = state.employees[0]?.id ?? "";
    const advanced = decide(state, "wage_advance", "accept", id);
    const advance = advanced.employees[0]?.wageAdvance ?? 0;
    expect(advance).toBeGreaterThan(0);
    expect(advanced.finances.bankBalance).toBe(state.finances.bankBalance - advance);
    const netWages = (game: GameState): number => {
      const day = runUntil(game, "2027-01-31");
      return day.liabilities.find(({ label }) => label === "Salaires nets")?.amount ?? 0;
    };
    expect(netWages(state) - netWages(advanced)).toBe(advance);
  });

  it("améliore le moral de l'équipe avec un souper, contre une dépense sans TVA", () => {
    const state = withStaff(3);
    const dined = decide(state, "year_end_dinner", "restaurant");
    expect(dined.employees.every(({ morale }, index) => morale > (state.employees[index]?.morale ?? 0))).toBe(true);
    expect(dined.liabilities.at(-1)?.amount).toBe(toCents(180));
    expect(dined.finances.accruals.deductibleVat).toBe(state.finances.accruals.deductibleVat);
  });
});

describe("énergie", () => {
  it("baisse au travail, davantage en surcharge, et remonte au repos", () => {
    const calm = dailyEnergyChange(start, 0.8, false, config);
    expect(calm).toBeLessThan(0);
    expect(dailyEnergyChange(start, 1.6, false, config)).toBeLessThan(calm);
    expect(dailyEnergyChange(start, 0.8, true, config)).toBeGreaterThan(calm);
    expect(dailyEnergyChange({ ...start, currentDate: "2027-01-09" }, 1.6, false, config)).toBeGreaterThan(0);
  });

  it("gêne la négociation en surmenage", () => {
    const quote = start.quotes[0];
    if (quote === undefined) throw new Error("Aucune demande");
    const chance = (state: GameState): number => acceptanceProbability(state, quote, quote, config);
    expect(chance(changeEnergy(start, -70))).toBeLessThan(chance(start));
  });

  it("impose un arrêt à bout de forces, puis laisse l'entreprise tourner sans le dirigeant", () => {
    const stopped = advanceDay(changeEnergy(start, -80), config);
    expect(stopped.events.some(({ templateId }) => templateId === "burnout")).toBe(true);
    expect(isOwnerOff(stopped, addDays(stopped.currentDate, 1))).toBe(true);
    expect(dailyCapacityHours({ ...start, life: { ...start.life, offUntil: "2027-02-01" } }, start.currentDate, config)).toBe(0);
    expect(dailyCapacityHours(start, start.currentDate, config)).toBeGreaterThan(0);
  });
});

describe("argent privé", () => {
  const srlConfig = configFor("tech");
  const profitable = (yearsClosed = 1): GameState => {
    const srl = startGame("tech", { seed: 1, legalForm: "srl" });
    const rich = postToBank(srl, "customer_payment", 5_000_000, "Test");
    return {
      ...rich,
      currentDate: `${2027 + yearsClosed}-03-01`,
      finances: {
        ...rich.finances,
        availableCash: rich.finances.bankBalance,
        closedFiscalYears: [{ year: 2027, profitBeforeTax: 4_000_000, ownerIncome: 0, incomeTax: 800_000 }],
      },
    };
  };

  it("n'est crédité que par la rémunération réellement payée", () => {
    const paid = postToBank(start, "owner_draw", -150_000, "Prélèvement privé");
    expect(receiveOwnerIncome(paid).life.personal.savings - start.life.personal.savings).toBe(150_000);
    const other = postToBank(postToBank(start, "customer_payment", 900_000, "Client"), "owner_draw", -20_000, "Retrait en liquide");
    expect(receiveOwnerIncome(other).life.personal.savings).toBe(start.life.personal.savings);
  });

  it("paie la boutique sans toucher à la banque de l'entreprise, et refuse sans épargne", () => {
    const bought = buyLifestyle(start, "ardennes");
    expect(bought.finances).toEqual(start.finances);
    expect(bought.life.personal.savings).toBe(start.life.personal.savings - 39_000);
    expect(bought.life.energy).toBeGreaterThan(start.life.energy);
    expect(buyLifestyle(bought, "ardennes")).toBe(bought);
    expect(buyLifestyle(start, "premises")).toBe(start);
  });

  it("dépense d'abord le liquide non déclaré pour la vie courante", () => {
    const { personal } = start.life;
    const state = updateLife({ ...start, currentDate: "2027-01-31" }, { personal: { ...personal, undeclaredCash: 50_000 } });
    const lived = payPrivateLife(state).life.personal;
    expect(lived.undeclaredCash).toBe(0);
    expect(personal.savings - lived.savings).toBe(toCents(lifestyle.monthlyLivingCost) - 50_000);
  });

  it("fait payer un loyer à la société pour le dépôt du dirigeant", () => {
    const { personal } = start.life;
    let state = updateLife(start, { personal: { ...personal, savings: 3_000_000 } });
    state = buyLifestyle(state, "premises");
    state = runUntil(state, "2027-01-31");
    expect(state.ledger.some(({ label, amount }) => label === "Loyer du dépôt au dirigeant" && amount === -85_000)).toBe(true);
    expect(state.life.personal.movements.some(({ amount }) => amount === 85_000)).toBe(true);
  });

  it("refuse un dividende hors SRL, sans bénéfice clôturé ou au-delà des deux tests", () => {
    expect(dividendCapacity(start, config)).toBeNull();
    expect(dividendCapacity(startGame("tech", { seed: 1, legalForm: "srl" }), srlConfig)?.maximum).toBe(0);
    const state = profitable();
    const capacity = dividendCapacity(state, srlConfig);
    if (capacity === null) throw new Error("SRL attendue");
    expect(capacity.maximum).toBe(Math.min(capacity.byNetAssets, capacity.byLiquidity));
    expect(capacity.maximum).toBeLessThanOrEqual(3_200_000);
    expect(payDividend(state, capacity.maximum + 1, srlConfig)).toBe(state);
    const poor = { ...state, finances: { ...state.finances, availableCash: 100_000 } };
    expect(dividendCapacity(poor, srlConfig)?.maximum).toBeLessThanOrEqual(100_000);
  });

  it("verse le net, garde le précompte à payer et réduit la capacité suivante", () => {
    const state = profitable();
    const paid = payDividend(state, 1_000_000, srlConfig);
    const withheld = 1_000_000 * law.dividends.withholdingRate.value;
    expect(paid.finances.bankBalance).toBe(state.finances.bankBalance - 1_000_000 + withheld);
    expect(paid.life.personal.savings - state.life.personal.savings).toBe(1_000_000 - withheld);
    expect(paid.liabilities.at(-1)).toMatchObject({
      kind: "withholding_tax",
      amount: withheld,
      dueOn: addDays(state.currentDate, law.dividends.withholdingDueDays.value),
    });
    const before = dividendCapacity(state, srlConfig)?.byNetAssets ?? 0;
    expect(dividendCapacity(paid, srlConfig)?.byNetAssets).toBe(before - 1_000_000);
    expect(dividendCapacity(profitable(3), srlConfig)?.withholdingRate).toBe(law.dividends.vvprBisRate.value);
  });
});

describe("rival et fil local", () => {
  it("nomme un rival du bon secteur et de la bonne région, dont la forme reste bornée", () => {
    let state = start;
    expect(state.life.rival.name).not.toBe("");
    const forms = new Set<number>();
    for (let month = 1; month <= 60; month += 1) {
      state = moveRival({ ...state, currentDate: "2027-01-31" });
      forms.add(state.life.rival.form);
      expect(state.life.rival.form).toBeGreaterThanOrEqual(0);
      expect(state.life.rival.form).toBeLessThanOrEqual(100);
    }
    expect(forms.size).toBeGreaterThan(20);
  });

  it("donne son nom aux histoires", () => {
    const raised = raiseTemplateEvent(start, "rival_trouble", null, "", config);
    expect(raised.events.at(-1)?.title).toContain(start.life.rival.name);
    expect(JSON.stringify(raised.events)).not.toMatch(/\{(rival|cible)\}/);
  });

  it("publie des brèves adaptées, sans toucher aux comptes", () => {
    let state: GameState = start;
    for (let day = 0; day < 90; day += 1) state = publishNews({ ...state, currentDate: addDays(state.currentDate, 1) });
    expect(state.life.news.length).toBeGreaterThan(5);
    expect(state.finances).toBe(start.finances);
    for (const { id } of state.life.news) {
      const own = news.find((item) => item.id === id);
      expect(own?.sectors.length === 0 || own?.sectors.includes("cleaning")).toBe(true);
      expect(own?.regions.length === 0 || own?.regions.includes("wallonia")).toBe(true);
    }
  });
});

describe("objectifs et badges", () => {
  it("garde trois objectifs différents, adaptés au secteur et à la forme", () => {
    const state = refillGoals(start, config);
    expect(new Set(state.life.goals.map(({ id }) => id)).size).toBe(3);
    playBot(startGame("landscaping", { seed: 4 }), "2028-06-30", configFor("landscaping"), {
      onDay: ({ life }) => {
        expect(life.goals).toHaveLength(3);
        expect(life.goals.some(({ id }) => id === "dividend")).toBe(false);
      },
    });
  });

  it("récompense un objectif atteint sans donner d'argent, puis le remplace", () => {
    const waiting = refillGoals(start, config);
    const hired = withStaff(1, waiting);
    const done = reviewCareer(hired, config);
    expect(done.life.completedGoals["first_hire"]).toBe(1);
    expect(done.life.goals.some(({ id }) => id === "first_hire")).toBe(false);
    expect(done.life.goals).toHaveLength(3);
    expect(done.finances.bankBalance).toBe(hired.finances.bankBalance);
    expect(done.company.reputation).toBe(hired.company.reputation + 2);
    expect(done.life.badges.map(({ id }) => id)).toEqual(["first_employee"]);
    expect(reviewCareer(done, config).life.badges).toHaveLength(1);
    const cash = ["cost", "bonus_invoice", "undeclared_cash", "liability"];
    expect(goals.flatMap(({ reward }) => reward).some(({ kind }) => cash.includes(kind))).toBe(false);
  });

  it("rend plus ambitieux un objectif qui revient", () => {
    const state = updateLife(start, { goals: [{ id: "collect_five", startedOn: start.currentDate, baseline: 0 }], completedGoals: { collect_five: 2 } });
    expect(goalProgress(state, config)[0]?.target).toBe(15);
  });

  it("compte les contrats signés une seule fois et la TVA payée à temps", () => {
    const ids = new Set<string>();
    const end = playBot(startGame("cleaning", { seed: 1 }), "2028-03-02", config, {
      // Les contrats terminés sont archivés : on les relève au fil des jours.
      onDay: ({ contracts }) => contracts.forEach(({ id }) => ids.add(id)),
    });
    expect(end.life.stats.signed).toBe(ids.size);
    expect(end.life.stats.vatOnTime).toBeGreaterThanOrEqual(3);
    expect(end.life.stats.winters).toBe(1);
    expect(trackCareer(end).life.stats.signed).toBe(end.life.stats.signed);
  });

  it("repart de zéro après un retard de TVA", () => {
    const late = addLiability(start, "vat", "TVA", 1_000, start.currentDate);
    const state = trackCareer({
      ...late,
      currentDate: "2027-05-01",
      liabilities: late.liabilities.map((item) => ({ ...item, status: "overdue" as const })),
    });
    expect(state.life.stats.vatCleanSince).toBe("2027-05-01");
    expect(metricValue(state, "vat_clean_days", config)).toBe(0);
  });
});

describe("avancer jusqu'au prochain événement", () => {
  it("s'arrête sur une histoire ou une décision, jamais au-delà", () => {
    let state = start;
    for (let turn = 0; turn < 25; turn += 1) {
      const result = advanceToNextEvent(state, 30, config);
      expect(result.daysElapsed).toBeLessThanOrEqual(30);
      expect(daysBetween(state.currentDate, result.state.currentDate)).toBe(result.daysElapsed);
      const skipped = result.state.events.filter(
        ({ severity, raisedOn }) => severity === "critical" && raisedOn > state.currentDate && raisedOn < result.state.currentDate,
      );
      expect(skipped).toEqual([]);
      if (result.reason === "event") expect(result.label).not.toBeNull();
      state = result.state;
      for (const { id, choices, chosenOptionId } of state.events) {
        if (choices.length > 0 && chosenOptionId === null) state = resolveEvent(state, id, choices[0]?.id ?? "", config);
      }
      if (state.company.status === "bankrupt") break;
    }
  });

  it("s'arrête la veille d'une échéance fiscale", () => {
    const quiet = { ...config, sector: { ...config.sector, events: [], stories: [] } };
    const state = addLiability(updateLife(start, { goals: [] }), "vat", "TVA du trimestre", 10_000, "2027-01-08");
    const result = advanceToNextEvent(state, 30, quiet);
    if (result.reason === "tax_deadline") expect(result).toMatchObject({ label: "TVA du trimestre", daysElapsed: 3 });
    else expect(result.daysElapsed).toBeLessThanOrEqual(3);
  });

  it("respecte le plafond choisi et n'avance pas si une décision bloque", () => {
    expect(advanceToNextEvent(start, 1, config).daysElapsed).toBe(1);
    const raised = raiseTemplateEvent(start, "friday_rush", null, "", config);
    expect(isBlocked(raised)).toBe(true);
    expect(advanceToNextEvent(raised, 30, config)).toMatchObject({ daysElapsed: 0, reason: "blocked" });
  });
});

describe("reprise d'une partie de l'étape 6", () => {
  it("conserve tout et ajoute une vie privée neuve", () => {
    const current = playBot(startGame("construction", { seed: 6 }), "2027-10-01", configFor("construction"));
    const { life: _life, progress: _progress, projects: _projects, people: _people, clientele: _clientele, workplace: _workplace, ...game } = current;
    const { fastForwardDays: _days, ...settings } = DEFAULT_SETTINGS;
    const employees = game.employees.map(({ traits: _t, monthlyPerk: _p, wageAdvance: _w, ...rest }) => ({ ...rest, morale: 50 }));
    const old = JSON.parse(JSON.stringify({ schemaVersion: 4, settings, game: { ...game, employees } })) as Record<string, unknown> & { schemaVersion: number };
    const migrated = migrateSave(old) as unknown as SaveFile;
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(migrated.settings).toEqual(DEFAULT_SETTINGS);
    if (migrated.game === null) throw new Error("Partie perdue");
    for (const key of Object.keys(game) as (keyof typeof game)[]) {
      if (key !== "employees") expect(migrated.game[key]).toEqual(game[key]);
    }
    expect(migrated.game.employees.every(({ traits: own }) => own.length > 0)).toBe(true);
    expect(migrated.game.life.stats.signed).toBe(0);
    expect(migrateSave(old)).toEqual(migrated);
    const later = playBot(migrated.game, "2028-03-01", configFor("construction"));
    expect(later.life.goals).toHaveLength(3);
  });
});

it("n'utilise les histoires que dans leur secteur", () => {
  for (const id of ALL_IDS) {
    for (const { story } of sectors[id].stories) expect(story === null || story.sectors.length === 0 || story.sectors.includes(id)).toBe(true);
  }
});
