export interface ApiKeyItem {
  id: string;
  name: string;
  partial_key: string;
  last_used: string | null;
  created_at: string;
  updated_at: string;
  is_active: boolean;
}
