export const STORAGE_PREFIX = "wachat";

export const STORAGE_KEYS = {
  SERVER_URL_OVERRIDE: `${STORAGE_PREFIX}_server_url_override`,
  BEARER_TOKEN: `${STORAGE_PREFIX}_bearer_token`,
  PUSH_REGISTRATION_STATE: `${STORAGE_PREFIX}_push_registration_state`,
} as const;
