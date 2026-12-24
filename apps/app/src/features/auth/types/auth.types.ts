export interface AuthUser {
  id: string;
  email: string;
  name?: string | null;
  image?: string | null;
}

export interface AuthContextValue {
  user: AuthUser | null;
  isReady: boolean;
  isPending: boolean;
  serverUrl: string;
  setServerUrl: (url: string | null) => Promise<void>;
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
}
