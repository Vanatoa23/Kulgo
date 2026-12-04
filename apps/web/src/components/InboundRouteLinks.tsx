import type { Facility, SupplyLane } from "@kulgo/shared";

export function InboundRouteLinks({
  lanes,
  facilities,
  onOpenRoute,
}: {
  lanes: readonly SupplyLane[];
  facilities: readonly Facility[];
  onOpenRoute: (lane: SupplyLane) => void;
}) {
  if (lanes.length === 0) return null;
  const names = new Map(facilities.map((facility) => [facility.facilityId, facility.name]));

  return (
    <ul className="max-h-28 space-y-1 overflow-y-auto">
      {lanes.map((lane) => (
        <li key={lane.laneId}>
          <button
            type="button"
            data-testid={`link-inbound-route-${lane.laneId}`}
            onClick={() => onOpenRoute(lane)}
            className="rounded border border-current px-2 py-1 text-left font-semibold hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            Link material for {names.get(lane.fromFacilityId) ?? "Origin"} → {names.get(lane.toFacilityId)} · {lane.materialCategory}
          </button>
        </li>
      ))}
    </ul>
  );
}
