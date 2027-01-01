import { prepareAudience, phoneDigits } from "@repo/db/campaign";

type Row = Record<string, string>;
export function expandAudience(rows: Row[], main: string, alternate: string, name: string) {
  const entries = rows.flatMap((raw, index) => {
    const customFields = { ...raw };
    for (const k of [main, alternate, "evidence", "alternate_evidence", "consent", "alternate_consent", "review"])
      delete customFields[k];
    const studentId = raw.student_id || raw["Student ID"] || "Row-" + (index + 2);
    return [main, alternate].flatMap((column, i) => {
      if (!column) return [];
      const number = (raw[column] || "").trim();
      if (i && /^(n\/?a|-)?$/i.test(number)) return [];
      const role = i || raw.contact_role === "Alternate" ? "Alternate" : "Main";
      const prefix = i ? "alternate_" : "";
      const consent = raw[prefix + "consent"]?.toLowerCase();
      const evidence = consent === "verified" ? raw[prefix + "evidence"]?.trim() : "";
      return [
        {
          id: "row_" + index + "_" + i,
          phoneNumber: number,
          contactName: raw[name] || raw.parent_name || "",
          customFields,
          isValid: Boolean(phoneDigits(number)),
          evidence: evidence || "",
          confirmed: raw.review === "Confirmed",
          excluded: consent === "opted out" || raw.review === "Blocked",
          links: [
            {
              studentId,
              role,
              source: raw.source || column + " row " + (index + 2),
              school: raw.school || raw.School || "",
            },
          ],
        },
      ];
    });
  });
  const result = prepareAudience(entries);
  return { ...result, invalidRows: entries.filter((row) => !row.isValid) };
}

// The workbook links every phone ID to a role, even when several students share a phone.
export function workbookAudience(phones: unknown[][], links: unknown[][], summary?: unknown[][]) {
  const rows: Row[] = [];
  const selected = summary?.[22]?.[2];
  const cap = Number(summary?.[22]?.[6]);
  const subset = selected !== null && selected !== undefined && selected !== "";
  const eligiblePhones = new Set<string>();
  const recipients = new Map(phones.slice(1).map((row) => [String(row[0]), row]));
  if (
    !recipients.size ||
    recipients.size !== phones.length - 1 ||
    phones[0]?.[0] !== "Phone ID" ||
    links[0]?.[2] !== "Student ID"
  )
    throw Error("Choose the cleaned workbook with Recipients and Links tabs.");
  const seen = new Set<string>();
  for (const link of links.slice(1)) {
    const key = String(link[0]),
      p = recipients.get(key);
    if (
      !p ||
      !link[2] ||
      !["Main", "Alternate"].includes(String(link[5])) ||
      !phoneDigits(p[1]) ||
      phoneDigits(p[1]) !== phoneDigits(link[1])
    )
      throw Error("Phone IDs and numbers must agree across Recipients and Links.");
    seen.add(key);
    if (subset && String(p[10] ?? "") !== String(selected)) continue;
    const eligible = p[11] === "Unsent" && !p[12];
    if (eligible && p[5] === "Verified" && p[6] && p[7] !== "Blocked" && (Number(p[4]) === 1 || p[7] === "Confirmed"))
      eligiblePhones.add(key);
    const rawStudentName = Number(p[4]) > 1 ? "" : String(link[3] ?? "").trim();
    const studentName = /^(?:n\/?a|-)$/i.test(rawStudentName) ? "" : rawStudentName;
    rows.push({
      phone_number: String(p[1]),
      student_id: String(link[2]),
      student_name: studentName,
      school: String(link[4] || ""),
      recipient_id: key,
      contact_role: String(link[5]),
      source: String(link[6]),
      consent: eligible ? String(p[5]) : "Already assigned",
      evidence: String(p[6] || ""),
      review: String(p[7]),
    });
  }
  if (seen.size !== recipients.size) throw Error("Missing student links. Check the workbook.");
  if (subset && (!Number.isInteger(cap) || cap < 1 || eligiblePhones.size > cap))
    throw Error("The selected workbook batch exceeds its cap or has no valid cap.");
  if (!rows.length) throw Error("No phone records match the selected workbook batch.");
  return rows;
}
export const simpleColumns = ["student_name", "phone_number", "alternate_phone"];

export function simpleWorkbookAudience(table: unknown[][]) {
  const [headers, ...data] = table;
  if (
    !headers ||
    headers.length !== 3 ||
    simpleColumns.some((key, i) => key !== String(headers[i]).trim().toLowerCase())
  )
    throw Error("Use student_name, phone_number, alternate_phone in that order on one sheet.");
  return data.map((values, i) => {
    const [name, main, alt] = simpleColumns.map((_, j) => String(values[j] ?? "").trim());
    if (!phoneDigits(main) || (!/^(n\/?a|-)?$/i.test(alt) && !phoneDigits(alt)))
      throw Error("Check the phone numbers in row " + (i + 2) + ". Keep missing alternates blank.");
    return { student_name: /^(n\/?a|-)$/i.test(name) ? "" : name, phone_number: main, alternate_phone: alt };
  });
}

// Operator-confirmed evidence is bound to each number, never inferred from a student or sibling.
export function reviewedAudience<
  T extends { phoneNumber: string; evidence: string; confirmed: boolean; excluded: boolean; shared: boolean },
>(rows: T[], references: Record<string, string>) {
  return rows.map((row) => {
    const proof = references[row.phoneNumber]?.trim();
    return !proof || row.excluded ? row : { ...row, evidence: proof, confirmed: true };
  });
}
