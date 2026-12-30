import { recruitment } from "../../data/recruitment";
import { careFor, careObstacle, coursePoints, outingCost, wageGap, type CareObstacle } from "../../engine/people";
import { currentStaff } from "../../engine/staffing";
import { toCents } from "../../engine/money";
import { useGameStore } from "../../store/gameStore";
import type { Employee } from "../../types/game";
import type { CareId } from "../../types/people";
import { formatDate, formatMoney, formatPercent } from "../format";
import { useGame } from "../useGame";

const { care } = recruitment;

function explain(obstacle: CareObstacle): string {
  switch (obstacle.kind) {
    case "wait":
      return `De nouveau possible le ${formatDate(obstacle.until)}`;
    case "cash":
      return "Pas assez d'argent en banque";
    case "energy":
      return "Vous manquez d'énergie";
    case "absent":
      return "Pas disponible en ce moment";
    case "mastered":
      return "N'a plus rien à apprendre en formation";
  }
}

interface CareButtonProps {
  readonly id: CareId;
  readonly employeeId: string | null;
  readonly label: string;
  readonly detail: string;
}

function CareButton({ id, employeeId, label, detail }: CareButtonProps) {
  const { game, config } = useGame();
  const act = useGameStore((state) => state.act);
  const obstacle = careObstacle(game, id, employeeId, config);
  return (
    <button
      type="button"
      disabled={obstacle !== null}
      onClick={() => act((state, engine) => careFor(state, id, employeeId, engine))}
      className="min-h-14 w-full rounded-md border border-[#9fb0aa] px-3 py-2 text-left active:bg-accent-soft disabled:border-line disabled:bg-paper"
    >
      <span className={`block text-[15px] font-semibold ${obstacle === null ? "text-accent" : "text-muted"}`}>{label}</span>
      <span className="block text-sm leading-snug text-muted">{obstacle === null ? detail : explain(obstacle)}</span>
    </button>
  );
}

/** Ce que le patron peut faire pour une personne. */
export function CareSection({ employee }: { readonly employee: Employee }) {
  const { game, config } = useGame();
  if (employee.endsOn !== null || employee.startsOn > game.currentDate) return null;
  const { coffee, raise, course } = care;
  const gap = wageGap(game, employee, config);
  return (
    <>
      <h3 className="mt-4 mb-2 text-[15px] font-bold">Prendre soin</h3>
      {gap >= 0.02 && (
        <p className="mb-2 rounded-md bg-warn-soft px-3 py-2 text-sm leading-snug text-warn">
          Salaire {formatPercent(gap)} sous son niveau de métier. La demande d'augmentation viendra.
        </p>
      )}
      <div className="mb-4 grid gap-2">
        <CareButton id="coffee" employeeId={employee.id} label="Prendre un café ensemble" detail={`Moral +${coffee.morale}, énergie −${coffee.energy}`} />
        <CareButton
          id="course"
          employeeId={employee.id}
          label="Payer une formation"
          detail={`Métier +${coursePoints(employee.skill)}, ${formatMoney(toCents(course.cost))} HTVA et ${course.days} jours d'absence payés`}
        />
        <CareButton id="raise" employeeId={employee.id} label={`Augmenter de ${formatPercent(raise.rate)}`} detail={`Moral +${raise.morale}. Définitif, bien sûr.`} />
      </div>
    </>
  );
}

/** Repas avec toute l'équipe. */
export function TeamOuting() {
  const { game } = useGame();
  if (currentStaff(game).length === 0) return null;
  return (
    <div className="my-2">
      <CareButton id="outing" employeeId={null} label="Inviter l'équipe au restaurant" detail={`Moral de tous +${care.outing.morale}, ${formatMoney(outingCost(game))}. La TVA du resto ne se récupère pas.`} />
    </div>
  );
}
