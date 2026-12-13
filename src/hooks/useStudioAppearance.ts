import { enumPreference } from "../preference-codecs";
import { studioBases, studioPresets } from "../studio-theme";
import { usePersistentPreference } from "./usePersistentPreference";

const basePreference = enumPreference(studioBases, "Paper");
const defaultAccent = studioPresets[basePreference.fallback].accent;
const accentPreference = {
  fallback: defaultAccent,
  parse: (value: string) => /^#[0-9a-f]{6}$/i.test(value) ? value : defaultAccent,
  serialize: (value: string) => value,
};
export function useStudioAppearance() {
  const [base, setBase] = usePersistentPreference("aya:studio-base", basePreference);
  const [accent, setAccent] = usePersistentPreference("aya:studio-accent", accentPreference);
  return { base, setBase, accent, setAccent };
}
export type StudioAppearance = ReturnType<typeof useStudioAppearance>;
