export function captureCampaignEvents(raw: string | Buffer, signature: string | null): Promise<boolean>;
export function reserveTemplateSlot(userId: string, senderId: string, phone: string): Promise<string | null>;
