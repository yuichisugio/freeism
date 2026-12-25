import { cn } from "@heroui/react";

const MARK_SIZES = {
  sm: "size-5.5 text-[11px]",
  md: "size-7 text-[13px]",
  lg: "size-11 text-lg",
};

/**
 * 評価軸と利用者の印。頭文字を、IDから計算した色の円に置く。
 * 色は目印にだけ使うため、読み上げの対象にせず、名前を必ず添える。
 */
export function IdentityMark({
  id,
  name,
  size = "md",
}: {
  id: string;
  /** 評価軸を公開していなければ`null`とする。 */
  name: string | null;
  size?: keyof typeof MARK_SIZES;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center rounded-full leading-none font-bold",
        MARK_SIZES[size],
      )}
      style={{
        background: `oklch(var(--identity-mark) ${calculateHue(id)})`,
        color: `oklch(var(--identity-mark-text) ${calculateHue(id)})`,
      }}
    >
      {name ? Array.from(name)[0] : "・"}
    </span>
  );
}

/** オークションで使う評価軸と、割合の重み。 */
export interface WeightedCriterion {
  evaluationCriterionId: string;
  name: string | null;
  weight: number;
}

/** 評価軸の割合の帯。割合は、`CriterionRatio`の文でも必ず示す。 */
export function CriterionBar({ criteria }: { criteria: WeightedCriterion[] }) {
  return (
    <div aria-hidden="true" className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
      {criteria.map(({ evaluationCriterionId, weight }) => (
        <span
          className="min-w-[3px]"
          key={evaluationCriterionId}
          style={{
            flex: weight,
            background: `oklch(var(--identity-bar) ${calculateHue(evaluationCriterionId)})`,
          }}
        />
      ))}
    </div>
  );
}

/** 評価軸の名前・ID・割合の文。非公開の評価軸は、IDだけを示す。 */
export function CriterionRatio({ criteria }: { criteria: WeightedCriterion[] }) {
  return (
    <ul className="flex flex-wrap gap-x-3 text-[13px]">
      {criteria.map(({ evaluationCriterionId, name, weight }) => (
        <li className="wrap-anywhere" key={evaluationCriterionId}>
          {name} <code className={cn(name && "text-muted")}>{evaluationCriterionId}</code>
          {criteria.length > 1 && <span className="tabular-nums"> {weight}</span>}
        </li>
      ))}
    </ul>
  );
}

// --------------------------------------------------

/** IDから色相を計算する。同じ対象は、どの画面でも同じ色になる。 */
function calculateHue(id: string): number {
  let hash = 0;
  for (const character of id) hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  return hash % 360;
}
