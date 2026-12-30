import type { Region, SectorId, Weather } from "../../types/game";
import type { FittingId } from "../../types/workplace";
import { lookOf } from "./Avatar";

export interface SceneProps {
  readonly companyName: string;
  readonly region: Region;
  readonly sectorId: SectorId;
  /** 1 à 12. */
  readonly month: number;
  readonly weather: Weather;
  /** 0 : chez soi ; 1 : atelier ; 2 : hall ; 3 : siège. */
  readonly stage: number;
  readonly staffNames: readonly string[];
  readonly vehicles: number;
  /** Seuls ceux qui se voient de la rue sont dessinés. */
  readonly fittingIds?: readonly FittingId[];
  readonly isResting?: boolean;
  /** Le temps passe : la nuit tombe et les véhicules partent travailler. Durée en millisecondes, 0 à l'arrêt. */
  readonly passing?: number;
}

const GROUND_Y = 122;
const MAX_PEOPLE = 6;
const MAX_VEHICLES = 3;

const skyOf = (month: number, weather: Weather): string => {
  if (weather === "storm") return "#8fa0a8";
  if (weather === "rain") return "#b3c1c6";
  if (weather === "snow" || weather === "frost") return "#dbe5ea";
  if (weather === "heatwave") return "#f1ddb8";
  if (month >= 6 && month <= 8) return "#bcdcea";
  return month >= 9 && month <= 11 ? "#dcd9c9" : "#cadde4";
};
const leavesOf = (month: number): string | null => {
  if (month === 12 || month <= 2) return null;
  if (month <= 5) return "#8fb573";
  return month <= 8 ? "#4f8a5b" : "#c07b34";
};

/** L'entreprise vue de la rue : elle grandit avec l'équipe et change avec la saison. */
export function BusinessScene({ companyName, region, sectorId, month, weather, stage, staffNames, vehicles, fittingIds = [], isResting = false, passing = 0 }: SceneProps) {
  const isWhite = weather === "snow";
  const leaves = leavesOf(month);
  const people = staffNames.slice(0, MAX_PEOPLE);
  const parked = Math.min(MAX_VEHICLES, vehicles);
  return (
    <svg viewBox="0 0 360 160" preserveAspectRatio="xMidYMax slice" className="block max-h-[20vh] w-full" role="img" aria-label={`${companyName}, ${staffNames.length} personne${staffNames.length > 1 ? "s" : ""} dans l'équipe`}>
      <rect width="360" height="160" fill={skyOf(month, weather)} />
      {(weather === "clear" || weather === "heatwave") && <circle cx="318" cy="28" r={weather === "heatwave" ? 17 : 12} fill="#f4c65f" />}
      <g className="scene-clouds" fill="#fff" opacity={weather === "clear" || weather === "heatwave" ? 0.75 : 0.5}>
        <path d="M40 34a9 9 0 0 1 9-9 13 13 0 0 1 24-2 9 9 0 0 1 8 11z" />
        <path d="M205 24a7 7 0 0 1 7-7 10 10 0 0 1 18-1 7 7 0 0 1 7 8z" />
      </g>
      <Horizon region={region} />
      <rect y={GROUND_Y} width="360" height="38" fill={isWhite ? "#eef3f5" : "#8b969a"} />
      <rect y={GROUND_Y - 4} width="360" height="7" fill={isWhite ? "#fff" : "#c3c9c4"} />
      <path d="M0 146h360" stroke="#fff" strokeWidth="2" strokeDasharray="16 14" opacity=".7" />
      <Houses isWhite={isWhite} />
      <g>
        <path d="M344 122V86" stroke="#5a4636" strokeWidth="4" />
        {leaves === null ? <path d="M344 96l-10-14M344 92l9-15M344 88v-17" stroke="#5a4636" strokeWidth="2" /> : <circle cx="344" cy="80" r="16" fill={leaves} />}
      </g>
      <Building stage={stage} name={companyName} isWhite={isWhite} isLit={fittingIds.includes("sign")} />
      {fittingIds.includes("flowers") && <Flowers />}
      <Prop sectorId={sectorId} />
      <g className={passing > 0 ? "scene-drive" : undefined} style={{ animationDuration: `${passing}ms` }}>
        {Array.from({ length: parked }, (_, index) => (
          <Van key={index} x={206 + index * 50} isTruck={sectorId === "transport" && index > 0} />
        ))}
      </g>
      {!isResting && <Person name={companyName} x={104} isOwner />}
      {fittingIds.includes("dog") && (
        <g transform="translate(36 141)">
          <DogFigure />
        </g>
      )}
      {people.map((name, index) => (
        <Person key={`${name}-${index}`} name={name} x={120 + index * 15} />
      ))}
      {(weather === "rain" || weather === "storm") && <Rain />}
      {isWhite && <Snow />}
      {passing > 0 && <rect width="360" height="160" fill="#14202b" className="scene-night" style={{ animationDuration: `${passing}ms` }} />}
    </svg>
  );
}

function Horizon({ region }: { readonly region: Region }) {
  if (region === "wallonia") {
    return <path d="M0 122V88c40-22 70-22 110-4 50-30 90-22 130-2 40-20 80-18 120 2v38z" fill="#9db39c" />;
  }
  if (region === "flanders") {
    return (
      <g fill="#a9b9a4">
        <path d="M0 122v-16h360v16z" />
        <path d="M262 106l4-34h10l4 34z" fill="#8d7f72" />
        <path d="M271 76l-24-14M271 76l24 14M271 76l14-24M271 76l-14 24" stroke="#6d6156" strokeWidth="2.500" />
      </g>
    );
  }
  return (
    <g fill="#a8b4b8" stroke="#a8b4b8" strokeWidth="2">
      <path d="M0 122V98h30V84h22v20h34V92h20v30zM200 122v-26h24V80h16v24h30V90h28v32z" />
      <path d="M262 62l-14 12v18l14 12 14-12V74zM262 62v42M248 74l28 18M276 74l-28 18" fill="none" />
      {[[262, 62], [248, 74], [276, 74], [262, 83], [248, 92], [276, 92], [262, 104]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="5" />
      ))}
    </g>
  );
}

/** Maisons mitoyennes : trois largeurs, trois briques, aucune concertation. */
const Houses = ({ isWhite }: { readonly isWhite: boolean }) => (
  <g>
    {([[-8, 30, 70, "#8e4a39"], [22, 26, 80, "#c9b48c"]] as const).map(([x, width, top, wall]) => (
      <g key={x}>
        <path d={`M${x} 118V${top}l${width / 2} -13 ${width / 2} 13V118z`} fill={wall} />
        <path d={`M${x - 2} ${top + 1}l${width / 2 + 2} -15 ${width / 2 + 2} 15`} fill="none" stroke={isWhite ? "#fff" : "#3b4a54"} strokeWidth="4" />
        <rect x={x + width / 2 - 4} y={top + 6} width="9" height="11" fill="#eef3f5" />
        <rect x={x + width / 2 - 4} y="100" width="9" height="18" fill="#3b4a54" />
      </g>
    ))}
  </g>
);

const SIGN = "#1f6b4a";

function Sign({ x, y, width, name, isLit }: { readonly isLit: boolean; readonly x: number; readonly y: number; readonly width: number; readonly name: string }) {
  const text = name.length > 22 ? `${name.slice(0, 21)}…` : name;
  const size = Math.min(9.5, (width - 8) / Math.max(1, text.length * 0.58));
  return (
    <g>
      {isLit && <rect x={x - 4} y={y - 4} width={width + 8} height="22" rx="5" fill="#ffd976" opacity=".8" />}
      <rect x={x} y={y} width={width} height="14" rx="1.500" fill={SIGN} />
      <text x={x + width / 2} y={y + 7.300} textAnchor="middle" dominantBaseline="middle" fontSize={size} fontWeight="700" fill="#fff">
        {text}
      </text>
    </g>
  );
}

const Flowers = () => (
  <g>
    {[[8, "#b13a35"], [16, "#e7b93c"], [24, "#d98aa8"], [32, "#b13a35"], [40, "#e7b93c"]].map(([x, colour]) => (
      <g key={x}>
        <path d={`M${x} 121v-7`} stroke="#4f8a5b" strokeWidth="2" />
        <circle cx={x} cy="112" r="3" fill={String(colour)} />
      </g>
    ))}
    <path d="M3 119h42l-2 8H5z" fill="#8c5a32" />
  </g>
);

/** Posé sur le sol à l'origine, tourné vers la droite. */
export const DogFigure = () => (
  <g className="scene-person">
    <path d="M-9-5v5M-5-5v5M4-5v5M8-5v5" stroke="#8a5a2e" strokeWidth="2.600" strokeLinecap="round" />
    <rect x="-11" y="-12" width="21" height="8" rx="4" fill="#b97a3f" />
    <path d="M-10-10c-4-1-5-5-3-8" fill="none" stroke="#b97a3f" strokeWidth="2.600" strokeLinecap="round" />
    <circle cx="11" cy="-14" r="5" fill="#b97a3f" />
    <rect x="13" y="-14" width="7" height="4.500" rx="2" fill="#e3c092" />
    <circle cx="19.500" cy="-13" r="1.300" fill="#1d2830" />
    <circle cx="12.500" cy="-15.500" r=".9" fill="#1d2830" />
    <path d="M8-18l-2 7 4-1z" fill="#8a5a2e" />
    <path d="M7-9l5 1" stroke="#1f6b4a" strokeWidth="2" />
  </g>
);

const Pane = ({ x, y, width = 14, height = 13 }: { readonly x: number; readonly y: number; readonly width?: number; readonly height?: number }) => (
  <g>
    <rect x={x} y={y} width={width} height={height} fill="#f6e7b4" stroke="#fff" strokeWidth="1.500" />
    <path d={`M${x + width / 2} ${y}v${height}`} stroke="#fff" />
  </g>
);

function Shutter({ x, width, height }: { readonly x: number; readonly width: number; readonly height: number }) {
  const top = 118 - height;
  return (
    <g>
      <rect x={x} y={top} width={width} height={height} fill="#d5dcdc" />
      {Array.from({ length: Math.floor(height / 6) }, (_, index) => (
        <path key={index} d={`M${x} ${top + 5 + index * 6}h${width}`} stroke="#aab5b7" />
      ))}
    </g>
  );
}

function Building({ stage, name, isWhite, isLit }: { readonly stage: number; readonly name: string; readonly isWhite: boolean; readonly isLit: boolean }) {
  const roof = isWhite ? "#fff" : "#3b4a54";
  if (stage <= 0) {
    return (
      <g>
        <path d="M54 118V76l25-19 25 19v42z" fill="#a4553f" />
        <path d="M50 78l29-22 29 22" fill="none" stroke={roof} strokeWidth="5" />
        <rect x="104" y="84" width="46" height="34" fill="#b5654d" />
        <rect x="102" y="80" width="50" height="5" fill={roof} />
        <Pane x={61} y={80} />
        <Pane x={83} y={80} />
        <rect x="72" y="98" width="13" height="20" fill="#2d3a42" />
        <Shutter x={110} width={34} height={20} />
        <Sign x={106} y={84} width={42} name={name} isLit={isLit} />
      </g>
    );
  }
  if (stage === 1) {
    return (
      <g>
        <path d="M54 118V72l53-22 53 22v46z" fill="#a4553f" />
        <path d="M49 75l58-24 58 24" fill="none" stroke={roof} strokeWidth="5" />
        <Sign x={66} y={71} width={82} name={name} isLit={isLit} />
        <Shutter x={104} width={46} height={27} />
        <Pane x={62} y={91} width={20} height={15} />
        <rect x="87" y="96" width="12" height="22" fill="#2d3a42" />
      </g>
    );
  }
  if (stage === 2) {
    return (
      <g>
        <rect x="52" y="58" width="146" height="60" fill="#c4cccb" />
        <path d="M52 58h146" stroke={roof} strokeWidth="6" />
        <path d="M52 66h146M52 112h146" stroke="#a9b3b2" />
        <Sign x={62} y={65} width={104} name={name} isLit={isLit} />
        <Shutter x={112} width={34} height={30} />
        <Shutter x={154} width={34} height={30} />
        <Pane x={60} y={86} width={20} height={14} />
        <rect x="88" y="94" width="14" height="24" fill="#2d3a42" />
      </g>
    );
  }
  return (
    <g>
      <rect x="112" y="64" width="100" height="54" fill="#c4cccb" />
      <path d="M112 64h100" stroke={roof} strokeWidth="6" />
      <Shutter x={134} width={32} height={32} />
      <Shutter x={172} width={32} height={32} />
      <rect x="52" y="34" width="66" height="84" fill="#a4553f" />
      <path d="M49 34h72" stroke={roof} strokeWidth="6" />
      {[56, 76].flatMap((y) => [58, 78, 98].map((x) => <Pane key={`${x}-${y}`} x={x} y={y} />))}
      <Sign x={55} y={39} width={60} name={name} isLit={isLit} />
      <rect x="77" y="96" width="16" height="22" fill="#2d3a42" />
      <path d="M85 32V8" stroke="#55646c" strokeWidth="1.500" />
      <g className="scene-flag">
        <path d="M85.500 8h7v12h-7z" fill="#1d2830" />
        <path d="M92.500 8h7v12h-7z" fill="#e7b93c" />
        <path d="M99.500 8h7v12h-7z" fill="#b13a35" />
      </g>
    </g>
  );
}

const Van = ({ x, isTruck }: { readonly x: number; readonly isTruck: boolean }) => (
  <g transform={`translate(${x} 0)`}>
    <path d={isTruck ? "M0 100h30v28H0z" : "M0 108h30v20H0z"} fill="#fff" />
    <path d="M31 112h9l6 8v8H31z" fill="#fff" />
    <path d="M34 114.500h5l4 5.500h-9z" fill="#7d98a4" />
    <path d="M0 121h46v3H0z" fill={SIGN} />
    <circle cx="10" cy="129" r="4.500" fill="#1d2830" />
    <circle cx="37" cy="129" r="4.500" fill="#1d2830" />
    <circle cx="10" cy="129" r="1.700" fill="#c3c9c4" />
    <circle cx="37" cy="129" r="1.700" fill="#c3c9c4" />
  </g>
);

export function Person({ name, x, isOwner = false }: { readonly name: string; readonly x: number; readonly isOwner?: boolean }) {
  const { skin, hair } = lookOf(name);
  return (
    <g transform={`translate(${x} ${isOwner ? 113 : 115})`}>
      <g className="scene-person" style={{ animationDelay: `${(x * 37) % 900}ms` }}>
        <path d="M-3 13v9M3 13v9" stroke="#2d3a42" strokeWidth="3" strokeLinecap="round" />
        <rect x="-5" y="1" width="10" height="13" rx="3" fill={isOwner ? "#34566b" : SIGN} />
        {isOwner && <path d="M0 2v7" stroke="#e7b93c" strokeWidth="1.800" />}
        <circle cy="-4" r="4.600" fill={skin} />
        <path d="M-4.800-4.500a4.800 4.800 0 0 1 9.600 0c-2-2-6-2.500-9.600 0z" fill={hair} />
      </g>
    </g>
  );
}

function Prop({ sectorId }: { readonly sectorId: SectorId }) {
  switch (sectorId) {
    case "cleaning":
      return (
        <g transform="translate(66 118)">
          <path d="M0 14l2-10h10l2 10z" fill="#e7b93c" />
          <path d="M9 6L17-14" stroke="#8c5a32" strokeWidth="2" />
          <path d="M14-14l6 2-1 5-7-2z" fill="#eef3f5" />
        </g>
      );
    case "landscaping":
      return (
        <g transform="translate(62 124)">
          <path d="M0 0h15v6H0z" fill="#c8522e" />
          <path d="M0 1L-9-13" stroke="#55646c" strokeWidth="2" />
          <circle cx="3" cy="7" r="3" fill="#1d2830" />
          <circle cx="13" cy="7" r="3" fill="#1d2830" />
        </g>
      );
    case "transport":
      return (
        <g transform="translate(60 118)" fill="#c79a5b" stroke="#8c5a32">
          <path d="M0 4h11v10H0zM12 2h12v12H12zM5-6h10V3H5z" />
        </g>
      );
    case "construction":
      return (
        <g transform="translate(60 118)">
          <path d="M0 14l5-14h2l5 14z" fill="#d8692f" />
          <path d="M2.500 7h7" stroke="#fff" strokeWidth="2.500" />
          <path d="M16 14h12M16 10h12M18 6h8" stroke="#a4553f" strokeWidth="3" />
        </g>
      );
    case "tech":
      return (
        <g transform="translate(62 118)">
          <path d="M-3 14h28" stroke="#55646c" strokeWidth="2" />
          <path d="M4 2h14v10H4z" fill="#1d2830" />
          <path d="M6 5h6M6 8h9" stroke="#7cc4a0" strokeWidth="1.300" />
        </g>
      );
  }
}

const Rain = () => (
  <g className="scene-rain" stroke="#5d7f8f" strokeWidth="1.200" opacity=".6">
    {Array.from({ length: 34 }, (_, index) => {
      const x = (index * 53) % 372;
      const y = ((index * 71) % 190) - 30;
      return <path key={index} d={`M${x} ${y}l-3 10`} />;
    })}
  </g>
);

const Snow = () => (
  <g className="scene-snow" fill="#fff">
    {Array.from({ length: 34 }, (_, index) => (
      <circle key={index} cx={(index * 53) % 362} cy={((index * 71) % 190) - 30} r={1.2 + (index % 3) * 0.5} />
    ))}
  </g>
);
