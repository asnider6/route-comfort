export interface OverLimitsProps {
  /** From overLimitLines. */
  readonly lines: readonly string[];
}

export function OverLimits({ lines }: OverLimitsProps) {
  return (
    <section class="over-limits" aria-label="Over your limits">
      <h3>Over your limits</h3>
      <ul>
        {lines.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
    </section>
  );
}
