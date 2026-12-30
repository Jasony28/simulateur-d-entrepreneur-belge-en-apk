/** Publicités, textes des avis et réponses des anciens clients. */
import type { ClienteleConfig } from "../types/clientele";
import clienteleJson from "./clientele.json";
import type { Widen } from "./widen";

const checked: Widen<ClienteleConfig> = clienteleJson;
export const clienteleConfig = checked as ClienteleConfig;
