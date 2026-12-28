export type PushRegistrationStatus =
  | "granted"
  | "denied"
  | "unsupported"
  | "error";

export interface PushNotificationData {
  type: "message" | "reaction";
  conversationId: string;
  messageId?: string;
}

export interface PushRegistrationResult {
  status: PushRegistrationStatus;
  token: string | null;
  error?: string;
}
