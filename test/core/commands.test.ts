import { describe, expect, it } from "vitest";
import { parseCommand } from "../../src/core";

describe("parseCommand", () => {
  const table: [string, unknown][] = [
    ["STOP", { type: "stop" }],
    ["stop.", { type: "stop" }],
    ["  Unsubscribe ", { type: "stop" }],
    ["START", { type: "start" }],
    ["hello", { type: "start" }],
    ["DELETE", { type: "delete" }],
    ["delete my data", { type: "delete" }],
    ["HELP", { type: "help" }],
    ["list", { type: "list" }],
    ["What do I need?", { type: "list" }],
    ["SHOP", { type: "shop" }],
    ["shopping list", { type: "shop" }],
    ["what do I need to buy", { type: "shop" }],
    ["TONIGHT", { type: "tonight" }],
    ["what to do tonight!", { type: "tonight" }],
    ["BOARD", { type: "board" }],
    ["CHECK", { type: "check", arg: "" }],
    ["check robo-pup", { type: "check", arg: "robo-pup" }],
    ["DONE charging the tablet", { type: "done", ref: "charging the tablet" }],
    ["I finished the assembly", { type: "done", ref: "the assembly" }],
    ["i finished assembly", { type: "done", ref: "assembly" }],
    ["REMOVE 2", { type: "remove", ref: "2" }],
    ["remove the robot dog", { type: "remove", ref: "the robot dog" }],
    ["delete 2", { type: "remove", ref: "2" }],
    ["I have 12 AA", { type: "have", qty: 12, item: "aa", mode: "set" }],
    ["I have 12 AA batteries", { type: "have", qty: 12, item: "aa batteries", mode: "set" }],
    ["I've got 4 AAA", { type: "have", qty: 4, item: "aaa", mode: "set" }],
    ["I got 4 more AAA", { type: "have", qty: 4, item: "aaa", mode: "add" }],
    ["I bought 4 AA", { type: "have", qty: 4, item: "aa", mode: "add" }],
    ["I have no AA", { type: "have", qty: 0, item: "aa", mode: "set" }],
    ["I have a Phillips screwdriver", { type: "have_tool", item: "phillips screwdriver" }],
    ["I have 99999999 AA", { type: "unknown" }],
    ["", { type: "unknown" }],
    ["thanks!", { type: "unknown" }],
    ["please don't stop", { type: "unknown" }],
  ];
  it.each(table)("%j", (input, expected) => {
    expect(parseCommand(input)).toEqual(expected);
  });
});
