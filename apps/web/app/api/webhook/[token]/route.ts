import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { Prisma, prisma } from '@/lib/prisma';
import { downloadAndUploadToS3 } from '@/lib/aws-s3';
import { incrementStorageUsed, checkSubscriptionActive } from '@/lib/plan-limits';
import { getOrCreateUser } from '@/lib/user-sync';

export const runtime = 'nodejs';

// TypeScript interfaces for webhook payload
interface WhatsAppContact {
  wa_id: string;
  profile?: {
    name: string;
  };
}

interface MediaInfo {
  id: string;
  mime_type: string;
  sha256: string;
  filename?: string;
  caption?: string;
  voice?: boolean;
}

interface WhatsAppReaction {
  message_id: string;
  emoji?: string;
}

interface WhatsAppMessage {
  id: string;
  from: string;
  timestamp: string;
  type: 'text' | 'image' | 'document' | 'audio' | 'video' | 'sticker' | 'reaction' | 'button' | 'interactive';
  context?: {
    id?: string;
  };
  text?: {
    body: string;
  };
  image?: MediaInfo;
  document?: MediaInfo;
  audio?: MediaInfo;
  video?: MediaInfo;
  sticker?: MediaInfo;
  reaction?: WhatsAppReaction;
  button?: {
    text: string;
    payload?: string;
  };
  interactive?: {
    type: string;
    button_reply?: {
      id: string;
      title: string;
    };
    list_reply?: {
      id: string;
      title: string;
      description?: string;
    };
    nfm_reply?: {
      name: string;
      body: string;
      response_json: string;
    };
  };
}

function normalizeReactions(raw: unknown): Array<{ emoji: string; from: string; timestamp: string }> {
  if (!raw) return [];
  let list: unknown = raw;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  if (Array.isArray(list)) {
    return (list as Array<{ emoji?: unknown; from?: unknown; timestamp?: unknown }>)
      .map((entry) => ({
        emoji: String(entry?.emoji || ''),
        from: String(entry?.from || ''),
        timestamp: String(entry?.timestamp || ''),
      }))
      .filter((entry) => entry.emoji && entry.from);
  }
  return [];
}

async function upsertMessageReaction(params: {
  userId: string;
  messageId: string;
  emoji: string;
  from: string;
  timestamp: string;
}) {
  let message = await prisma.message.findUnique({
    where: { id: params.messageId },
    select: { id: true, userId: true, reactions: true },
  });

  if (!message) {
    message = await prisma.message.findFirst({
      where: { id: params.messageId, userId: params.userId },
      select: { id: true, userId: true, reactions: true },
    });
  }

  if (!message) {
    return { updated: false, reason: 'not_found' as const };
  }

  const current = normalizeReactions(message.reactions);
  const cleanSenderPhone = params.from.replace(/\D/g, '');
  const filtered = current.filter((reaction) => {
    const rFromClean = String(reaction.from || '').replace(/\D/g, '');
    if (cleanSenderPhone && rFromClean === cleanSenderPhone) return false;
    if (reaction.from === params.from) return false;
    return true;
  });

  if (params.emoji) {
    filtered.push({ emoji: params.emoji, from: params.from, timestamp: params.timestamp });
  }

  await prisma.message.update({
    where: { id: message.id },
    data: { reactions: filtered },
  });

  return { updated: true };
}

const STATUS_RANK: Record<string, number> = {
  PENDING: 1,
  SENT: 2,
  DELIVERED: 3,
  READ: 4,
  FAILED: 5,
};

interface WebhookStatusItem {
  id?: string;
  status?: string;
  timestamp?: string;
  errors?: Array<{
    code?: number;
    title?: string;
    message?: string;
    error_data?: { details?: string };
  }>;
}

async function processStatusUpdate(statusItem: WebhookStatusItem) {
  const messageId = statusItem?.id;
  const rawStatus = statusItem?.status;
  const timestampSec = statusItem?.timestamp ? parseInt(statusItem.timestamp, 10) : null;
  const statusDate = timestampSec ? new Date(timestampSec * 1000) : new Date();

  if (!messageId || !rawStatus) return;

  const targetStatus = String(rawStatus).toUpperCase();
  if (!['SENT', 'DELIVERED', 'READ', 'FAILED'].includes(targetStatus)) return;

  const existing = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, status: true, deliveredAt: true },
  });

  if (!existing) {
    return;
  }

  const currentRank = STATUS_RANK[existing.status] || 0;
  const newRank = STATUS_RANK[targetStatus] || 0;

  if (newRank < currentRank && currentRank !== STATUS_RANK.FAILED) {
    return;
  }

  const updateData: Prisma.MessageUpdateInput = {};
  if (targetStatus === 'FAILED') {
    updateData.status = 'FAILED';
    if (Array.isArray(statusItem.errors) && statusItem.errors.length > 0) {
      const err = statusItem.errors[0];
      updateData.errorMessage = err.error_data?.details || err.message || err.title || `Error ${err.code}`;
    } else {
      updateData.errorMessage = 'Message delivery failed';
    }
  } else if (targetStatus === 'READ') {
    updateData.status = 'READ';
    updateData.isRead = true;
    updateData.readAt = statusDate;
    if (!existing.deliveredAt) {
      updateData.deliveredAt = statusDate;
    }
  } else if (targetStatus === 'DELIVERED') {
    updateData.status = 'DELIVERED';
    updateData.deliveredAt = statusDate;
  } else if (targetStatus === 'SENT') {
    updateData.status = 'SENT';
  }

  try {
    await prisma.message.update({
      where: { id: messageId },
      data: updateData,
    });
  } catch (e) {
    console.error(`[Webhook Status /:token] Error updating ${messageId}:`, e);
  }
}

/**
 * GET handler for WhatsApp webhook verification
 * WhatsApp calls this endpoint to verify user-specific webhook URLs.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token: webhookToken } = await params;
    const searchParams = request.nextUrl.searchParams;
    const mode = searchParams.get('hub.mode');
    const verifyToken = searchParams.get('hub.verify_token');
    const challenge = searchParams.get('hub.challenge');

    if (mode !== 'subscribe') {
      console.warn('[Webhook GET /:token] Invalid mode:', mode);
      return new NextResponse('Forbidden', { status: 403 });
    }

    if (!verifyToken) {
      console.warn('[Webhook GET /:token] No verify token provided');
      return new NextResponse('Forbidden', { status: 403 });
    }

    if (!webhookToken) {
      console.warn('[Webhook GET /:token] No webhook token in URL');
      return new NextResponse('Forbidden', { status: 403 });
    }

    // Find user by webhook token
    const settings = await prisma.userSettings.findFirst({
      where: { webhookToken: webhookToken },
      select: { id: true, verifyToken: true, webhookToken: true },
    });

    if (!settings) {
      console.error('[Webhook GET /:token] Webhook token not found');
      return new NextResponse('Forbidden', { status: 403 });
    }

    const cleanToken = (verifyToken || '').trim().replace(/^["']|["']$/g, '');
    const defaultToken = 'VAsDSKmdFNSDMvsdDOpk';
    const envVerifyToken = (
      process.env.META_WEBHOOK_VERIFY_TOKEN ||
      process.env.WHATSAPP_VERIFY_TOKEN ||
      process.env.VERIFY_TOKEN ||
      process.env.WEBHOOK_VERIFY_TOKEN ||
      defaultToken
    ).trim().replace(/^["']|["']$/g, '');

    const isEnvMatch = cleanToken === envVerifyToken || cleanToken === defaultToken;

    // Verify against user's verifyToken, webhookToken, or env token
    const isValidToken =
      settings.verifyToken === verifyToken ||
      settings.webhookToken === verifyToken ||
      settings.verifyToken === cleanToken ||
      settings.webhookToken === cleanToken ||
      isEnvMatch;

    if (!isValidToken) {
      console.warn('[Webhook GET /:token] Verify token mismatch');
      return new NextResponse('Forbidden', { status: 403 });
    }

    // Mark webhook as verified for this user
    await prisma.userSettings.update({
      where: { id: settings.id },
      data: {
        webhookVerified: true,
        updatedAt: new Date(),
      },
    });

    return new NextResponse(challenge, { status: 200 });
  } catch (error: unknown) {
    console.error('[Webhook GET /:token] Error in webhook verification:', error);
    return new NextResponse('Internal Server Error', { status: 500 });
  }
}

/**
 * Get media URL from WhatsApp API using user-specific access token
 */
async function getWhatsAppMediaUrl(
  mediaId: string,
  accessToken: string,
  apiVersion: string
): Promise<string | null> {
  try {
    if (!accessToken) {
      console.error('[Webhook /:token] Access token not provided');
      return null;
    }

    const mediaInfoResponse = await fetch(
      `https://graph.facebook.com/${apiVersion}/${mediaId}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    if (!mediaInfoResponse.ok) {
      console.error('[Webhook /:token] Failed to get media info:', await mediaInfoResponse.text());
      return null;
    }

    const mediaInfo = await mediaInfoResponse.json();
    return mediaInfo.url;
  } catch (error: unknown) {
    console.error('[Webhook /:token] Error getting WhatsApp media URL:', error);
    return null;
  }
}

/**
 * Process different message types and extract content
 */
function processMessageContent(message: WhatsAppMessage) {
  let content = '';
  const messageType = message.type;
  let mediaData = null;

  switch (message.type) {
    case 'text':
      content = message.text?.body || '';
      break;

    case 'button':
      content = message.button?.text || '[Button Response]';
      break;

    case 'interactive':
      if (message.interactive?.button_reply?.title) {
        content = message.interactive.button_reply.title;
      } else if (message.interactive?.list_reply?.title) {
        content = message.interactive.list_reply.title;
      } else if (message.interactive?.nfm_reply) {
        const nfm = message.interactive.nfm_reply;
        let parsedData: Record<string, unknown> | null = null;
        try {
          parsedData = JSON.parse(nfm.response_json);
        } catch {
          parsedData = null;
        }

        if (parsedData && typeof parsedData === 'object') {
          const entries = Object.entries(parsedData).filter(([k]) => k !== 'flow_token');
          if (entries.length > 0) {
            const formattedFields = entries
              .map(([k, v]) => `• ${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
              .join('\n');
            content = `📋 Flow Submission:\n${formattedFields}`;
          } else {
            content = nfm.body || 'Flow Completed';
          }
        } else {
          content = nfm.body || 'Flow Completed';
        }

        mediaData = {
          type: 'flow_response',
          flow_token: typeof parsedData?.flow_token === 'string' ? parsedData.flow_token : undefined,
          response_data: parsedData,
          raw_response: nfm.response_json,
        };
      } else {
        content = '[Interactive Response]';
      }
      break;

    case 'image':
      content = message.image?.caption || '[Image]';
      mediaData = {
        type: 'image',
        id: message.image?.id,
        mime_type: message.image?.mime_type,
        sha256: message.image?.sha256,
        caption: message.image?.caption,
      };
      break;

    case 'document':
      content = `[Document: ${message.document?.filename || 'Unknown'}]`;
      mediaData = {
        type: 'document',
        id: message.document?.id,
        mime_type: message.document?.mime_type,
        sha256: message.document?.sha256,
        filename: message.document?.filename,
      };
      break;

    case 'audio':
      content = message.audio?.voice ? '[Voice Message]' : '[Audio]';
      mediaData = {
        type: 'audio',
        id: message.audio?.id,
        mime_type: message.audio?.mime_type,
        sha256: message.audio?.sha256,
        voice: message.audio?.voice,
      };
      break;

    case 'video':
      content = message.video?.caption || '[Video]';
      mediaData = {
        type: 'video',
        id: message.video?.id,
        mime_type: message.video?.mime_type,
        sha256: message.video?.sha256,
        caption: message.video?.caption,
      };
      break;

    case 'sticker':
      content = '[Sticker]';
      mediaData = {
        type: 'sticker',
        id: message.sticker?.id,
        mime_type: message.sticker?.mime_type,
        sha256: message.sticker?.sha256,
      };
      break;

    default:
      content = `[Message: ${message.type}]`;
      console.warn('[Webhook /:token] Non-standard message type:', message.type);
  }

  return { content, messageType, mediaData };
}

/**
 * POST handler for incoming WhatsApp messages for a specific tenant token
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token: webhookToken } = await params;
    const body = await request.json();

    if (!webhookToken) {
      console.error('[Webhook POST /:token] No webhook token in URL');
      return new NextResponse('Forbidden', { status: 403 });
    }

    // Find user by webhook token (fallback)
    const tokenUserSettings = await prisma.userSettings.findFirst({
      where: { webhookToken: webhookToken },
      select: { id: true, accessToken: true, apiVersion: true, phoneNumberId: true, businessAccountId: true },
    });

    const entries = Array.isArray(body?.entry) ? body.entry : [];

    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      const wabaId = entry?.id ? String(entry.id) : null;

      for (const change of changes) {
        const value = change?.value;
        if (!value) continue;

        const messages: WhatsAppMessage[] = value.messages || [];
        const contacts: WhatsAppContact[] = value.contacts || [];

        // Process status updates (sent, delivered, read, failed)
        const statuses = Array.isArray(value.statuses) ? value.statuses : [];
        if (statuses.length > 0) {
          for (const s of statuses) {
            await processStatusUpdate(s);
          }
        }

        if (messages.length === 0) continue;

        // Resolve active profile for this incoming phone line:
        // Prioritize the user who currently has this phoneNumberId or WABA ID connected (newest updatedAt),
        // ensuring messages are always attributed to the current profile even after account reconnects.
        const phoneNumberIdStr = value.metadata?.phone_number_id ? String(value.metadata.phone_number_id) : null;

        let activeSettings = null;
        if (phoneNumberIdStr) {
          activeSettings = await prisma.userSettings.findFirst({
            where: { phoneNumberId: phoneNumberIdStr, accessToken: { not: null } },
            orderBy: { updatedAt: 'desc' },
            select: { id: true, accessToken: true, apiVersion: true, phoneNumberId: true, businessAccountId: true },
          });
        }

        if (!activeSettings && wabaId) {
          activeSettings = await prisma.userSettings.findFirst({
            where: { businessAccountId: wabaId, accessToken: { not: null } },
            orderBy: { updatedAt: 'desc' },
            select: { id: true, accessToken: true, apiVersion: true, phoneNumberId: true, businessAccountId: true },
          });
        }

        if (!activeSettings) {
          activeSettings = tokenUserSettings;
        }

        if (!activeSettings) {
          console.error('[Webhook POST /:token] No user settings found for incoming message:', {
            phoneNumberId: phoneNumberIdStr,
            wabaId,
            webhookToken: webhookToken?.substring(0, 8),
          });
          continue;
        }

        const businessOwnerId = activeSettings.id;
        const accessToken = activeSettings.accessToken;
        const apiVersion = activeSettings.apiVersion || 'v23.0';

        // Ensure user record exists in prisma.user
        await getOrCreateUser(businessOwnerId);

        // Auto-link phone number ID if received from Meta and not yet stored
        if (phoneNumberIdStr && activeSettings.phoneNumberId !== phoneNumberIdStr) {
          await prisma.userSettings.update({
            where: { id: businessOwnerId },
            data: { phoneNumberId: phoneNumberIdStr, updatedAt: new Date() },
          });
          activeSettings.phoneNumberId = phoneNumberIdStr;
        }

        // Check subscription status for analytics/logging, but never drop customer incoming messages
        try {
          const subCheck = await checkSubscriptionActive(businessOwnerId);
          if (!subCheck.active) {
            console.warn(`[Webhook POST /:token] User ${businessOwnerId} subscription status: ${subCheck.status}. Processing incoming message to prevent data loss.`);
          }
        } catch (subErr) {
          console.warn('[Webhook POST /:token] Subscription check warning:', subErr);
        }

        // Process each incoming message
        for (const message of messages) {
          const rawSender = message.from;
          const cleanPhone = String(rawSender).replace(/\s+/g, '').replace(/[^\d]/g, '');
          const messageTimestamp = new Date(parseInt(message.timestamp) * 1000).toISOString();

          // Find contact profile from contacts array if available
          const contactInfo = contacts.find(
            (c: WhatsAppContact) =>
              c.wa_id === rawSender || c.wa_id.replace(/\D/g, '') === cleanPhone
          );
          const contactName = contactInfo?.profile?.name || rawSender;

          // Look up contact by clean phone or raw phone
          let existingContact = await prisma.contact.findFirst({
            where: {
              userId: businessOwnerId,
              OR: [
                { phoneNumber: cleanPhone },
                { phoneNumber: `+${cleanPhone}` },
                { phoneNumber: rawSender },
              ],
            },
          });

          // Create contact if they don't exist
          if (!existingContact) {
            try {
              existingContact = await prisma.contact.create({
                data: {
                  userId: businessOwnerId,
                  phoneNumber: cleanPhone,
                  whatsappName: contactName !== rawSender && contactName !== cleanPhone ? contactName : null,
                  lastActive: new Date(messageTimestamp),
                },
              });
            } catch (contactError: unknown) {
              console.warn('[Webhook POST /:token] Contact creation race condition, re-querying:', contactError);
              existingContact = await prisma.contact.findFirst({
                where: {
                  userId: businessOwnerId,
                  OR: [{ phoneNumber: cleanPhone }, { phoneNumber: rawSender }],
                },
              });
              if (!existingContact) {
                console.error('[Webhook POST /:token] Failed to obtain contact record');
                continue;
              }
            }
          } else {
            // Update lastActive and whatsappName
            try {
              await prisma.contact.update({
                where: { id: existingContact.id },
                data: {
                  lastActive: new Date(messageTimestamp),
                  whatsappName:
                    contactName && contactName !== rawSender && contactName !== cleanPhone
                      ? contactName
                      : existingContact.whatsappName,
                },
              });
            } catch (updateError: unknown) {
              console.error('[Webhook POST /:token] Error updating contact last_active:', updateError);
            }
          }

          // Handle reaction messages
          if (message.type === 'reaction') {
            const reactionTargetId = message.reaction?.message_id;
            const emoji = message.reaction?.emoji || '';

            if (!reactionTargetId) {
              console.warn('[Webhook POST /:token] Reaction message missing target message_id', message.id);
              continue;
            }

            // Purge dummy reaction message if previously created with this ID
            await prisma.message.deleteMany({
              where: {
                id: message.id,
                OR: [{ content: '[reaction]' }, { messageType: 'reaction' }],
              },
            }).catch(() => {});

            const result = await upsertMessageReaction({
              userId: businessOwnerId,
              messageId: reactionTargetId,
              emoji,
              from: cleanPhone,
              timestamp: messageTimestamp,
            });

            if (!result.updated) {
              console.warn(`[Webhook POST /:token] Reaction target not found: ${reactionTargetId}`);
            }

            continue;
          }

          // Process message content
          const { content, messageType, mediaData } = processMessageContent(message);

          // Handle media upload to S3 if applicable
          let s3UploadSuccess = false;
          if (mediaData && mediaData.id && accessToken) {
            try {
              const whatsappMediaUrl = await getWhatsAppMediaUrl(mediaData.id, accessToken, apiVersion);
              if (whatsappMediaUrl && /^\d+$/.test(mediaData.id)) {
                const s3UploadedBytes = await downloadAndUploadToS3(
                  whatsappMediaUrl,
                  cleanPhone,
                  mediaData.id,
                  mediaData.mime_type || 'application/octet-stream',
                  accessToken
                );
                s3UploadSuccess = s3UploadedBytes > 0;
                if (s3UploadSuccess) {
                  await incrementStorageUsed(businessOwnerId, s3UploadedBytes);
                }
              }
            } catch (mediaErr) {
              console.error('[Webhook POST /:token] Error processing media upload:', mediaErr);
            }
          }

          const messageObject = {
            id: message.id,
            user_id: businessOwnerId,
            contact_id: existingContact.id,
            content: content,
            timestamp: messageTimestamp,
            is_sent_by_me: false,
            is_read: false,
            message_type: messageType,
            media_data: mediaData
              ? JSON.stringify({
                  ...mediaData,
                  s3_uploaded: s3UploadSuccess,
                  s3_owner_id: cleanPhone,
                  upload_timestamp: s3UploadSuccess ? new Date().toISOString() : null,
                  upload_error: !s3UploadSuccess && mediaData.id ? 'Failed to upload to S3' : null,
                })
              : null,
          };

          // Store incoming message with upsert to prevent unique key constraint errors on retries
          try {
            await prisma.message.upsert({
              where: { id: messageObject.id },
              update: {
                content: messageObject.content,
                isRead: messageObject.is_read,
                mediaData: messageObject.media_data || undefined,
              },
              create: {
                id: messageObject.id,
                userId: messageObject.user_id,
                contactId: messageObject.contact_id,
                content: messageObject.content,
                timestamp: new Date(messageObject.timestamp),
                isSentByMe: messageObject.is_sent_by_me,
                isRead: messageObject.is_read,
                messageType: messageObject.message_type,
                mediaData: messageObject.media_data || undefined,
              },
            });
          } catch (messageError: unknown) {
            console.error('[Webhook POST /:token] Error storing message:', messageError);
          }

          // Store flow submission record if message contains flow response
          if (message.interactive?.nfm_reply?.response_json) {
            try {
              let parsedData: Record<string, unknown> | null = null;
              try {
                const parsed: unknown = JSON.parse(message.interactive.nfm_reply.response_json);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  parsedData = parsed as Record<string, unknown>;
                }
              } catch {}

              if (parsedData) {
                const flowToken = typeof parsedData.flow_token === 'string' ? parsedData.flow_token : null;

                // Find matching flow in whatsapp_flows
                let matchedFlow = null;
                if (flowToken && flowToken !== 'unused') {
                  const tokenMatch = flowToken.match(/flow_(\d+)_/);
                  const metaFlowId = tokenMatch ? tokenMatch[1] : flowToken;
                  matchedFlow = await prisma.whatsAppFlow.findFirst({
                    where: { userId: businessOwnerId, metaFlowId },
                    select: { id: true, name: true },
                  });
                }

                // If context message ID exists, try finding flow from that message
                if (!matchedFlow && message.context?.id) {
                  const originatingMsg = await prisma.message.findFirst({
                    where: { id: String(message.context.id), userId: businessOwnerId },
                    select: { mediaData: true },
                  });
                  if (originatingMsg?.mediaData) {
                    try {
                      const parsedMedia = typeof originatingMsg.mediaData === 'string'
                        ? (JSON.parse(originatingMsg.mediaData) as Record<string, unknown>)
                        : (originatingMsg.mediaData as Record<string, unknown>);
                      const rawButtons = Array.isArray(parsedMedia?.buttons) ? parsedMedia.buttons : [];
                      const flowButtons = rawButtons.filter(
                        (b): b is { type?: string; flow_id?: string | number } =>
                          typeof b === 'object' &&
                          b !== null &&
                          String((b as { type?: unknown }).type || '').toUpperCase() === 'FLOW' &&
                          Boolean((b as { flow_id?: unknown }).flow_id)
                      );
                      if (flowButtons.length > 0) {
                        matchedFlow = await prisma.whatsAppFlow.findFirst({
                          where: { userId: businessOwnerId, metaFlowId: String(flowButtons[0].flow_id) },
                          select: { id: true, name: true },
                        });
                      }
                    } catch {}
                  }
                }

                // Fallback: match any flow for this user
                if (!matchedFlow) {
                  matchedFlow = await prisma.whatsAppFlow.findFirst({
                    where: { userId: businessOwnerId },
                    orderBy: { updatedAt: 'desc' },
                    select: { id: true, name: true },
                  });
                }

                if (matchedFlow) {
                  await prisma.$executeRaw`
                    INSERT INTO "whatsapp_flow_submissions" (
                      "id", "flow_id", "user_id", "contact_id", "whatsapp_message_id",
                      "context_message_id", "contact_phone", "contact_name", "response_data", "submitted_at"
                    ) VALUES (
                      ${randomUUID()}::uuid, ${matchedFlow.id}::uuid, ${businessOwnerId}, ${existingContact.id}::uuid,
                      ${String(message.id)}, ${message.context?.id ? String(message.context.id) : null},
                      ${cleanPhone}, ${existingContact.whatsappName || existingContact.customName || null},
                      ${JSON.stringify(parsedData)}::jsonb, ${new Date(messageTimestamp)}
                    )
                    ON CONFLICT ("whatsapp_message_id") DO NOTHING
                  `;
                }
              }
            } catch (flowErr) {
              console.error('[Webhook POST /:token] Error storing flow submission:', flowErr);
            }
          }
        }
      }
    }

    return new NextResponse('OK', { status: 200 });
  } catch (error: unknown) {
    console.error('[Webhook POST /:token] Error processing webhook:', error);
    return new NextResponse('Internal Server Error', { status: 500 });
  }
}
