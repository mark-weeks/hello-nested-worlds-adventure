import { expect, it } from "vitest";
import { joinedTurns } from "../speech.js";

const turn = (key, properties) => ({ key, text: "Question " + key,
  reply: { kind: "reply", line: "Local " + key, ...properties } });
const record = id => ({ id, message: "Saved " + id, response: "Answer " + id, ai: true });

it("keeps temporary replies in order without reviving missing records or failed sends", () => {
  const sent = [
    turn(1, { temporary: true }), turn(2, { temporary: true }), turn(3, { turnId: 30 }),
    turn(4, { turnId: 40 }), turn(5, { kind: "retry" }), turn(6, { temporary: true }),
  ];
  const answered = new Set(sent.map(t => t.key));
  expect(joinedTurns(null, sent, answered)).toEqual([]);
  const rows = joinedTurns([record(10), record(30)], sent, answered);
  expect(rows.map(t => t.reply.line)).toEqual(["Answer 10", "Local 1", "Local 2", "Answer 30", "Local 6"]);
  expect(rows[3].reply.disclosure).toBe("AI-generated reply");
});

it("bounds a mixed thread and keeps a send that raced the history read exactly once", () => {
  const history = Array.from({ length: 20 }, (_, i) => record(i + 1));
  const sent = [turn(1, { temporary: true }), turn(2, { turnId: 19 }), turn(3, { turnId: 20 })];
  const rows = joinedTurns(history, sent, new Set([1, 2]));
  expect(rows).toHaveLength(20);
  expect(rows[0].text).toBe("Saved 2");
  expect(rows.slice(-3).map(t => t.reply.line)).toEqual(["Local 1", "Answer 19", "Local 3"]);
});
