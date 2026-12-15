/**
 * Curated palettes: a background and four or five inks that sit well together. Recolouring and "Change the colours"
 * move between palette slots, so a creation stays harmonious however much it is played with.
 */
import type { Family, Palette } from "./types.js";

export const PALETTES: readonly Palette[] = [
  { name: "Sunset", bg: "#fff4e6", inks: ["#ff6b35", "#f7c59f", "#2a2d43", "#ef476f", "#ffd166"] },
  { name: "Lagoon", bg: "#e8f6f3", inks: ["#05668d", "#028090", "#00a896", "#02c39a", "#f0f3bd"] },
  { name: "Ink & Paper", bg: "#f4f1ea", inks: ["#1b1b1e", "#3d3d42", "#9a8f7e", "#c44536"] },
  { name: "Citrus", bg: "#fffbe6", inks: ["#f9c80e", "#f86624", "#ea3546", "#662e9b", "#43bccd"] },
  { name: "Forest", bg: "#f1f0e6", inks: ["#283618", "#606c38", "#dda15e", "#bc6c25", "#fefae0"] },
  { name: "Seventies", bg: "#f6e8cf", inks: ["#d1495b", "#edae49", "#00798c", "#30638e", "#003d5b"] },
  { name: "Midnight", bg: "#0f1226", inks: ["#f2e9e4", "#c9ada7", "#9a8c98", "#4a4e69", "#ffb703"] },
  { name: "Bloom", bg: "#fff0f3", inks: ["#ff4d6d", "#c9184a", "#ffb3c1", "#590d22", "#80b918"] },
  { name: "Riso", bg: "#f8f4ec", inks: ["#ff48b0", "#0078bf", "#ffe800", "#00a95c"] },
  { name: "Desert", bg: "#f3e9dc", inks: ["#c08552", "#895737", "#5e3023", "#dab49d", "#2f4858"] },
  { name: "Neon", bg: "#120d1f", inks: ["#f72585", "#7209b7", "#4cc9f0", "#b5e48c", "#ffbe0b"] },
  { name: "Nordic", bg: "#eceff4", inks: ["#2e3440", "#5e81ac", "#88c0d0", "#bf616a", "#ebcb8b"] },
  { name: "Terracotta", bg: "#f5ebe0", inks: ["#e07a5f", "#3d405b", "#81b29a", "#f2cc8f"] },
  { name: "Ocean", bg: "#03045e", inks: ["#caf0f8", "#90e0ef", "#00b4d8", "#0077b6", "#ffd60a"] },
  { name: "Mint", bg: "#f0fff4", inks: ["#2d6a4f", "#40916c", "#74c69d", "#b7e4c7", "#ff7b54"] },
  { name: "Bauhaus", bg: "#f2efe6", inks: ["#e63946", "#1d3557", "#f4a261", "#2a9d8f", "#111111"] },
  { name: "Lilac", bg: "#f7f3ff", inks: ["#7b2cbf", "#c77dff", "#3c096c", "#ff9e00", "#e0aaff"] },
  { name: "Charcoal", bg: "#1d1d1f", inks: ["#f5f5f7", "#86868b", "#d4a373", "#e76f51"] },
  { name: "Candy", bg: "#fefae0", inks: ["#ff99c8", "#fcf6bd", "#d0f4de", "#a9def9", "#e4c1f9", "#5e548e"] },
  { name: "Mono Blue", bg: "#f5f9ff", inks: ["#0b2545", "#13315c", "#134074", "#8da9c4"] },
];

/** Palettes that suit each family best (the others are all still allowed). */
export const FAMILY_PALETTES: Record<Family, readonly string[]> = {
  geometry: ["Bauhaus", "Lagoon", "Nordic", "Riso", "Midnight", "Sunset", "Mono Blue", "Terracotta"],
  flow: ["Ocean", "Lagoon", "Sunset", "Midnight", "Neon", "Lilac", "Mint", "Desert"],
  nature: ["Forest", "Bloom", "Mint", "Terracotta", "Desert", "Ink & Paper", "Lilac", "Nordic"],
  retro: ["Seventies", "Citrus", "Sunset", "Candy", "Terracotta", "Riso", "Desert", "Bauhaus"],
  linework: ["Ink & Paper", "Charcoal", "Mono Blue", "Midnight", "Nordic", "Riso", "Ocean", "Neon"],
};

export const paletteByName = (name: string): Palette | undefined => PALETTES.find((p) => p.name === name);
