/** Le grand chantier en image : il pousse avec l'avancement. */
import type { SectorId } from "../../types/game";

const STEPS = 5;

function Works({ sectorId, share }: { readonly sectorId: SectorId; readonly share: number }) {
  const rows = Math.round(share * STEPS);
  const parts = Math.round(share * 12);
  switch (sectorId) {
    case "landscaping":
      return (
        <g>
          <path d="M40 104c60-14 180-14 260 0z" fill="#8fae7c" />
          {share > 0.4 && <path d="M150 104c4-10 30-12 60-10l20 10z" fill="#d8c9a4" />}
          {share > 0.6 && <ellipse cx="116" cy="100" rx="26" ry="4" fill="#8bb7c4" />}
          {Array.from({ length: parts }, (_, index) => {
            const x = 54 + index * 21;
            const height = 14 + ((index * 7) % 16);
            return (
              <g key={index}>
                <path d={`M${x} 100v-${height}`} stroke="#7a5a3c" strokeWidth="3" />
                <circle cx={x} cy={96 - height} r={7 + (index % 3) * 2} fill={index % 2 === 0 ? "#4f8458" : "#6b9c5f"} />
              </g>
            );
          })}
        </g>
      );
    case "transport":
      return (
        <g>
          <path d="M44 104V50h110v54z" fill="#b9c3c4" />
          <path d="M40 50h118" stroke="#3b4a54" strokeWidth="6" />
          <path d="M60 104V70h78v34z" fill="#44545e" />
          {Array.from({ length: parts }, (_, index) => (
            <g key={index} transform={`translate(${184 + (index % 5) * 22} ${88 - Math.floor(index / 5) * 17})`}>
              <rect width="20" height="16" fill={index % 2 === 0 ? "#c69a5f" : "#b58648"} />
              <path d="M10 0v16" stroke="#8f6a38" />
            </g>
          ))}
        </g>
      );
    case "tech":
      return (
        <g>
          <rect x="70" y="22" width="200" height="74" rx="4" fill="#24323b" />
          <path d="M150 96h40l6 10h-52z" fill="#55646c" />
          {Array.from({ length: parts }, (_, index) => (
            <rect key={index} x={82 + (index % 3) * 10} y={30 + index * 5} width={40 + ((index * 37) % 90)} height="3" fill={index % 4 === 0 ? "#e7b93c" : "#7fc8a0"} />
          ))}
        </g>
      );
    case "cleaning":
      return (
        <g>
          <path d="M80 104V26h180v78z" fill="#c4cccb" />
          <path d="M76 26h188" stroke="#3b4a54" strokeWidth="6" />
          {Array.from({ length: 12 }, (_, index) => (
            <rect key={index} x={92 + (index % 6) * 27} y={40 + Math.floor(index / 6) * 30} width="20" height="20" fill={index < parts ? "#dff1f7" : "#8a8578"} stroke="#fff" strokeWidth="1.500" />
          ))}
        </g>
      );
    case "construction":
      return (
        <g>
          <path d="M96 104h132" stroke="#8a7b66" strokeWidth="8" />
          {Array.from({ length: rows }, (_, row) => (
            <g key={row}>
              <rect x="104" y={88 - row * 14} width="116" height="14" fill={row % 2 === 0 ? "#a4553f" : "#b5654d"} />
              {[114, 140, 166, 192].map((x) => (
                <rect key={x} x={x} y={91 - row * 14} width="14" height="8" fill="#f6e7b4" />
              ))}
            </g>
          ))}
          {share >= 1 ? (
            <path d={`M98 ${102 - rows * 14}h128`} stroke="#3b4a54" strokeWidth="6" />
          ) : (
            <g stroke="#d99a1c" strokeWidth="3" fill="none">
              <path d="M262 104V14M190 20h100M262 6l-60 14M262 6l24 14" />
              <path d="M206 20v18" stroke="#55646c" strokeWidth="1.500" />
              <path d="M200 38h12v6h-12z" fill="#55646c" stroke="none" />
            </g>
          )}
        </g>
      );
  }
}

export const SiteDrawing = ({ sectorId, share }: { readonly sectorId: SectorId; readonly share: number }) => (
  <svg viewBox="0 0 340 116" className="block w-full rounded-md" aria-hidden="true">
    <rect width="340" height="116" fill="#cfdfe5" />
    <path d="M0 104V84c60-14 120-14 180-4s110 4 160-6v30z" fill="#b3c4ba" />
    <path d="M0 104h340v12H0z" fill="#a9a08d" />
    <Works sectorId={sectorId} share={share} />
  </svg>
);
