/** The army tools' slice of a fake host: the Armies, the battle scan, and the writes it records (ah-i9yiz). */

import type { ArmyRecord } from "@atlantis/core-client";
import { NO_DERIVED_SKILLS, type DerivedSkills } from "../../battleSkills";

export interface ArmyFakeOptions {
  readonly armies?: readonly ArmyRecord[] | "loading" | "failed";
  readonly skills?: DerivedSkills;
  readonly scanning?: boolean;
  readonly unreadTurns?: number;
  /** Rejects every file write with this message when set. */
  readonly writeFails?: string | null;
}

export function armyFake(options: ArmyFakeOptions) {
  let armies = options.armies ?? [];
  const files: { path: string; text: string }[] = [];
  const armyWrites: { next: ArmyRecord; previous: ArmyRecord | null }[] = [];
  const host = {
    armies: () => armies,
    writeArmy: async (next: ArmyRecord, previous: ArmyRecord | null) => {
      armyWrites.push({ next, previous });
      if (Array.isArray(armies)) {
        armies = [...armies.filter((army) => army.id !== next.id), next];
      }
    },
    battleSkills: () => ({
      skills: options.skills ?? NO_DERIVED_SKILLS,
      scanning: options.scanning ?? false,
      unreadTurns: options.unreadTurns ?? 0
    }),
    writeFile: async (path: string, text: string) => {
      if ((options.writeFails ?? null) !== null) {
        throw new Error(options.writeFails ?? "");
      }
      files.push({ path, text });
    }
  };
  return { host, records: { files, armyWrites } };
}
