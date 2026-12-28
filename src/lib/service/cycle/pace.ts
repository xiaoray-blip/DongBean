// Recognise only a positive, unambiguous prefix of an explicit service goal.
// Do not remove negatives, postponed actions or qualifiers inside material.
export function goalPace(raw:string){
  const m=/^(?:请)?(尽快|马上|立刻|立即给我结果|直接给我结果)[，,\s]*/.exec(raw.trim());
  if(!m)return {goal:raw};
  return {pace:m[1].endsWith("结果")?"now" as const:"quick" as const,goal:raw.trim().slice(m[0].length)};
}
