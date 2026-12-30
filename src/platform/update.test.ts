import { describe, expect, it } from "vitest";
import packageJson from "../../package.json" with { type: "json" };
import updates from "../data/updates.json";
import { isNewer, planUpdate, readPublishedVersion } from "./update";

const published = { version: "0.11.0", minimumApp: "0.10.0", checksum: "a".repeat(64), size: 900_000, notes: ["Nouveau"] };

describe("mise à jour depuis le jeu", () => {
  it("compare les versions par nombre, pas par ordre alphabétique", () => {
    expect(isNewer("0.10.0", "0.9.0")).toBe(true);
    expect(isNewer("0.9.9", "0.10.0")).toBe(false);
    expect(isNewer("1.0.0", "0.99.9")).toBe(true);
    expect(isNewer("0.10.0", "0.10.0")).toBe(false);
  });

  it("ne propose que du plus récent, et renvoie à l'APK si la partie Android est trop ancienne", () => {
    expect(planUpdate(published, "0.11.0", "0.10.0")).toBeNull();
    expect(planUpdate(published, "0.12.0", "0.10.0")).toBeNull();
    expect(planUpdate(published, "0.10.0", "0.10.0")?.kind).toBe("game");
    expect(planUpdate({ ...published, minimumApp: "0.11.0" }, "0.10.0", "0.10.0")?.kind).toBe("apk");
  });

  it("refuse une description abîmée", () => {
    expect(readPublishedVersion(JSON.stringify(published))).toEqual(published);
    expect(readPublishedVersion(published)).toEqual(published);
    for (const broken of ["<html>", null, {}, { ...published, checksum: "x" }, { ...published, version: "demain" }, { ...published, notes: [1] }]) {
      expect(readPublishedVersion(broken)).toBeNull();
    }
  });

  it("annonce les nouveautés de la version du projet", () => {
    expect((updates.notes as Record<string, string[]>)[packageJson.version]?.length).toBeGreaterThan(0);
    expect(isNewer(updates.minimumApp, packageJson.version)).toBe(false);
  });
});
