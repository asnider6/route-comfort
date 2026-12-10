export interface AdvisoryBannerProps {
  /** Names the forecast models and their run times. */
  readonly advisory: string;
  readonly warnings: readonly string[];
  /** Which of the boat's figures are estimates, or null. */
  readonly estimates: string | null;
  /** Where each of the boat's figures came from, then any disagreement between sources. */
  readonly boatLines: readonly string[];
  /** Two sources disagree about a figure: show the list open. */
  readonly boatConflict: boolean;
}

export function AdvisoryBanner({ advisory, warnings, estimates, boatLines, boatConflict }: AdvisoryBannerProps) {
  return (
    <section class="advisory" aria-label="Advisory">
      <p>{advisory}</p>
      {warnings.length > 0 && (
        <ul class="warnings">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {estimates !== null && <p class="estimates">{estimates}</p>}
      <details open={boatConflict}>
        <summary>Boat figures</summary>
        <ul class="boat-figures">
          {boatLines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
