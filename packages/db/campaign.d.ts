export type StudentLink = { studentId: string; role: string; source: string; school: string };
export function normalizeButton(value: unknown): string;
export function phoneDigits(input: unknown): string;
export function prepareAudience<T extends { phoneNumber: string; links?: StudentLink[] }>(
    rows: T[],
): { people: (T & { links: StudentLink[]; shared: boolean })[]; invalid: number; repeats: number; shared: number };
export function placement(index: number, size: number): { wave: number; batch: number; sequence: number };
