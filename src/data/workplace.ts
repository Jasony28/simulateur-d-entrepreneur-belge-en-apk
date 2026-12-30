/** Aménagements des locaux, noms et moments du chien. */
import type { WorkplaceConfig } from "../types/workplace";
import type { Widen } from "./widen";
import workplaceJson from "./workplace.json";

const checked: Widen<WorkplaceConfig> = workplaceJson;
export const workplaceConfig = checked as WorkplaceConfig;
