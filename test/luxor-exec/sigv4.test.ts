import { describe, expect, it } from "vitest";
import { regionOfFunctionUrl, signV4 } from "../../src/luxor/sigv4";

describe("SigV4", () => {
  it("matches the published AWS example (IAM ListUsers, 2015-08-30)", async () => {
    // https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html
    const h = await signV4({
      method: "GET", url: "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08",
      headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" }, body: "",
      region: "us-east-1", service: "iam", now: new Date("2015-08-30T12:36:00Z"),
      creds: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" },
    });
    expect(h["authorization"]).toBe("AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7");
    expect(h["x-amz-date"]).toBe("20150830T123600Z");
    expect(h["host"]).toBeUndefined();
  });
  it("adds the session token to the signed headers when present", async () => {
    const h = await signV4({ method: "POST", url: "https://abc.lambda-url.us-east-1.on.aws/", headers: { "content-type": "application/json" }, body: "{}", region: "us-east-1", service: "lambda", now: new Date("2026-12-13T05:00:00Z"), creds: { accessKeyId: "AKIA", secretAccessKey: "s", sessionToken: "tok" } });
    expect(h["authorization"]).toContain("SignedHeaders=content-type;host;x-amz-date;x-amz-security-token");
    expect(h["x-amz-security-token"]).toBe("tok");
  });
  it("reads the region from a function URL host only", () => {
    expect(regionOfFunctionUrl("abcd1234.lambda-url.us-east-1.on.aws")).toBe("us-east-1");
    expect(regionOfFunctionUrl("evil.example.com")).toBeNull();
    expect(regionOfFunctionUrl("x.lambda-url.us-east-1.on.aws.evil.com")).toBeNull();
  });
});
