type Entry = {role: "user" | "assistant"; localOnly?: boolean; memoryUsed?: boolean};

// An error or a tool message can appear between the question and its answer.
// If any part of the exchange was local, omit the entire exchange.
export function shareableMessages<T extends Entry>(messages: readonly T[]): T[] {
  const kept: T[] = [];
  let begin = 0, blocked = false;
  for (const message of messages) {
    if (message.role === "user") {
      begin = kept.length;
      blocked = false;
    }
    if (message.localOnly || message.memoryUsed) {
      kept.length = begin;
      blocked = true;
    }
    if (!blocked) kept.push(message);
  }
  return kept;
}
