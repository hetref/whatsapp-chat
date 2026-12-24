import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const isWeb = Platform.OS === "web";

/**
 * Cross-platform key-value storage wrapper using SecureStore on native and localStorage on web.
 */
export async function getStoredItem(key: string): Promise<string | null> {
  try {
    if (isWeb && typeof localStorage !== "undefined") {
      return localStorage.getItem(key);
    }
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

export async function setStoredItem(key: string, value: string | null): Promise<void> {
  try {
    if (isWeb && typeof localStorage !== "undefined") {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      return;
    }
    if (value) {
      await SecureStore.setItemAsync(key, value);
    } else {
      await SecureStore.deleteItemAsync(key);
    }
  } catch {
    // Ignore storage errors
  }
}
