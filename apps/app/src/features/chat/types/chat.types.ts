export interface ReactionEntry {
  emoji: string;
  from: string;
  timestamp: string;
}

export interface ChatUser {
  id: string;
  phone_number: string;
  name: string;
  custom_name?: string | null;
  whatsapp_name?: string | null;
  last_active: string;
  unread_count?: number;
  last_message_time?: string | null;
  last_message?: string | null;
  last_message_type?: string | null;
  last_message_template_name?: string | null;
  last_message_sender?: string | null;
}

export interface ChatGroupSummary {
  id: string;
  name: string;
  description?: string | null;
  member_count: number;
  created_at?: string;
}

export interface ChatMessage {
  id: string;
  sender_id: string;
  receiver_id: string;
  content: string;
  timestamp: string;
  is_sent_by_me: boolean;
  message_type?: string;
  media_data?: string | Record<string, unknown> | null;
  reactions?: ReactionEntry[] | string | null;
  isOptimistic?: boolean;
  is_read?: boolean;
  status?: string | null;
  delivered_at?: string | null;
  read_at?: string | null;
  error_message?: string | null;
}
