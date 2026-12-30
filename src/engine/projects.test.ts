import { describe, expect, it } from "vitest";
import projectEvents from "../data/projectEvents.json";
import { projectTemplates } from "../data/projects";
import { sectors } from "../data/sectors";
import type { ClientContract, GameState, SectorId } from "../types/game";
import { acquireAsset, missingAssets } from "./assets";
import { addDays, daysBetween } from "./calendar";
import { resolveEvent } from "./events";
import { acquirePermit, missingPermits } from "./mechanics";
import { sumCents } from "./money";
import { declineProject, MAXIMUM_DELAY_DAYS, offerProjects, projectTerms, projectView, runProjects, setProjectPace, signProject } from "./projects";
import { advanceDays } from "./simulation";
import type { EngineConfig } from "./state";
import { createSaveFile, DEFAULT_SETTINGS, migrateSave } from "./storage";
import { subcontractPrice } from "./subcontracting";
import { accountingGap, configFor, startGame } from "./testBot";

const withOffer = (sectorId: SectorId, templateId: string): GameState => {
  const state = startGame(sectorId, { seed: 4 });
  return { ...state, projects: { ...state.projects, offer: { templateId, validUntil: "2027-03-01" } } };
};
const equip = (state: GameState, config: EngineConfig): GameState => {
  const service = projectTerms(state, "normal", config)?.service;
  if (service === undefined) return state;
  const permitted = missingPermits(state, service, config).reduce((current, { id }) => acquirePermit(current, id, config), state);
  return missingAssets(permitted, service, config).reduce((current, { id }) => acquireAsset(current, id, "leased", config), permitted);
};
const signed = (sectorId: SectorId, templateId: string): { state: GameState; config: EngineConfig } => {
  const config = configFor(sectorId);
  return { state: signProject(equip(withOffer(sectorId, templateId), config), "normal", config), config };
};
const siteOf = (state: GameState): ClientContract => {
  const contract = state.contracts.find(({ billing }) => billing === "milestones");
  if (contract === undefined) throw new Error("chantier absent");
  return contract;
};
const withSite = (state: GameState, changes: Partial<ClientContract>): GameState => ({
  ...state,
  contracts: state.contracts.map((contract) => (contract.billing === "milestones" ? { ...contract, status: "active", ...changes } : contract)),
});
const billedOf = (state: GameState): number => sumCents(state.invoices.filter(({ contractId }) => contractId === siteOf(state).id).map(({ netAmount }) => netAmount));
/** Termine le chantier étape par étape, sans imprévu, livré à la date donnée. */
const finish = (state: GameState, config: EngineConfig, on: string): GameState => {
  let next: GameState = { ...state, currentDate: on, projects: { ...state.projects, run: state.projects.run && { ...state.projects.run, troubledPhase: 99 } } };
  next = withSite(next, { completedHours: siteOf(next).requiredHours, nextInvoiceOn: on });
  for (let phase = 0; phase < 5; phase += 1) next = runProjects(next, config);
  return next;
};

describe("grands chantiers", () => {
  it("propose trois tailles par métier, de plusieurs mois, avec un service et des étapes valables", () => {
    for (const sector of Object.values(sectors)) {
      const own = projectTemplates.filter(({ sectorId }) => sectorId === sector.id);
      expect(own).toHaveLength(3);
      for (const { serviceId, months, phases } of own) {
        expect(sector.services.find(({ id }) => id === serviceId)?.billing).toBe("one_off");
        expect(months).toBeGreaterThanOrEqual(8);
        expect(phases.reduce((total, { share }) => total + share, 0)).toBeCloseTo(1);
        expect(phases.at(-1)?.share).toBeGreaterThan(0.12);
      }
      for (const { id } of projectEvents) expect(sector.events.some((event) => event.id === id)).toBe(true);
    }
  });

  it("attend la réputation demandée, puis propose, laisse expirer et recommence plus tard", () => {
    const start = startGame("construction", { seed: 1 });
    const at = (reputation: number): GameState => ({ ...start, currentDate: "2027-03-01", company: { ...start.company, reputation } });
    expect(offerProjects({ ...at(80), currentDate: "2027-01-10" }).projects.offer).toBeNull();
    expect(offerProjects(at(30)).projects.offer).toBeNull();
    const offered = offerProjects(at(80));
    // Le plus grand chantier exige une première livraison.
    expect(["co_house", "co_school"]).toContain(offered.projects.offer?.templateId);
    const expired = offerProjects({ ...offered, currentDate: "2027-06-01" });
    expect(expired.projects.offer).toBeNull();
    expect(expired.projects.nextOfferOn > "2027-06-01").toBe(true);
    expect(declineProject(offered).projects.offer).toBeNull();
    // Le hasard du reste de la partie ne bouge pas.
    expect(offered.rngState).toBe(start.rngState);
  });

  it("paie mieux un délai serré, et refuse de signer sans le matériel exigé", () => {
    const config = configFor("construction");
    const state = withOffer("construction", "co_house");
    const [tight, normal, relaxed] = (["tight", "normal", "relaxed"] as const).map((plan) => projectTerms(state, plan, config));
    if (!tight || !normal || !relaxed) throw new Error("offre absente");
    expect(tight.netPrice).toBeGreaterThan(normal.netPrice);
    expect(normal.netPrice).toBeGreaterThan(relaxed.netPrice);
    expect(tight.endsOn < normal.endsOn && normal.endsOn < relaxed.endsOn).toBe(true);
    expect(relaxed.netPrice).toBeGreaterThan(relaxed.estimatedCost);
    expect(signProject(state, "normal", config)).toBe(state);
  });

  it("facture l'acompte, puis chaque étape, et le total fait le prix signé", () => {
    const { state, config } = signed("construction", "co_school");
    const site = siteOf(state);
    expect(billedOf(state)).toBe(site.depositInvoiced);
    expect(subcontractPrice(state, site, config)).toBeNull();
    const first = runProjects(withSite(state, { completedHours: site.requiredHours * 0.15 }), config);
    expect(first.projects.run?.phase).toBe(1);
    expect(billedOf(first)).toBe(site.depositInvoiced + Math.round(site.netPrice * 0.15));
    const done = finish(state, config, site.endsOn ?? "");
    expect(siteOf(done).status).toBe("completed");
    expect(billedOf(done)).toBe(site.netPrice);
    expect(done.projects).toMatchObject({ run: null, delivered: [{ templateId: "co_school", isOnTime: true }] });
    expect(done.company.reputation).toBeGreaterThan(state.company.reputation);
  });

  it("garde la date promise après la livraison, pour que l'avis tienne compte du retard", () => {
    const { state, config } = signed("tech", "te_town");
    const { endsOn } = siteOf(state);
    expect(siteOf(finish(state, config, addDays(endsOn ?? "", 10))).endsOn).toBe(endsOn);
  });

  it("déduit une pénalité en cas de retard et ajoute une prime en cas d'avance", () => {
    const { state, config } = signed("tech", "te_town");
    const { endsOn, netPrice } = siteOf(state);
    const billedWhen = (shift: number): number => billedOf(finish(state, config, addDays(endsOn ?? "", shift))) / netPrice;
    expect(billedWhen(10)).toBeCloseTo(0.98, 3);
    expect(billedWhen(110)).toBeCloseTo(0.95, 3);
    expect(billedWhen(-20)).toBeCloseTo(1.02, 3);
  });

  it("est perdu après un très long retard", () => {
    const { state, config } = signed("tech", "te_town");
    const lost = runProjects({ ...state, currentDate: addDays(siteOf(state).endsOn ?? "", MAXIMUM_DELAY_DAYS + 1) }, config);
    expect(siteOf(lost).status).toBe("terminated");
    expect(lost.projects.run).toBeNull();
    expect(lost.projects.delivered).toHaveLength(0);
  });

  it("avance plus vite à fond qu'au rythme régulier, et change selon un avenant", () => {
    const { state, config } = signed("cleaning", "cl_mill");
    const later = (pace: "calm" | "steady" | "rush"): number => projectView(advanceDays(setProjectPace(state, pace), 45, config).state)?.share ?? 0;
    expect(later("steady")).toBeGreaterThan(0);
    expect(later("rush")).toBeGreaterThan(later("steady") * 1.4);
    const event = { ...projectEvents[0], choices: projectEvents[0]?.choices ?? [] };
    const waiting = {
      ...state,
      events: [{ id: "event-x", kind: "dilemma", choices: event.choices, chosenOptionId: null, relatedEntityId: siteOf(state).id }],
    } as unknown as GameState;
    const amended = siteOf(resolveEvent(waiting, "event-x", "amend", config));
    const before = siteOf(state);
    expect(amended.netPrice / before.netPrice).toBeCloseTo(1.06, 2);
    expect(amended.requiredHours).toBe(Math.round(before.requiredHours * 1.05));
    expect(daysBetween(before.endsOn ?? "", amended.endsOn ?? "")).toBe(10);
  });

  it.each(["cleaning", "landscaping", "transport", "construction", "tech"] as const)("%s : deux ans avec un chantier, comptes justes", (sectorId) => {
    const config = configFor(sectorId);
    const act = (state: GameState): GameState => {
      if (state.projects.offer === null || state.finances.availableCash < 1_000_000) return state;
      return signProject(equip(state, config), "normal", config);
    };
    const { gap, state } = accountingGap(startGame(sectorId, { seed: 3, legalForm: "srl" }), "2028-12-31", config, { act });
    expect(gap).toBe(0);
    expect(state.company.status).toBe("active");
    expect(state.projects.delivered.length).toBeGreaterThan(0);
  });

  it("ajoute les chantiers à une partie de la version 0.12.0", () => {
    const { projects: _projects, ...game } = startGame("landscaping", { seed: 1 });
    const migrated = migrateSave(JSON.parse(JSON.stringify({ schemaVersion: 8, settings: DEFAULT_SETTINGS, game })));
    expect(migrated["schemaVersion"]).toBe(createSaveFile(DEFAULT_SETTINGS, null as never).schemaVersion);
    expect((migrated["game"] as GameState).projects).toMatchObject({ offer: null, run: null, delivered: [] });
  });
});
