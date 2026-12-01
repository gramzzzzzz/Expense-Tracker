import { useMemo } from "react";
import { buildPartyIndex } from "../logic/autocomplete";
import { useAllEntries, useExpected } from "./hooks";

/** Shared To/From suggestions, rebuilt live whenever an entry or expected item changes. */
export function usePartyIndex() {
  const entries = useAllEntries();
  const expected = useExpected();
  return useMemo(() => buildPartyIndex(entries, expected), [entries, expected]);
}
