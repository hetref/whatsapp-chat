// Pure functions shared by the browser preview and API.
export function normalizeButton(value) {
    return String(value ?? '')
        .trim()
        .toLowerCase()
        .replace(/[-_\s]+/g, ' ');
}

export function phoneDigits(input) {
    const raw = String(input ?? '').trim();
    if (!/^\+?[\d ()-]+$/.test(raw)) return '';
    const digits = raw.replace(/\D/g, '');
    if (/^[6-9]\d{9}$/.test(digits)) return '91' + digits;
    if (digits.startsWith('91') && !/^91[6-9]\d{9}$/.test(digits)) return '';
    return /^\+?[1-9]\d{6,14}$/.test(digits) && (raw.startsWith('+') || digits.length > 10) ? digits : '';
}

export function prepareAudience(rows) {
    const byPhone = new Map();
    let invalid = 0,
        repeats = 0;
    for (const row of rows) {
        const phoneNumber = phoneDigits(row.phoneNumber);
        if (!phoneNumber) {
            invalid++;
            continue;
        }
        const current = byPhone.get(phoneNumber);
        const rec = current || { ...row, phoneNumber, links: [] };
        if (current) {
            repeats++;
            rec.excluded ||= row.excluded;
            rec.confirmed &&= row.confirmed;
            if (!row.evidence) rec.evidence = '';
        }
        for (const link of row.links || []) {
            const studentId = String(link.studentId || '').trim();
            const role = link.role === 'Alternate' ? 'Alternate' : 'Main';
            if (studentId && !rec.links.some((l) => l.studentId === studentId && l.role === role)) {
                rec.links.push({
                    studentId,
                    role,
                    source: String(link.source || ''),
                    school: String(link.school || ''),
                });
            }
        }
        rec.shared = new Set(rec.links.map((l) => l.studentId)).size > 1;
        if (rec.shared) {
            rec.contactName = '';
            rec.customFields = {
                recipient_id: rec.customFields?.recipient_id || '',
                school: rec.links.every((l) => l.school === rec.links[0].school) ? rec.links[0].school : '',
            };
        }
        byPhone.set(phoneNumber, rec);
    }
    const people = [...byPhone.values()].sort((a, b) => priority(a) - priority(b));
    return { people, invalid, repeats, shared: people.filter((r) => r.shared).length };
}

function priority(row) {
    return row.shared ? 2 : row.links[0]?.role === 'Alternate' ? 1 : 0;
}

// One logical campaign, with a separate approval boundary after each wave.
export function placement(index, size) {
    const wave = index < 25 ? 1 : index < 75 ? 2 : 3 + Math.floor((index - 75) / 100);
    const offset = wave === 1 ? 0 : wave === 2 ? 25 : 75 + (wave - 3) * 100;
    return { sequence: index + 1, wave, batch: Math.floor((index - offset) / size) + 1 };
}
