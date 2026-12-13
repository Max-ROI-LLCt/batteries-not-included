import { describe, expect, it } from "vitest";
import { APIError } from "@linqapp/sdk";
import { classifyError } from "../../src/linq/sender";

const err = (status: number | undefined, code?: number) =>
  APIError.generate(status, code === undefined ? undefined : { error: { status, code, message: "x" }, success: false }, "x", new Headers());

describe("classifyError", () => {
  it("treats 403 + 2024 as an opt-out to honour, never retry", () => {
    expect(classifyError(err(403, 2024))).toMatchObject({ kind: "optout", status: 403, code: 2024 });
  });
  it("treats other 403s as permanent", () => {
    expect(classifyError(err(403, 2008))).toMatchObject({ kind: "permanent" });
  });
  it.each([408, 409, 429, 500, 502, 503])("retries %i", (s) => expect(classifyError(err(s))).toMatchObject({ kind: "retryable" }));
  it.each([400, 401, 404, 422])("does not retry %i", (s) => expect(classifyError(err(s))).toMatchObject({ kind: "permanent" }));
  it("retries a connection error (no status), and unknown thrown values", () => {
    expect(classifyError(err(undefined))).toMatchObject({ kind: "retryable", status: null });
    expect(classifyError(new Error("boom"))).toMatchObject({ kind: "retryable" });
  });
});
