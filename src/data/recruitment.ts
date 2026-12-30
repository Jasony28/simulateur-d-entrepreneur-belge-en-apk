/** Canaux de recrutement, candidats et attentions pour l'équipe. */
import type { RecruitmentConfig } from "../types/people";
import recruitmentJson from "./recruitment.json";
import type { Widen } from "./widen";

const checked: Widen<RecruitmentConfig> = recruitmentJson;
export const recruitment = checked as RecruitmentConfig;
