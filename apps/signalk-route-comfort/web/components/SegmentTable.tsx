import type { SegmentRow as Row } from "../view";
import { SegmentRow } from "./SegmentRow";

export interface SegmentTableProps {
  readonly rows: readonly Row[];
  readonly onChooseTack: (segmentIndex: number, option: number) => void;
}

export function SegmentTable({ rows, onChooseTack }: SegmentTableProps) {
  return (
    <div class="table-scroll">
      <table class="segments" aria-label="Segments">
        <thead>
          <tr>
            <th>#</th>
            <th>ETA</th>
            <th>Leg</th>
            <th>Tack</th>
            <th>On board</th>
            <th>Safety</th>
            <th>Discomfort</th>
            <th>Why</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <SegmentRow key={row.index} row={row} onChooseTack={onChooseTack} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
