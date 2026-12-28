import {useState} from "react";
import {correctRecall, type Card} from "../../lib/serviceDesk";

type Props = {
  card: Card;
  next?: Card;
  select: (card?: Card) => void;
  attempted: Set<string>;
  onCorrect: (firstAttempt: boolean) => void;
  assistance?:string;
  onMiss:()=>void;
};

// Input and feedback reset with each card. Attempt history belongs to the
// reading session, so going back to a question cannot create new evidence.
export function Recall({card, next, select, attempted, onCorrect, assistance, onMiss}: Props) {
  const [guess, answer] = useState("");
  const [correct, setCorrect] = useState<boolean>();

  function check() {
    if (correct || !guess.trim()) return;
    const good = correctRecall(guess, card.key);
    const id = JSON.stringify([card.excerpt, card.key]);
    const first = !attempted.has(id);
    attempted.add(id);
    setCorrect(good);
    if (good) onCorrect(first);
    else onMiss();
  }

  return <div data-service-quiz="">
    <div className="sd-line">
      <h2>回忆一下，空格里是什么？</h2>
      <button className="sd-link" onClick={() => select()}>回到原文</button>
    </div>
    <blockquote>{card.front}</blockquote>
    <form className="sd-actions" onSubmit={e => { e.preventDefault(); check(); }}>
      <input autoFocus data-service-answer="" aria-label="你的答案" maxLength={64}
        placeholder="填入原文中的词" value={guess} disabled={correct} onChange={e => answer(e.target.value)}/>
      {correct ?
        <button type="button" className="sd-primary" onClick={() => select(next)}>{next ? "下一题" : "继续阅读"}</button> :
        <button type="submit" className="sd-primary" data-service-check="" disabled={!guess.trim()}>核对答案</button>}
    </form>
    <p role="status">{correct === undefined ? "" : correct ? "答对了" : "和摘录不一致，再试一次。"}</p>
    {!correct&&assistance&&<p className="sd-assist-help" data-assist-scaffold="">{assistance}</p>}
    {correct && <p>{card.excerpt}</p>}
  </div>;
}
