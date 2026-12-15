import type { Generator } from "../generator.js";
import type { Family } from "../types.js";
import { flow } from "./flow.js";
import { geometry } from "./geometry.js";
import { linework } from "./linework.js";
import { nature } from "./nature.js";
import { retro } from "./retro.js";

/** The current generator of each family. An older version is kept here (by name) when a new one changes output. */
export const GENERATORS: Record<Family, Generator> = { geometry, flow, nature, retro, linework };

export const FAMILY_TITLES: Record<Family, string> = {
  geometry: "Geometry",
  flow: "Flow",
  nature: "Nature",
  retro: "Retro",
  linework: "Linework",
};
