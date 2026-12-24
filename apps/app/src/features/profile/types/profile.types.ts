export interface BusinessProfileResponse {
  connected: boolean;
  message?: string;
  user?: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  } | null;
  data?: {
    verified_name?: string;
    display_phone_number?: string;
    profile_picture_url?: string | null;
    is_official_business_account?: boolean;
    quality_rating?: string;
    status?: string;
    about?: string;
    description?: string;
    email?: string;
    vertical?: string;
  };
}

export interface SubscriptionStatusResponse {
  hasSubscription: boolean;
  isActive: boolean;
  planTier: string;
  messagingBlocked?: boolean;
  messagingBlockedReason?: string | null;
  usage?: {
    contactsUsed: number;
    contactsLimit: number;
    groupsUsed: number;
    groupsLimit: number;
    storageUsed: number;
    storageLimit: number;
    storageUsedFormatted: string;
    storageLimitFormatted: string;
    bulkSendEnabled: boolean;
    apiAccessEnabled: boolean;
  } | null;
  message?: string;
}
