/**
 * Fetches WhatsApp media URLs and handles S3 uploads for incoming media messages.
 * Extracted from route.ts to keep media-specific logic isolated.
 */

import { downloadAndUploadToS3 } from "@/lib/aws-s3";
import { incrementStorageUsed } from "@/lib/plan-limits";

/**
 * Retrieves the temporary download URL for a WhatsApp media object via the Graph API.
 */
export async function getWhatsAppMediaUrl(
  mediaId: string,
  accessToken: string,
  apiVersion: string
): Promise<string | null> {
  try {
    if (!accessToken) {
      console.error("[Webhook] WhatsApp access token not provided for media fetch");
      return null;
    }

    const res = await fetch(
      `https://graph.facebook.com/${apiVersion}/${mediaId}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    if (!res.ok) {
      console.error("[Webhook] Failed to get media info:", await res.text());
      return null;
    }

    const info = await res.json();
    return info.url as string;
  } catch (err) {
    console.error("[Webhook] Error getting WhatsApp media URL:", err);
    return null;
  }
}

/**
 * Downloads a WhatsApp media file, uploads it to S3, and updates the storage quota.
 * Returns true when the upload succeeded.
 */
export async function uploadMediaToS3(params: {
  mediaData: Record<string, unknown>;
  cleanPhone: string;
  accessToken: string;
  apiVersion: string;
  businessOwnerId: string;
}): Promise<boolean> {
  const { mediaData, cleanPhone, accessToken, apiVersion, businessOwnerId } = params;
  if (!mediaData.id || !accessToken) return false;

  try {
    const whatsappMediaUrl = await getWhatsAppMediaUrl(
      mediaData.id as string,
      accessToken,
      apiVersion
    );
    if (!whatsappMediaUrl) return false;

    // Only upload numeric IDs (genuine WhatsApp media object IDs)
    if (!/^\d+$/.test(mediaData.id as string)) return false;

    const uploadedBytes = await downloadAndUploadToS3(
      whatsappMediaUrl,
      cleanPhone,
      mediaData.id as string,
      (mediaData.mime_type as string) || "application/octet-stream",
      accessToken
    );

    if (uploadedBytes > 0) {
      await incrementStorageUsed(businessOwnerId, uploadedBytes);
      return true;
    }
  } catch (err) {
    console.error("[Webhook] Error processing media upload:", err);
  }

  return false;
}
