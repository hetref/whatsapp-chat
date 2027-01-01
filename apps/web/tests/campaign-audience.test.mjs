import { test } from "node:test";
import assert from "node:assert/strict";
import {
  expandAudience,
  workbookAudience,
  simpleWorkbookAudience,
  reviewedAudience,
  simpleColumns,
} from "../lib/campaigns/audience.ts";
import { parseCsvText } from "../lib/campaigns/types.ts";

test("CSV separates main and alternate consent, handles NA and rejects malformed numbers", () => {
  const csv =
    "student_id,phone_number,alternate_phone,consent,evidence,alternate_consent,alternate_evidence\r\n" +
    'S1,9000000000,9000000001,Verified,"record, 1",Unknown,\r\nS2,9000000002,NA,Opted out,,,\r\nS3,bad,NA,Verified,record,,';
  const result = expandAudience(parseCsvText(csv).rows, "phone_number", "alternate_phone", "");
  assert.equal(result.people.length, 3);
  assert.equal(result.invalid, 1);
  const primary = result.people.find((p) => p.phoneNumber.endsWith("00"));
  assert.equal(primary.evidence, "record, 1");
  assert.equal(primary.customFields.alternate_phone, undefined);
  assert.equal(primary.customFields.evidence, undefined);
  assert.equal(result.people.find((p) => p.phoneNumber.endsWith("01")).evidence, "");
  assert.equal(result.people.find((p) => p.phoneNumber.endsWith("02")).excluded, true);
});

test("shared numbers retain both student references without student names", () => {
  const result = expandAudience(
    ["S1", "S2"].map((student_id) => ({
      student_id,
      student_name: "Private",
      phone: "9000000000",
      consent: "Verified",
      evidence: "ref",
      review: "Confirmed",
    })),
    "phone",
    "",
    "student_name",
  );
  assert.equal(result.people.length, 1);
  assert.equal(result.people[0].links.length, 2);
  assert.equal(result.people[0].contactName, "");
  assert.equal(result.people[0].customFields.student_name, undefined);
});

test("workbook selection, cap, held phones and mismatched IDs", () => {
  const summary = [];
  summary[22] = [null, null, 2, null, null, null, 1];
  const phones = [
    ["Phone ID"],
    ...["P1", "P2", "P3"].map((key, i) => [
      key,
      "+91900000000" + i,
      "School",
      "Main",
      1,
      "Verified",
      "ref",
      "Single",
      null,
      null,
      i ? 2 : 1,
      i === 2 ? "Queued" : "Unsent",
    ]),
  ];
  const links = [
    ["Phone ID", "Mobile", "Student ID"],
    ...phones.slice(1).map(([key, phone], i) => [key, phone, "S" + i, "Private", "School", "Main", "B2"]),
  ];
  const selected = workbookAudience(phones, links, summary);
  assert.equal(selected.length, 2);
  assert.equal(selected[0].student_name, "Private");
  assert.equal(expandAudience(selected, "phone_number", "", "").people.filter((p) => p.evidence).length, 1);
  phones[3][11] = "Unsent";
  assert.throws(() => workbookAudience(phones, links, summary), /cap/);
  links[1][1] = "9000000009";
  assert.throws(() => workbookAudience(phones, links), /agree/);
});

test("workbook imports student_name, blanks NA placeholders, and strips shared phone names", () => {
  const phones = [
    ["Phone ID", "Mobile", "School", "Role", "Students", "Consent", "Evidence ref", "Link review"],
    ["P1", "+919000000001", "School", "Main", 1, "Verified", "ref1", "Single"],
    ["P2", "+919000000002", "School", "Main", 1, "Verified", "ref2", "Single"],
    ["P3", "+919000000003", "School", "Main", 2, "Verified", "ref3", "Confirmed"],
  ];
  const links = [
    ["Phone ID", "Mobile", "Student ID", "Student name", "School", "Role", "Source"],
    ["P1", "+919000000001", "S1", "Aruhina Mondal", "School", "Main", "B2"],
    ["P2", "+919000000002", "S2", "NA", "School", "Main", "B3"],
    ["P3", "+919000000003", "S3", "First Child", "School", "Main", "B4"],
    ["P3", "+919000000003", "S4", "Second Child", "School", "Main", "B5"],
  ];
  const rows = workbookAudience(phones, links);
  assert.equal(rows[0].student_name, "Aruhina Mondal");
  assert.equal(rows[1].student_name, "");
  assert.equal(rows[2].student_name, "");
  assert.equal(rows[3].student_name, "");
  const expanded = expandAudience(rows, "phone_number", "", "").people;
  assert.equal(expanded.find((p) => p.phoneNumber === "919000000001").customFields.student_name, "Aruhina Mondal");
  assert.equal(expanded.find((p) => p.phoneNumber === "919000000002").customFields.student_name, "");
  assert.equal(expanded.find((p) => p.phoneNumber === "919000000003").customFields.student_name, undefined);
});
test("one-tab workbook preserves mapping and never assumes permission for a second phone", () => {
  const rows = simpleWorkbookAudience([simpleColumns, ["Demo", 9000000000, "9000000001"], [null, "9000000001", null]]);
  const { people } = expandAudience(rows, "phone_number", "alternate_phone", "");
  assert.equal(people.length, 2);
  assert.equal(people[0].customFields.student_name, "Demo");
  assert.equal(people[1].customFields.student_name, undefined);
  assert.equal(people[1].links.length, 2);
  assert.equal(people[1].shared, true);
  const [main, shared] = reviewedAudience(people, { 919000000000: "ref" });
  assert.equal(main.evidence, "ref");
  assert.equal(shared.evidence, "");
  assert.equal(shared.confirmed, false);
  assert.throws(() => simpleWorkbookAudience([simpleColumns, ["Demo", 9000000000, "bad"]]), /row 2/);
  assert.throws(() => simpleWorkbookAudience([["name", "phone"]]), /student_name/);
});
