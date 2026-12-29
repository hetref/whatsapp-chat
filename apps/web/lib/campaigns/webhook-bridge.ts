export function parseCampaignRecipientIdFromToken(
  flowToken: string | null | undefined
): string | null {
  if (!flowToken || typeof flowToken !== "string") return null;
  const match = flowToken.match(
    /^cmp_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_/i
  );
  return match ? match[1] : null;
}
