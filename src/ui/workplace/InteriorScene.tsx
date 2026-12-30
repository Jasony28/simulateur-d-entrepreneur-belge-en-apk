import type { ReactNode } from "react";
import type { FittingId } from "../../types/workplace";
import { DogFigure, Person } from "../scene/BusinessScene";

interface InteriorProps {
  readonly companyName: string;
  readonly staffNames: readonly string[];
  readonly fittingIds: readonly FittingId[];
  readonly isOwnerHere: boolean;
}

const FLOOR = { upper: 112, ground: 200 } as const;
const MAX_PEOPLE = 5;
const WOOD = "#8c5a32";
const METAL = "#55646c";
const GREEN = "#1f6b4a";

/** Les locaux vus en coupe : chaque aménagement acheté apparaît à sa place. */
export function InteriorScene({ companyName, staffNames, fittingIds, isOwnerHere }: InteriorProps) {
  const has = (id: FittingId): boolean => fittingIds.includes(id);
  const spot = (id: FittingId, x: number, floor: number, width: number, drawing: ReactNode): ReactNode =>
    has(id) ? <g transform={`translate(${x} ${floor})`}>{drawing}</g> : <rect x={x} y={floor - 30} width={width} height="28" rx="3" fill="none" stroke="#a9b3ae" strokeDasharray="4 4" />;
  return (
    <svg viewBox="0 0 360 222" className="block w-full" role="img" aria-label={`Vos locaux, ${fittingIds.length} aménagement${fittingIds.length > 1 ? "s" : ""}`}>
      <rect width="360" height="222" fill="#cadde4" />
      <rect y={FLOOR.ground} width="360" height="22" fill="#8b969a" />
      <path d="M16 200V40h328v160z" fill="#a4553f" />
      <path d="M10 40h340" stroke="#3b4a54" strokeWidth="8" />
      <path d="M22 48h316v64H22z" fill="#f3ede0" />
      <path d="M22 118h316v82H22z" fill="#e6ebe8" />
      <path d="M22 100h316v12H22z" fill="#d9c6a5" />
      <path d="M22 188h316v12H22z" fill="#c3c9c4" />
      <Signboard name={companyName} isLit={has("sign")} />
      {[34, 92, 150].map((x) => (
        <rect key={x} x={x} y="56" width="24" height="18" fill="#bcdcea" stroke="#fff" strokeWidth="2" />
      ))}
      <g transform={`translate(34 ${FLOOR.upper})`}>
        <path d="M0-20h48M4-20V0M44-20V0" stroke={WOOD} strokeWidth="3" />
        <path d="M26-36h16v11H26zM34-25v4" fill="#1d2830" stroke="#1d2830" strokeWidth="2" />
        <path d="M4-22h12M4-25h12M5-28h12" stroke="#fff" strokeWidth="2" />
      </g>
      {isOwnerHere && <Figure name={companyName} x={96} floor={FLOOR.upper} isOwner />}
      {spot("kicker", 128, FLOOR.upper, 58, <Kicker />)}
      <path d="M204 48v64" stroke="#a9b3ae" strokeWidth="3" />
      {spot("meeting", 218, FLOOR.upper, 108, <Meeting />)}
      {spot("coffee", 28, FLOOR.ground, 36, <Coffee />)}
      {spot("lockers", 74, FLOOR.ground, 54, <Lockers />)}
      {spot("workshop", 138, FLOOR.ground, 74, <Workbench />)}
      {spot("racks", 246, FLOOR.ground, 84, <Racks />)}
      {staffNames.slice(0, MAX_PEOPLE).map((name, index) => (
        <Figure key={`${name}-${index}`} name={name} x={[69, 133, 224, 240, 330][index] ?? 0} floor={FLOOR.ground + 6} />
      ))}
      {has("dog") && <g transform={`translate(176 ${FLOOR.ground + 10})`}><DogFigure /></g>}
      {has("flowers") && [2, 344].map((x) => <Planter key={x} x={x} />)}
    </svg>
  );
}

const Figure = ({ name, x, floor, isOwner = false }: { readonly name: string; readonly x: number; readonly floor: number; readonly isOwner?: boolean }) => (
  <g transform={`translate(${x} ${floor}) scale(1.35) translate(0 -138)`}>
    <Person name={name} x={0} isOwner={isOwner} />
  </g>
);

function Signboard({ name, isLit }: { readonly name: string; readonly isLit: boolean }) {
  const text = name.length > 24 ? `${name.slice(0, 23)}…` : name;
  return (
    <g>
      {isLit && <rect x="94" y="4" width="172" height="34" rx="8" fill="#f4c65f" opacity=".55" />}
      <rect x="100" y="9" width="160" height="24" rx="3" fill={GREEN} stroke={isLit ? "#ffe9a8" : "#174f37"} strokeWidth="2" />
      <text x="180" y="22" textAnchor="middle" dominantBaseline="middle" fontSize={Math.min(14, 148 / Math.max(1, text.length * 0.58))} fontWeight="700" fill={isLit ? "#fff6d8" : "#cfe0d8"}>
        {text}
      </text>
    </g>
  );
}

const Kicker = () => (
  <g>
    <path d="M8-16L4 0M50-16l4 16" stroke="#1d2830" strokeWidth="4" />
    <rect x="2" y="-28" width="54" height="13" rx="2" fill={WOOD} />
    <rect x="6" y="-31" width="46" height="5" fill="#4f8a5b" />
    <path d="M12-34v7M28-34v7M44-34v7" stroke="#b13a35" strokeWidth="4" />
    <path d="M20-34v7M36-34v7" stroke="#34566b" strokeWidth="4" />
    <path d="M-3-22h6M55-22h6" stroke={METAL} strokeWidth="3" />
  </g>
);

const Meeting = () => (
  <g>
    <rect x="30" y="-56" width="48" height="26" fill="#fff" stroke={METAL} strokeWidth="2" />
    <path d="M36-36l10-6 9 3 15-11" fill="none" stroke={GREEN} strokeWidth="2.500" />
    <path d="M14-18h80" stroke={WOOD} strokeWidth="5" />
    <path d="M54-16V0M42 0h24" stroke={WOOD} strokeWidth="4" />
    {[4, 98].map((x) => (
      <path key={x} d={`M${x}-28v28M${x === 4 ? "4-12h12v12" : "98-12H86v12"}`} fill="none" stroke="#34566b" strokeWidth="4" />
    ))}
    <path d="M40-24h6v4h-6zM62-24h6v4h-6z" fill="#fff" />
  </g>
);

const Coffee = () => (
  <g>
    <path d="M0-20h34V0H0z" fill={WOOD} />
    <path d="M-1-20h36" stroke="#5a4636" strokeWidth="3" />
    <path d="M7-43h20v22H7z" fill="#1d2830" />
    <path d="M10-40h14v5H10z" fill="#b13a35" />
    <path d="M14-27h6v5h-6z" fill="#fff" />
    <path d="M17-46c-3-3 3-5 0-9" className="scene-steam" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
  </g>
);

const Lockers = () => (
  <g>
    {[0, 13, 26].map((x) => (
      <g key={x}>
        <rect x={x} y="-48" width="12" height="48" fill="#34566b" />
        <path d={`M${x + 3}-42h6M${x + 3}-38h6M${x + 9}-24v5`} stroke="#cadde4" strokeWidth="1.500" />
      </g>
    ))}
    <rect x="41" y="-52" width="15" height="52" fill="#dbeef2" stroke={METAL} />
    <path d="M52-50v6h-6M44-40v6M47-41v6M50-40v6" fill="none" stroke="#5d7f8f" strokeWidth="1.500" />
  </g>
);

const Workbench = () => (
  <g>
    <rect x="4" y="-56" width="62" height="24" fill="#d9c6a5" />
    <path d="M14-52v14M11-52h6M28-50l8 10M48-52v15M45-37h6M58-52v12" stroke={METAL} strokeWidth="3" strokeLinecap="round" />
    <path d="M0-20h72" stroke={WOOD} strokeWidth="6" />
    <path d="M6-18V0M66-18V0" stroke={WOOD} strokeWidth="4" />
    <path d="M14-30h14v8H14z" fill="#b13a35" />
    <path d="M44-23v-6h12v6zM48-29v-4h4v4z" fill="#1d2830" />
  </g>
);

const Racks = () => (
  <g>
    <path d="M2 0v-66M42 0v-66M82 0v-66" stroke="#d8692f" strokeWidth="3" />
    <path d="M0-4h84M0-26h84M0-48h84" stroke="#34566b" strokeWidth="3" />
    <g fill="#c79a5b" stroke={WOOD}>
      <path d="M7-19h14v13H7zM24-17h13v11H24zM48-20h16v14H48zM9-40h24v12H9zM52-39h11v11H52zM66-41h12v13H66zM10-60h12v10H10zM56-62h20v12H56z" />
    </g>
  </g>
);

const Planter = ({ x }: { readonly x: number }) => (
  <g transform={`translate(${x} 200)`}>
    <circle cx="3" cy="-15" r="4" fill="#b13a35" />
    <circle cx="10" cy="-18" r="4" fill="#e7b93c" />
    <path d="M3-12v5M10-14v7" stroke="#4f8a5b" strokeWidth="2" />
    <path d="M-1-8h15l-2 11H1z" fill={WOOD} />
  </g>
);
