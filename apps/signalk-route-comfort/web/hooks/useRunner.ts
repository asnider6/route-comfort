/** The page's one busy flag and error line, shared by everything that asks the plugin for something. */
import { useState } from "preact/hooks";

export interface Runner {
  readonly busy: boolean;
  readonly error: string | null;
  setError(error: string | null): void;
  /** Sets busy, clears the error, runs the work, puts a thrown error's message in `error`, clears busy. Resolves to whether the work succeeded. */
  run(work: () => Promise<void>): Promise<boolean>;
}

export const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function useRunner(): Runner {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await work();
      setBusy(false);
      return true;
    } catch (e) {
      setError(message(e));
      setBusy(false);
      return false;
    }
  };

  return { busy, error, setError, run };
}
