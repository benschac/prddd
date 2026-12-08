import type { TaskId } from "@prddd/contract";
import { Number, Order } from "effect";

/**
 * One collator for every comparison: `String.localeCompare` with options builds a new one each
 * call, and sorting the stacks of a large plan compares task ids thousands of times a render.
 */
const collator = new Intl.Collator(["en"], { numeric: true });

/** Orders task ids by their number, so `t2` comes before `t10`. */
export const TaskIdOrder: Order.Order<TaskId> = Order.make((self, that) =>
  Number.sign(collator.compare(self, that)),
);
