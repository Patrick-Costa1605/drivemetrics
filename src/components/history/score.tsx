/** A palavra diz o patamar: nunca só a cor nem só o número. */
export function grade(score: number) {
  return score >= 75 ? 'Suave' : score >= 55 ? 'Média' : 'Brusca';
}

export function ScoreBadge({ score, large }: { score: number | null; large?: boolean }) {
  const g = score === null ? null : grade(score);
  return (
    <span
      className={`flex shrink-0 flex-col items-center justify-center rounded-ui leading-none ${large ? 'size-24' : 'h-16 w-18'} ${g ? 'border-2 border-accent' : 'border border-line-strong text-muted'}`}
    >
      {g ? (
        <>
          <span className="whitespace-nowrap">
            <b className={large ? 'text-4xl' : 'text-2xl'}>{score}</b>
            <span className="text-xs text-muted">/100</span>
          </span>
          <span className={`mt-1 font-bold ${large ? 'text-base' : 'text-xs'}`}>{g}</span>
        </>
      ) : (
        <>
          <b className="text-2xl">—</b>
          <span className="mt-1 text-xs">sem score</span>
        </>
      )}
    </span>
  );
}

export function SimTag() {
  return <span className="ml-2 rounded-ui border border-warn px-1 align-middle text-xs font-bold text-warn">sim</span>;
}
