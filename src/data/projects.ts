/** Grands chantiers proposés selon le métier et la réputation. */
import type { ProjectTemplate } from "../types/projects";
import projectsJson from "./projects.json";
import type { Widen } from "./widen";

const checked: readonly Widen<ProjectTemplate>[] = projectsJson;
export const projectTemplates = checked as readonly ProjectTemplate[];
