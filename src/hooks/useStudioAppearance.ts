import { enumPreference } from "../preference-codecs";
import { studioBases } from "../studio-theme";
import { usePersistentPreference } from "./usePersistentPreference";

const basePreference = enumPreference(studioBases, "Paper");
const accentPreference = {
  fallback: "#286859",
  parse: (value: string) => /^#[0-9a-f]{6}$/i.test(value) ? value : "#286859",
  serialize: (value: string) => value,
};
export function useStudioAppearance() {
  const [base, setBase] = usePersistentPreference("aya:studio-base", basePreference);
  const [accent, setAccent] = usePersistentPreference("aya:studio-accent", accentPreference);
  return { base, setBase, accent, setAccent };
}
export type StudioAppearance = ReturnType<typeof useStudioAppearance>;
