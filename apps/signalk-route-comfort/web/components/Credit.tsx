import { creditParts } from "../view";

export interface CreditProps {
  /** The forecast models the assessment used. */
  readonly models: readonly string[];
}

export function Credit({ models }: CreditProps) {
  const c = creditParts(models);
  return (
    <footer class="credit">
      {c.before}
      <a href={c.href} target="_blank" rel="noopener noreferrer">
        {c.link}
      </a>
      {c.after}
    </footer>
  );
}
